"""Lay out dist/: every file to inscribe, its chunks, and manifest.template.json.

usage: python package.py ROOT
ROOT holds src/, canon/ and build/ (tokenizer.bin, model.ordw, checkpoints, token files).

Rebuilds dist/chunks and the two templates. Deploy logs and deployed manifests in dist/
stay where they are: they record what a chain already holds.
"""
import hashlib
import json
import sys
from pathlib import Path

import torch

ROOT = Path(sys.argv[1])
SRC, CANON, BUILD, DIST = ROOT / "src", ROOT / "canon", ROOT / "build", ROOT / "dist"
CHUNK = 395_000          # bytes per inscription; a full chunk makes a 99,612 vB transaction
VERSION = "0.1"
BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def sha_file(p, bs=1 << 24):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        while True:
            b = f.read(bs)
            if not b:
                return h.hexdigest()
            h.update(b)


def split(data, text):
    """Cut data into chunks of at most CHUNK bytes, text at line breaks."""
    if len(data) <= CHUNK:
        return [data]
    out, i = [], 0
    while i < len(data):
        j = min(i + CHUNK, len(data))
        if text and j < len(data):
            k = data.rfind(b"\n", i, j)
            j = k + 1 if k > i else j
        out.append(data[i:j])
        i = j
    return out


def segwit_address_ok(addr):
    """True for a well-formed mainnet bech32 or bech32m address (BIP 173, BIP 350)."""
    if addr != addr.lower() or not addr.startswith("bc1") or not 14 <= len(addr) <= 74:
        return False
    if any(c not in BECH32 for c in addr[3:]):
        return False
    values = [3, 3, 0, 2, 3] + [BECH32.index(c) for c in addr[3:]]      # "bc" expanded, then the data
    check = 1
    for v in values:
        top = check >> 25
        check = (check & 0x1FFFFFF) << 5 ^ v
        for i, g in enumerate((0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)):
            check ^= g if top >> i & 1 else 0
    version = values[5]
    return check == (1 if version == 0 else 0x2BC830A3)


def donation():
    d = json.loads((SRC / "donate.json").read_text())
    if not segwit_address_ok(d["address"]):
        raise SystemExit(f"donate.json: {d['address']!r} is not a valid bc1 address")
    # the address goes out as text only: a reader can check text by eye, and cannot check a QR code
    return {"address": d["address"], "title": d["title"], "note": d["note"]}


ABOUT = json.loads((SRC / "about.json").read_text())      # the model's name and the author
DONATE = donation()


(DIST / "chunks").mkdir(parents=True, exist_ok=True)
for old in (DIST / "chunks").iterdir():
    old.unlink()

files = []


def add(name, data, role, ext, meta=None, text=False):
    parts = split(data, text)
    chunks = []
    for i, part in enumerate(parts):
        stem = name.replace("/", ".")
        fn = f"{stem}.{i:03d}.{ext}" if len(parts) > 1 else f"{stem}.{ext}"
        if fn.endswith(f".{ext}.{ext}"):
            fn = fn[: -len(ext) - 1]
        (DIST / "chunks" / fn).write_bytes(part)
        chunks.append({"path": f"chunks/{fn}", "bytes": len(part), "sha256": sha(part), "id": None})
    entry = {"name": name, "role": role, "bytes": len(data), "sha256": sha(data), "chunks": chunks}
    if meta:
        entry["meta"] = meta
    files.append(entry)
    return entry


# model, tokenizer
model_bytes = (BUILD / "model.ordw").read_bytes()
add("model.ordw", model_bytes, "weights", "bin")
add("tokenizer.ordt", (BUILD / "tokenizer.bin").read_bytes(), "tokenizer", "bin")
# canon
for d in json.loads((CANON / "index.json").read_text()):
    meta = {k: d[k] for k in ("id", "title", "author", "date", "source")}
    add(f"canon/{d['file']}", (CANON / d["file"]).read_bytes(), "canon", "txt", meta, text=True)
# the statement, with the donation address and the version written in; its last block names the makers
statement = (SRC / "MANIFESTO.txt").read_text()
for mark in ("{address}", "{version}"):
    if statement.count(mark) != 1:
        raise SystemExit(f"MANIFESTO.txt must name {mark} once")
makers = [ABOUT["author"]["handle"], ABOUT["author"]["aka"], *ABOUT["author"]["with"], ABOUT["author"]["crew"]]
block = statement[statement.find("\n--[ "):]
for name in makers:
    if name not in block:
        raise SystemExit(f"MANIFESTO.txt must end with a block, opened by a --[ line, that names {name} as about.json does")
statement = statement.replace("{address}", DONATE["address"]).replace("{version}", VERSION)
add("MANIFESTO.txt", statement.encode(), "statement", "txt", text=True)
# spec, reference runner, browser engine
add("SPEC.txt", (SRC / "SPEC.txt").read_bytes(), "spec", "txt", text=True)
add("ordinance.c", (SRC / "ordinance.c").read_bytes(), "reference-runner", "txt", text=True)
add("engine.js", (SRC / "engine.js").read_bytes(), "browser-engine", "js", text=True)
# training code, tests, tools
for py in ("build_canon.py", "bpe.py", "prepare_data.py", "canon_starts.py", "model.py", "train.py", "export.py"):
    add(f"train/{py}", (SRC / py).read_bytes(), "training-code", "py", text=True)
for name in ("crosscheck.py", "ordw.py", "parity.js", "quality.py", "questions.js", "style.py", "fuzz.py",
             "dump_weights.c", "dump_logits.c", "browser.js", "preview.js", "faults.js"):
    ext = name.rsplit(".", 1)[1]
    add(f"tests/{name}", (SRC / "tests" / name).read_bytes(), "tests", "txt" if ext == "c" else ext, text=True)
add("tests/clang-format", (SRC / ".clang-format").read_bytes(), "tests", "txt", text=True)
for py in ("fetch.py", "package.py", "deploy.py", "fund.py"):
    add(f"tools/{py}", (SRC / py).read_bytes(), "tools", "py", text=True)

# the page loads the engine and the manifest by inscription ID; deploy.py fills those in
html = (SRC / "index.template.html").read_text()
(DIST / "index.template.html").write_text(html)

# provenance
def load(name):
    return torch.load(BUILD / name, map_location="cpu", weights_only=False)


# pre-training ran in one or two cosine cycles; each cycle left a checkpoint
pre = [load(n) for n in ("ckpt_pretrain.pt", "ckpt_pretrain2.pt") if (BUILD / n).exists()]
fin = load("ckpt_final.pt")
stats = json.loads((BUILD / "data_stats.json").read_text())
cfg = fin["config"]
n_params = sum(v.numel() for v in fin["model"].values())
n_coded = sum(v.numel() for v in fin["model"].values() if v.dim() == 2)


def run_info(ck):
    a, h = ck["args"], ck["history"]
    last = [r for r in h if "val" in r][-1]
    r = {"steps": h[-1]["step"] + 1, "batch": f"{a['batch']} x {cfg['seq_len']} tokens", "lr": a["lr"],
         "min_lr": a["min_lr"], "warmup": a["warmup"], "quant_step": a.get("quant_step", 0.0),
         "final_train_loss": h[-1]["loss"], "final_val_loss": last["val"], "final_canon_loss": last["canon"],
         "seed": a["seed"]}
    if a["mode"] == "finetune":
        r["canon_frac"] = a["canon_frac"]
        r["sentence_start_frac"] = a["starts_frac"]
        r["final_sentence_start_loss"] = last["starts"]
        r["batch_mix"] = "each batch: canon_frac canon windows, sentence_start_frac sentence-start rows, the rest FineWeb-Edu"
    return r


model = {"name": ABOUT["model_name"], "file": "model.ordw", "format": "ORDW v2 (SPEC.txt section 3)", "params": n_params,
         "config": cfg,
         "bytes": len(model_bytes), "sha256": sha(model_bytes),
         "bits_per_weight": round((len(model_bytes) - 4 * (n_params - n_coded)) * 8 / n_coded, 3),
         "tokenizer": "tokenizer.ordt, ORDT v1 (SPEC.txt section 2)"}
quality = BUILD / "quality.json"
if quality.exists():
    q = json.loads(quality.read_text())
    if q.get("model_sha256") != model["sha256"]:
        raise SystemExit("build/quality.json scores another model.ordw: run tests/quality.py again")
    model["quality"] = q
questions = BUILD / "questions.json"
if questions.exists():
    q = json.loads(questions.read_text())
    if q.get("model_sha256") != model["sha256"]:
        raise SystemExit("build/questions.json scores another model.ordw: run tests/questions.js again")
    q.pop("answers")
    model["questions"] = q
check = BUILD / "check.json"
if check.exists():
    q = json.loads(check.read_text())
    if q.pop("model_sha256") != model["sha256"]:
        raise SystemExit("build/check.json belongs to another model.ordw: run tests/crosscheck.py --out again")
    model["check"] = q

manifest = {
    "name": "Ordinance",
    "version": VERSION,
    "chain": None,
    "about": f"Proof of concept. {ABOUT['model_name']} is a 15.7M-parameter language model pre-trained on FineWeb-Edu "
             "and fine-tuned on a starter canon of cypherpunk texts, stored on Bitcoin with the canon, its spec, a C "
             "reference runner, the training code and the tests. The canon is the record; the model is a guide to it. "
             "Check every model sentence against the canon.",
    "author": ABOUT["author"],
    "statement": "MANIFESTO.txt",
    "entry": "index.html, the page that loads this manifest",
    "donate": DONATE,
    "model": model,
    "training": {
        "pretrain_data": {"dataset": "HuggingFaceFW/fineweb-edu (ODC-By 1.0)", "file": "sample/10BT/" + stats["source"],
                          "file_sha256": sha_file(ROOT / "dl" / "fineweb" / stats["source"]),
                          "docs": stats["docs_train"] + stats["docs_val"],
                          "docs_note": "first documents in file order; the first %d are validation" % stats["docs_val"],
                          "train_tokens": stats["fw_train_tokens"], "train_tokens_sha256": sha_file(BUILD / "fw_train.bin"),
                          "val_tokens": stats["fw_val_tokens"], "val_tokens_sha256": sha_file(BUILD / "fw_val.bin")},
        "canon_data": {"tokens": stats["canon_tokens"], "tokens_sha256": sha_file(BUILD / "canon_train.bin"),
                       "note": "canon texts with hard line wraps joined (train/build_canon.py)",
                       "sentence_start_rows": (BUILD / "canon_starts.bin").stat().st_size // (2 * 513),
                       "sentence_start_rows_sha256": sha_file(BUILD / "canon_starts.bin"),
                       "sentence_start_note": "<eot> + a canon sentence's bare first word + the canon tokens after it, 513 per row (train/canon_starts.py)"},
        "tokenizer": "byte-level BPE, 3,839 merges, trained on ~40 MB of the pre-training docs plus the canon three times",
        "quantization": "every run trains on the grid the file stores: each matrix's step is quant_step times its "
                        "root mean square, weights round to whole steps on the way in, gradients pass straight through",
        "pretrain": [run_info(ck) for ck in pre],
        "pretrain_note": "each entry is one cosine cycle over FineWeb-Edu; a later cycle starts from the weights of the one before",
        "finetune": run_info(fin),
        "code": "train/*.py in this manifest",
    },
    "files": files,
}
(DIST / "manifest.template.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n")
n_chunks = sum(len(f["chunks"]) for f in files)
total = sum(f["bytes"] for f in files)
print(f"dist: {len(files)} files, {n_chunks} chunk inscriptions, {total:,} bytes; page {len(html.encode()):,} bytes")
by_role = {}
for f in files:
    r = by_role.setdefault(f["role"], [0, 0, 0])
    r[0] += 1
    r[1] += len(f["chunks"])
    r[2] += f["bytes"]
for role, (n, c, b) in by_role.items():
    print(f"  {role:16s} {n:3d} file(s) {c:3d} chunk(s) {b:>10,d} bytes")
print("donation address:", manifest["donate"]["address"])
