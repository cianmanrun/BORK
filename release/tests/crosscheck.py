"""Cross-check the runners against each other, the exporter and the training code.

usage: python crosscheck.py ROOT [--model M] [--tokenizer T] [--ref R] [--runner BIN]
                             [--dump BIN] [--logits BIN] [--out CHECK.json]
ROOT is the project (src/, canon/, build/) or a tree fetch.py wrote (train/, tests/,
canon/, ordinance.c, engine.js, model.ordw, tokenizer.ordt). Build the three binaries first:
    cc -std=c99 -O2 -ffp-contract=off -o build/ordinance ordinance.c -lm
    cc -std=c99 -O2 -ffp-contract=off -o build/dump_weights tests/dump_weights.c -lm
    cc -std=c99 -O2 -ffp-contract=off -o build/dump_logits tests/dump_logits.c -lm
 1. tokenizer: Python (chunked) vs C vs JS on canon slices and edge cases
 2. weights: every value as C decodes it vs a numpy reader written from SPEC.txt (ordw.py)
    vs the values the exporter meant to store, bit for bit
 3. model: decoded weights, the scores after one prompt, and greedy and sampled tokens,
    C vs JS (must match exactly)
 4. model: C vs JS at the edges of the context (long prompts, more steps than room)
 5. model: a float64 numpy runner written from SPEC.txt alone vs C greedy tokens
 6. model: logits from model.py (the training code) vs the numpy runner
With --out and every check passed, it writes the reference results for one prompt, which
package.py puts into the manifest as the model's "check" entry (SPEC.txt section 6).
"""
import argparse
import hashlib
import json
import random
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch

ap = argparse.ArgumentParser()
ap.add_argument("root")
ap.add_argument("--model")
ap.add_argument("--tokenizer")
ap.add_argument("--ref", help="the exporter's --ref file for the model")
ap.add_argument("--runner", help="the compiled ordinance.c")
ap.add_argument("--dump", help="the compiled tests/dump_weights.c")
ap.add_argument("--logits", help="the compiled tests/dump_logits.c")
ap.add_argument("--out", help="write the reference results for the manifest here")
a = ap.parse_args()
ROOT = Path(a.root)
BUILD, HERE = ROOT / "build", Path(__file__).resolve().parent


def first(*paths):
    """The first path that exists, else the first one named."""
    return next((p for p in paths if p.exists()), paths[0])


sys.path[:0] = [str(first(ROOT / "src", ROOT / "train")), str(HERE)]
import ordw  # noqa: E402
from bpe import Tokenizer  # noqa: E402
from model import Config, Transformer  # noqa: E402

TOK = Path(a.tokenizer) if a.tokenizer else first(BUILD / "tokenizer.bin", ROOT / "tokenizer.ordt")
MODEL = Path(a.model) if a.model else first(BUILD / "model.ordw", ROOT / "model.ordw")
REF = Path(a.ref or BUILD / "model_ref.npz")
CBIN, DUMP = Path(a.runner or BUILD / "ordinance"), Path(a.dump or BUILD / "dump_weights")
LOGITS = Path(a.logits or BUILD / "dump_logits")
CHECK_PROMPT, CHECK_STEPS = "Privacy is", 24
tok = Tokenizer.load(TOK)
ok = True


def report(name, good, detail=""):
    global ok
    ok &= bool(good)
    print(f"{'PASS' if good else 'FAIL'}  {name}  {detail}")


def js(cases, with_model):
    args = ["node", str(HERE / "parity.js"), str(TOK)] + ([str(MODEL)] if with_model else [])
    r = subprocess.run(args, input=json.dumps(cases), capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def c_ids(prompt, *flags):
    r = subprocess.run([str(CBIN), str(MODEL), str(TOK), prompt, *flags], capture_output=True, text=True, check=True)
    return [int(x) for x in r.stdout.split()]


# 1. tokenizer
rng = random.Random(7)
texts = [p.read_text() for p in sorted((ROOT / "canon").glob("*.txt"))]
cases = ["", "a", "Privacy is", "  double  spaces  ", "line\n\nbreaks\n\n\n", "tab\tand\tmore",
         "Ünïcödé, 日本語, emoji 🚀 and a ‘quote’", "http://www.bitcoin.org/bitcoin.pdf", "1,312,500 coins"]
for _ in range(40):
    t = rng.choice(texts)
    i = rng.randrange(0, max(1, len(t) - 600))
    cases.append(t[i:i + rng.randrange(20, 600)])
py = [tok.encode(s) for s in cases]
jsr = js({"encode": cases}, False)["encode"]
cr = [c_ids(s, "--encode") for s in cases]
report("tokenizer python == js", py == jsr, f"{len(cases)} strings")
report("tokenizer python == c", py == cr, f"{sum(map(len, py)):,} tokens")
report("tokenizer round trip", all(tok.decode(tok.encode(s)) == s for s in cases))

if not MODEL.exists():
    sys.exit(0 if ok else 1)

# 2. weights: ordw.py, a reader written from SPEC.txt section 3
head, tensors = ordw.read(MODEL)
D, F, L, H, V, T = (head[k] for k in ordw.FIELDS)
eps, theta = head["norm_eps"], head["rope_theta"]
names = [n for n, _ in ordw.tensor_names(L)]
spec_bytes = b"".join(tensors[n].astype("<f4").tobytes() for n in names)
c_raw = subprocess.run([str(DUMP), str(MODEL)], capture_output=True, check=True).stdout    # machine byte order
c_bytes = np.frombuffer(c_raw, ">f4").astype("<f4").tobytes() if sys.byteorder == "big" else c_raw
report("weights c == numpy reader from the spec", c_bytes == spec_bytes, f"{len(spec_bytes) // 4:,} values, bit for bit")
if REF.exists():
    ref = np.load(REF)
    ref_bytes = b"".join(ref[n.replace(".", "__")].astype("<f4").tobytes() for n in names)
    report("weights c == what the exporter stored", c_bytes == ref_bytes, "bit for bit")
W = {"tok": tensors["tok.weight"].astype(np.float64), "norm": tensors["norm.weight"].astype(np.float64), "layers": []}
for i in range(L):
    part = {"an": "attn_norm", "fn": "ffn_norm", "wq": "wq", "wk": "wk", "wv": "wv", "wo": "wo", "w1": "w1", "w2": "w2", "w3": "w3"}
    W["layers"].append({k: tensors[f"layers.{i}.{v}.weight"].astype(np.float64) for k, v in part.items()})

# 3. C vs JS
prompts = ["Privacy is", "The Cypherpunks", "Bitcoin: A Peer-to-Peer Electronic Cash System",
           "What is proof-of-work?\n\n", "The state will of course try to"]
steps = 64
jr = js({"greedy": [{"prompt": p, "steps": steps} for p in prompts] + [{"prompt": p, "steps": steps, "rep": 1.1} for p in prompts],
         "sample": [{"prompt": p, "steps": steps, "temp": 0.7, "topp": 0.9, "seed": 1000 + i, "rep": 1.1} for i, p in enumerate(prompts)]
         + [{"prompt": CHECK_PROMPT, "steps": CHECK_STEPS, "temp": 0.7, "topp": 0.9, "seed": 42, "rep": 1.1}],
         "logits": [CHECK_PROMPT]}, True)
cg = [c_ids(p, "--ids", "-t", "0", "-r", "1", "-n", str(steps)) for p in prompts]
cgp = [c_ids(p, "--ids", "-t", "0", "-r", "1.1", "-n", str(steps)) for p in prompts]
cs = [c_ids(p, "--ids", "-t", "0.7", "-p", "0.9", "-r", "1.1", "-s", str(1000 + i), "-n", str(steps)) for i, p in enumerate(prompts)]
jg = [g["ids"] for g in jr["greedy"]]
n = len(prompts)
report("weights js == c", jr["weights_sha256"] == hashlib.sha256(c_raw).hexdigest(), "SHA-256 over every decoded value")
c_lg = subprocess.run([str(LOGITS), str(MODEL), str(TOK), CHECK_PROMPT], capture_output=True, check=True).stdout
c_lg = np.frombuffer(c_lg, ">f4").astype("<f4").tobytes() if sys.byteorder == "big" else c_lg
logits_sha = hashlib.sha256(c_lg).hexdigest()
report("scores c == js", logits_sha == jr["logits_sha256"][0], f"{len(c_lg) // 4:,} logits after {CHECK_PROMPT!r}, bit for bit")
report("greedy c == js", cg == jg[:n], f"{n} prompts x {steps} tokens")
report("greedy + repetition penalty c == js", cgp == jg[n:], "penalty 1.1")
report("sampled c == js", cs == [g["ids"] for g in jr["sample"][:n]], "temperature 0.7, top-p 0.9, penalty 1.1, seeded")
c_def = c_ids(CHECK_PROMPT, "--ids", "-n", str(CHECK_STEPS))
report("runner defaults c == js", c_def == jr["sample"][n]["ids"], "temperature 0.7, top-p 0.9, penalty 1.1, seed 42")
ms = sum(g["ms"] for g in jr["greedy"]) / sum(len(g["ids"]) for g in jr["greedy"])
print(f"      js: load {jr['load_ms']} ms, {1000 / ms:.1f} tokens/s greedy (node)")

# 4. the edges of the context. New tokens reserve min(steps, T / 2) places; the prompt keeps
# its last tokens that fit beside <eot>; writing stops once T tokens have gone in.
long_prompt = " ".join(max(texts, key=len).split()[:2600])
n_long, n_short = len(tok.encode(long_prompt)), len(tok.encode("Privacy is"))
assert n_long > 2 * T
edges = [("empty prompt", "", 40, 40),
         ("long prompt, few steps", long_prompt, 48, 48),
         ("long prompt, more steps than the context", long_prompt, T + 88, T - (T - 1 - T // 2)),
         ("short prompt, more steps than the context", "Privacy is", T + 88, T - n_short),
         ("prompt that just fits", long_prompt[:600], T // 4, T // 4)]
je = js({"sample": [{"prompt": p, "steps": s, "temp": 0.7, "topp": 0.9, "seed": 7, "rep": 1.1} for _, p, s, _ in edges]}, True)["sample"]
for (name, p, s, most), g in zip(edges, je):
    c = c_ids(p, "--ids", "-t", "0.7", "-p", "0.9", "-r", "1.1", "-s", "7", "-n", str(s))
    report(f"edge c == js: {name}", c == g["ids"] and 0 < len(c) <= most, f"{len(c)} tokens written, at most {most} possible")

# 5. numpy float64 runner from SPEC.txt section 4
E = D // H


def rms(x, w):
    return w * x / np.sqrt((x * x).mean(-1, keepdims=True) + eps)


def rope(x):  # x: (T, D)
    y = x.copy()
    pos = np.arange(x.shape[0])[:, None]
    for i in range(0, E, 2):
        ang = pos * (1.0 / theta ** (i / E))
        c, s = np.cos(ang), np.sin(ang)
        for h in range(H):
            p, q = x[:, h * E + i:h * E + i + 1], x[:, h * E + i + 1:h * E + i + 2]
            y[:, h * E + i:h * E + i + 1] = p * c - q * s
            y[:, h * E + i + 1:h * E + i + 2] = p * s + q * c
    return y


def ref_logits(ids):
    x = W["tok"][ids]
    n_ids = len(ids)
    mask = np.triu(np.full((n_ids, n_ids), -np.inf), 1)
    for ly in W["layers"]:
        h = rms(x, ly["an"])
        q, k, v = rope(h @ ly["wq"].T), rope(h @ ly["wk"].T), h @ ly["wv"].T
        out = np.zeros_like(x)
        for hh in range(H):
            sl = slice(hh * E, hh * E + E)
            sc = q[:, sl] @ k[:, sl].T / np.sqrt(E) + mask
            att = np.exp(sc - sc.max(-1, keepdims=True))
            att /= att.sum(-1, keepdims=True)
            out[:, sl] = att @ v[:, sl]
        x = x + out @ ly["wo"].T
        h = rms(x, ly["fn"])
        g = h @ ly["w1"].T
        x = x + ((g / (1 + np.exp(-g))) * (h @ ly["w3"].T)) @ ly["w2"].T
    return rms(x, W["norm"]) @ W["tok"].T


agree, first_diff = 0, []
for p, cids in zip(prompts, cg):
    ids = [tok.eot] + tok.encode(p)
    out = []
    for _ in range(steps):
        nxt = int(np.argmax(ref_logits(ids)[-1]))
        if nxt == tok.eot:
            break
        out.append(nxt)
        ids.append(nxt)
    same = 0
    while same < min(len(out), len(cids)) and out[same] == cids[same]:
        same += 1
    agree += same == len(out) == len(cids)
    first_diff.append(same)
report("greedy numpy-from-spec == c", agree == len(prompts), f"tokens matching before any difference: {first_diff}")

# 6. training code (model.py, float32) vs the numpy runner on the same stored weights
m = Transformer(Config(**head, quant_step=0.0)).eval()
m.load_state_dict({n: torch.tensor(tensors[n]) for n in names})
ids = [tok.eot] + tok.encode(prompts[2])
with torch.no_grad():
    lt = m(torch.tensor([ids]))[0, -1].double().numpy()
ln = ref_logits(ids)[-1]
diff = float(np.abs(lt - ln).max())
report("model.py logits ~= numpy runner", diff < 1e-3 and int(lt.argmax()) == int(ln.argmax()), f"max abs diff {diff:.2e}")

if a.out and ok:
    greedy = c_ids(CHECK_PROMPT, "--ids", "-t", "0", "-r", "1", "-n", str(CHECK_STEPS))
    Path(a.out).write_text(json.dumps({
        "model_sha256": hashlib.sha256(MODEL.read_bytes()).hexdigest(),
        "prompt": CHECK_PROMPT,
        "greedy": {"temperature": 0, "penalty": 1, "ids": greedy},
        "sampled": {"temperature": 0.7, "top_p": 0.9, "penalty": 1.1, "seed": 42, "ids": c_def},
        "logits_sha256": logits_sha,
        "note": "what ordinance.c and the page's engine both give: up to %d new token ids, and the SHA-256 of the "
                "scores after <eot> and the prompt as little-endian float32 (SPEC.txt section 6)" % CHECK_STEPS,
        "test": "tests/crosscheck.py"}, indent=1) + "\n")
    print("wrote", a.out)

print("\nsampled text (C, temperature 0.7, penalty 1.1):")
for p, g in zip(prompts, cs):
    print(f"  {p!r} -> {tok.decode(g)[:160]!r}")
sys.exit(0 if ok else 1)
