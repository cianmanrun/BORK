"""Score the model as it ships: losses on fixed batches, and recall of the canon.

usage: python quality.py ROOT [--model M.ordw] [--tokenizer T] [--out OUT.json]

Decodes the model file itself (ordw.py, the reader crosscheck.py holds the runners to),
loads those weights into the training code's model and measures:
  val     loss on 30 fixed batches of held-out FineWeb-Edu text
  canon   loss on 10 fixed batches of canon text
  starts  loss on 10 fixed batches of sentence-start rows
  recall  the model reads the first five words of a canon sentence and must write the
          next eight words exactly, greedy; 24 sentences from each text, 260 from the
          Cyphernomicon
Needs a GPU. Seeds are fixed, so two runs on the same files give the same numbers.
"""
import argparse
import hashlib
import json
import random
import re
import sys
from pathlib import Path

import numpy as np
import torch

ap = argparse.ArgumentParser()
ap.add_argument("root")
ap.add_argument("--model")
ap.add_argument("--tokenizer")
ap.add_argument("--out")
a = ap.parse_args()
ROOT = Path(a.root)
BUILD = ROOT / "build"
sys.path[:0] = [str(ROOT / "src" if (ROOT / "src").exists() else ROOT / "train"), str(Path(__file__).resolve().parent)]
import ordw  # noqa: E402
from bpe import Tokenizer  # noqa: E402
from model import Config, Transformer  # noqa: E402

DEV = "cuda"
T = 512                 # tokens per row
BATCH = 64
RECALL_GIVEN, RECALL_WANT, RECALL_STEPS = 5, 8, 24
tok = Tokenizer.load(a.tokenizer or BUILD / "tokenizer.bin")
model_path = Path(a.model or BUILD / "model.ordw")

head, tensors = ordw.read(model_path)
model = Transformer(Config(**head, quant_step=0.0)).to(DEV).eval()
model.load_state_dict({k: torch.tensor(v) for k, v in tensors.items()})

# fixed batches
fw_val = np.memmap(BUILD / "fw_val.bin", dtype=np.uint16, mode="r")
canon = np.memmap(BUILD / "canon_train.bin", dtype=np.uint16, mode="r")
starts = np.fromfile(BUILD / "canon_starts.bin", dtype=np.uint16).reshape(-1, T + 1)
rng = np.random.default_rng(99)


def windows(src):
    at = rng.integers(0, len(src) - T - 1, BATCH)
    x = np.stack([src[i:i + T] for i in at]).astype(np.int64)
    y = np.stack([src[i + 1:i + T + 1] for i in at]).astype(np.int64)
    return torch.tensor(x), torch.tensor(y)


VAL = [windows(fw_val) for _ in range(30)]
CANON = [windows(canon) for _ in range(10)]
rows = starts[rng.integers(0, len(starts), 10 * BATCH)].astype(np.int64)
STARTS = [(torch.tensor(rows[i:i + BATCH, :T]), torch.tensor(rows[i:i + BATCH, 1:])) for i in range(0, len(rows), BATCH)]


def words(s):
    return re.findall(r"[a-z0-9]+", s.lower())


# recall set: (text id, the first five words as written, the next eight words in lower case)
RECALL = []
pick = random.Random(11)
for doc in json.loads((ROOT / "canon" / "index.json").read_text()):
    text = (ROOT / "canon" / doc["file"]).read_text()
    body = re.sub(r"\s+", " ", text[text.index("\n\n") + 2:])
    sentences = list(re.finditer(r"(?:^|(?<=[.!?] ))[A-Z][^.!?]{40,200}[.!?]", body))
    pick.shuffle(sentences)
    for m in sentences[:260 if doc["id"] == "cyphernomicon" else 24]:
        w = body[m.start():].split(" ")
        want = words(" ".join(w[RECALL_GIVEN:40]))[:RECALL_WANT]
        if len(want) == RECALL_WANT:
            RECALL.append((doc["id"], " ".join(w[:RECALL_GIVEN]), " ".join(want)))


@torch.no_grad()
def loss_on(batches):
    total = 0.0
    for x, y in batches:
        with torch.autocast("cuda", dtype=torch.bfloat16):
            total += model(x.to(DEV), y.to(DEV)).item()
    return round(total / len(batches), 4)


@torch.no_grad()
def recall():
    prompts = [[tok.eot] + tok.encode(given) for _, given, _ in RECALL]
    n, width = len(prompts), max(map(len, prompts)) + RECALL_STEPS + 1
    ids = torch.full((n, width), tok.eot, dtype=torch.long, device=DEV)
    lens = torch.tensor([len(p) for p in prompts], device=DEV)
    for i, p in enumerate(prompts):
        ids[i, :len(p)] = torch.tensor(p)
    first, row = lens.clone(), torch.arange(n, device=DEV)
    for _ in range(RECALL_STEPS):
        logits = model(ids[:, :int(lens.max())])
        ids[row, lens] = logits[row, lens - 1].float().argmax(-1)
        lens += 1
    by_text = {}
    for i, (doc, _, want) in enumerate(RECALL):
        out = ids[i, int(first[i]):int(lens[i])].tolist()
        if tok.eot in out:
            out = out[:out.index(tok.eot)]
        hit = " ".join(words(tok.decode(out))[:RECALL_WANT]) == want
        score = by_text.setdefault(doc, [0, 0])
        score[0] += hit
        score[1] += 1
    return by_text


by_text = recall()
hits, total = sum(h for h, _ in by_text.values()), sum(n for _, n in by_text.values())
result = {"model_sha256": hashlib.sha256(model_path.read_bytes()).hexdigest(), "model_bytes": model_path.stat().st_size,
          "val_loss": loss_on(VAL), "canon_loss": loss_on(CANON), "sentence_start_loss": loss_on(STARTS),
          "recall": f"{hits}/{total}", "recall_share": round(hits / total, 4),
          "recall_by_text": {k: f"{h}/{n}" for k, (h, n) in by_text.items()},
          "recall_rule": f"first {RECALL_GIVEN} words of a canon sentence in, next {RECALL_WANT} words out exactly, greedy",
          "test": "tests/quality.py"}
print(json.dumps(result, indent=1))
if a.out:
    Path(a.out).write_text(json.dumps(result, indent=1) + "\n")
