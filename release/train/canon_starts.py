"""Training rows that start where a reader starts: <eot>, then a canon sentence.

The page sends the model <eot> + the reader's words. In the plain canon stream a
sentence's first word carries its leading space or newline, and <eot> comes only
before a title line, so a sentence typed into the page never matches what the
model saw. Each row here is <eot>, the sentence's first word encoded bare (as
the page encodes it), then the canon tokens that follow, 513 tokens in all.

usage: python canon_starts.py BUILD
writes BUILD/canon_starts.bin (uint16, rows of 513) and prints the row count
"""
import json
import re
import sys
from pathlib import Path

import numpy as np

from bpe import Tokenizer, SPLIT

B = Path(sys.argv[1])
ROW = 513
tok = Tokenizer.load(B / "tokenizer.bin")
docs = json.loads((B / "canon_train.json").read_text())
START = re.compile(rb"[A-Z0-9\"'(\xe2]")
END = re.compile(rb"[.!?:;\"')\]]$")

# the whole canon as one stream of (chunk tokens) with doc ends marked
stream, starts = [], []          # stream: list of token lists; starts: indexes into stream
for d in docs:
    cs = [m.group(0) for m in SPLIT.finditer(d.encode("utf-8"))]
    prev = b""
    for i, c in enumerate(cs):
        bare = c.lstrip(b" \n")
        if bare and START.match(bare) and (i == 0 or c.startswith(b"\n") or END.search(prev)):
            starts.append((len(stream), bare))
        stream.append(tok.encode_chunk(c))
        if bare:
            prev = bare
    stream.append([tok.eot])

rows = np.empty((len(starts), ROW), dtype=np.uint16)
for r, (si, bare) in enumerate(starts):
    ids = [tok.eot] + tok.encode_chunk(bare)
    j = si + 1
    while len(ids) < ROW:
        ids.extend(stream[j % len(stream)])
        j += 1
    rows[r] = ids[:ROW]
rows.tofile(B / "canon_starts.bin")
print(f"{len(rows):,} rows from {len(docs)} docs -> {B / 'canon_starts.bin'}")
