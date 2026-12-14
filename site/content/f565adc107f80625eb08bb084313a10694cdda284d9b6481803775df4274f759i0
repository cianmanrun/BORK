"""Feed ordinance.c cut and corrupted files and require a clean refusal every time.

usage: python fuzz.py ROOT
Builds the runner with AddressSanitizer and UndefinedBehaviorSanitizer, makes a tiny
model, then runs the binary on truncations, byte flips, bursts of random bytes and
extreme header values of both file kinds. A run passes when the runner exits 0 or 1
and neither sanitizer reports anything.
"""
import random
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import torch

ROOT = Path(sys.argv[1])               # the project, or a tree fetch.py wrote
SRC = ROOT / "src" if (ROOT / "src").exists() else ROOT / "train"
RUNNER = SRC / "ordinance.c" if (SRC / "ordinance.c").exists() else ROOT / "ordinance.c"
TOKENIZER = ROOT / "build" / "tokenizer.bin" if (ROOT / "build" / "tokenizer.bin").exists() else ROOT / "tokenizer.ordt"
sys.path.insert(0, str(SRC))
from model import Config, Transformer  # noqa: E402

work = Path(tempfile.mkdtemp(prefix="ordinance-fuzz-"))
binary = work / "ordinance_san"
subprocess.run(["gcc", "-std=c99", "-O1", "-g", "-ffp-contract=off", "-fsanitize=address,undefined",
                "-fno-sanitize-recover=all", "-o", str(binary), str(RUNNER), "-lm"], check=True)

torch.manual_seed(3)
cfg = Config(dim=16, n_layers=1, n_heads=2, hidden_dim=32, vocab_size=4096, seq_len=32)
torch.save({"model": Transformer(cfg).state_dict(), "config": cfg.to_dict()}, work / "tiny.pt")
subprocess.run([sys.executable, str(SRC / "export.py"), str(work / "tiny.pt"), str(work / "tiny.ordw"),
                "--quant_step", "0.5"], check=True, capture_output=True)
good = {"model": (work / "tiny.ordw").read_bytes(), "tokenizer": TOKENIZER.read_bytes()}
EXTREMES = [0, 1, 2, 255, 256, 65535, 65536, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF]


def variants(data, rng):
    cuts = list(range(0, min(len(data), 300))) + list(range(300, len(data), 41))
    for n in cuts:
        yield f"cut at {n}", data[:n]
    for _ in range(1500):
        i = rng.randrange(len(data))
        b = bytearray(data)
        b[i] ^= 1 << rng.randrange(8)
        yield f"bit flip at {i}", bytes(b)
    for _ in range(600):
        i, n = rng.randrange(len(data)), rng.randrange(1, 9)
        b = bytearray(data)
        b[i:i + n] = rng.randbytes(len(b[i:i + n]))
        yield f"{n} random bytes at {i}", bytes(b)
    for field in range(4, min(len(data), 200), 4):
        for v in EXTREMES:
            b = bytearray(data)
            b[field:field + 4] = v.to_bytes(4, "little")
            yield f"u32 at {field} = {v:#x}", bytes(b)
    yield "empty", b""
    yield "doubled", data + data
    yield "one extra byte", data + b"\0"


def run(case):
    kind, what, data, n = case
    f = work / f"case-{n}"
    f.write_bytes(data)
    paths = {"model": work / "tiny.ordw", "tokenizer": TOKENIZER}
    paths[kind] = f
    r = subprocess.run([str(binary), str(paths["model"]), str(paths["tokenizer"]), "Privacy is necessary", "-n", "6"],
                       capture_output=True, env={"ASAN_OPTIONS": "exitcode=99"})
    f.unlink()
    bad = r.returncode not in (0, 1) or b"Sanitizer" in r.stderr or b"runtime error" in r.stderr
    return kind, what, r.returncode, bad, r.stderr[-300:]


rng = random.Random(5)
cases = [(k, what, data, i) for k in good for i, (what, data) in enumerate(variants(good[k], rng))]
cases = [(k, what, data, n) for n, (k, what, data, _) in enumerate(cases)]
with ThreadPoolExecutor(48) as pool:
    results = list(pool.map(run, cases))
ok = True
for kind in good:
    rs = [r for r in results if r[0] == kind]
    bad = [r for r in rs if r[3]]
    ok &= not bad
    print(f"{'PASS' if not bad else 'FAIL'}  {kind}: {len(rs):,} damaged files, "
          f"{sum(r[2] == 1 for r in rs):,} refused, {sum(r[2] == 0 for r in rs):,} still ran, {len(bad)} crashed")
    for r in bad[:5]:
        print("   ", r[1], "exit", r[2], r[4].decode("utf-8", "replace"))
sys.exit(0 if ok else 1)
