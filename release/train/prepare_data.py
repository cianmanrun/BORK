"""Train the tokenizer and turn FineWeb-Edu + the canon into uint16 token files.

usage: python prepare_data.py PARQUET BUILD_DIR [TEXT_GB]
"""
import json
import sys
import time
from multiprocessing import Pool
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).parent))
from bpe import Tokenizer, train  # noqa: E402

PARQUET, BUILD = Path(sys.argv[1]), Path(sys.argv[2])
TEXT_BYTES = int(float(sys.argv[3] if len(sys.argv) > 3 else 2.2) * 1e9)
VOCAB = 4096
t0 = time.time()


def log(*a):
    print(f"[{time.time() - t0:7.1f}s]", *a, flush=True)


# 1) read FineWeb-Edu docs up to TEXT_BYTES of text
docs, total = [], 0
pf = pq.ParquetFile(PARQUET)
for batch in pf.iter_batches(batch_size=4096, columns=["text"]):
    for t in batch.column(0).to_pylist():
        docs.append(t)
        total += len(t)
    if total >= TEXT_BYTES:
        break
log(f"fineweb-edu: {len(docs):,} docs, {total / 1e9:.2f} GB of text")
n_val = max(1000, len(docs) // 200)
val_docs, train_docs = docs[:n_val], docs[n_val:]
canon_docs = json.loads((BUILD / "canon_train.json").read_text())
log(f"canon: {len(canon_docs)} docs, {sum(map(len, canon_docs)):,} chars")

# 2) tokenizer: ~40 MB of web text plus the canon three times over
sample, size = [], 0
for t in train_docs:
    sample.append(t)
    size += len(t)
    if size > 40e6:
        break
merges = train(sample + canon_docs * 3, VOCAB, log=log)
tok = Tokenizer(merges)
tok.save(BUILD / "tokenizer.bin")
log(f"tokenizer: {len(merges)} merges, vocab {tok.vocab_size}, eot id {tok.eot}")

# 3) encode with a pool of workers; every document ends with <eot>
_tok = None


def _init(m):
    global _tok
    _tok = Tokenizer(m)


def _enc(batch):
    out = []
    for t in batch:
        out.extend(_tok.encode(t))
        out.append(_tok.eot)
    return np.asarray(out, dtype=np.uint16).tobytes()


def encode_to(path, items, workers=56, bs=1000):
    n = 0
    with open(path, "wb") as f, Pool(workers, initializer=_init, initargs=(merges,)) as pool:
        f.write(np.asarray([tok.eot], dtype=np.uint16).tobytes())
        for b in pool.imap(_enc, [items[i:i + bs] for i in range(0, len(items), bs)]):
            f.write(b)
            n += len(b) // 2
    return n + 1


nv = encode_to(BUILD / "fw_val.bin", val_docs)
log(f"val: {nv:,} tokens")
nt = encode_to(BUILD / "fw_train.bin", train_docs)
log(f"train: {nt:,} tokens, {sum(map(len, train_docs)) / nt:.2f} chars/token")
nc = encode_to(BUILD / "canon_train.bin", canon_docs, workers=4, bs=1)
log(f"canon: {nc:,} tokens")
json.dump({"fw_train_tokens": nt, "fw_val_tokens": nv, "canon_tokens": nc, "vocab": tok.vocab_size,
           "eot": tok.eot, "docs_train": len(train_docs), "docs_val": len(val_docs),
           "text_bytes": total, "source": str(PARQUET.name)},
          open(BUILD / "data_stats.json", "w"), indent=1)
# round-trip check
s = canon_docs[5][:400]
assert tok.decode(tok.encode(s)) == s, "round trip failed"
log("round trip ok:", tok.decode(tok.encode(s))[:80].replace("\n", " "))
