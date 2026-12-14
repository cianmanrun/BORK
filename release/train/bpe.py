"""Ordinance tokenizer: byte-level BPE, the simplest form that still compresses text.

Token ids 0..255 are single bytes. Merge k (k = 0..M-1) makes token 256+k from the
pair (a_k, b_k). The last id, 256+M, is <eot> (end of text). To encode: take the
UTF-8 bytes; repeatedly find the adjacent pair with the lowest merge index and replace
every occurrence of it, left to right; stop when no adjacent pair has a merge.
To decode: concatenate the bytes of each token.

Training splits text before every space and newline, so no token holds a space or a
newline except as its first byte. That makes chunked and whole-text encoding agree.
"""
import heapq
import re
import struct
from collections import Counter, defaultdict

SPLIT = re.compile(rb"[ \n][^ \n]*|[^ \n]+")
MAGIC = b"ORDT"


def chunks(data: bytes):
    return SPLIT.findall(data)


def train(texts, vocab_size, min_freq=2, log=print):
    n_merges = vocab_size - 256 - 1
    freq = Counter()
    for t in texts:
        freq.update(chunks(t.encode("utf-8")))
    words = [list(w) for w, c in freq.items() if c >= min_freq and len(w) > 1]
    counts = [c for w, c in freq.items() if c >= min_freq and len(w) > 1]
    log(f"bpe: {len(freq):,} unique chunks, {len(words):,} kept (freq >= {min_freq})")
    pair_count = defaultdict(int)
    where = defaultdict(set)
    for i, w in enumerate(words):
        c = counts[i]
        for a, b in zip(w, w[1:]):
            pair_count[(a, b)] += c
            where[(a, b)].add(i)
    heap = [(-c, p) for p, c in pair_count.items()]
    heapq.heapify(heap)
    merges = []
    while len(merges) < n_merges and heap:
        negc, p = heapq.heappop(heap)
        if pair_count.get(p, 0) != -negc or -negc <= 0:
            continue  # stale heap entry
        new = 256 + len(merges)
        merges.append(p)
        a, b = p
        changed = set()
        for i in list(where[p]):
            w, c = words[i], counts[i]
            # remove old pair contributions
            for q in zip(w, w[1:]):
                pair_count[q] -= c
                where[q].discard(i)
                changed.add(q)
            out, j = [], 0
            while j < len(w):
                if j + 1 < len(w) and w[j] == a and w[j + 1] == b:
                    out.append(new)
                    j += 2
                else:
                    out.append(w[j])
                    j += 1
            words[i] = out
            for q in zip(out, out[1:]):
                pair_count[q] += c
                where[q].add(i)
                changed.add(q)
        pair_count.pop(p, None)
        where.pop(p, None)
        for q in changed:
            c = pair_count.get(q, 0)
            if c > 0:
                heapq.heappush(heap, (-c, q))
        if len(merges) % 500 == 0:
            log(f"bpe: {len(merges)} merges, last count {-negc:,}")
    return merges


class Tokenizer:
    def __init__(self, merges):
        self.merges = [tuple(m) for m in merges]
        self.rank = {m: k for k, m in enumerate(self.merges)}
        self.vocab = [bytes([i]) for i in range(256)]
        for a, b in self.merges:
            self.vocab.append(self.vocab[a] + self.vocab[b])
        self.eot = len(self.vocab)
        self.vocab_size = self.eot + 1
        self._cache = {}

    def encode_chunk(self, w: bytes):
        ids = self._cache.get(w)
        if ids is not None:
            return ids
        ids = list(w)
        rank = self.rank
        while len(ids) > 1:
            best, bk = None, None
            for j in range(len(ids) - 1):
                k = rank.get((ids[j], ids[j + 1]))
                if k is not None and (bk is None or k < bk):
                    best, bk = (ids[j], ids[j + 1]), k
            if best is None:
                break
            new, out, j = 256 + bk, [], 0
            while j < len(ids):
                if j + 1 < len(ids) and ids[j] == best[0] and ids[j + 1] == best[1]:
                    out.append(new)
                    j += 2
                else:
                    out.append(ids[j])
                    j += 1
            ids = out
        if len(self._cache) < 2_000_000:
            self._cache[w] = ids
        return ids

    def encode(self, text: str):
        out = []
        for w in chunks(text.encode("utf-8")):
            out.extend(self.encode_chunk(w))
        return out

    def decode(self, ids):
        return b"".join(self.vocab[i] for i in ids if i != self.eot).decode("utf-8", "replace")

    def save(self, path):
        # ORDT | uint32 version | uint32 n_merges | n_merges x (uint16 a, uint16 b)
        with open(path, "wb") as f:
            f.write(MAGIC + struct.pack("<II", 1, len(self.merges)))
            for a, b in self.merges:
                f.write(struct.pack("<HH", a, b))

    @classmethod
    def load(cls, path):
        data = open(path, "rb").read()
        assert data[:4] == MAGIC
        _, n = struct.unpack("<II", data[4:12])
        merges = [struct.unpack("<HH", data[12 + 4 * k:16 + 4 * k]) for k in range(n)]
        return cls(merges)
