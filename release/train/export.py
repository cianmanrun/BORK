"""Export a checkpoint to ORDW version 2 (SPEC.txt section 3).

usage: python export.py CKPT OUT.ordw [--ref REF.npz] [--quant_step C]

Every weight matrix becomes whole numbers times one float32 step. The step is C times
the matrix's root mean square, the same rule model.py trains under, and C defaults to
the value the checkpoint trained with. The whole numbers go into the file under a
canonical prefix code built for that matrix. Norm gains stay float32.

--ref also saves the weights as the file encodes them, for the tests and for scoring
the model exactly as it ships.
"""
import argparse
import hashlib
import struct

import numpy as np
import torch

VERSION = 2
QUANT_MAX = 127      # whole numbers run from -QUANT_MAX to QUANT_MAX, as in model.py
CODE_MAX_BITS = 15   # the longest code SPEC.txt allows


def code_lengths(counts, limit=CODE_MAX_BITS):
    """Code length per symbol for the cheapest prefix code with no code longer than limit.

    Package-merge (Larmore and Hirschberg, 1990). An unused symbol gets length 0.
    """
    leaves = sorted((int(n), (s,)) for s, n in enumerate(counts) if n)
    lengths = [0] * len(counts)
    if len(leaves) == 1:
        lengths[leaves[0][1][0]] = 1
        return lengths
    assert len(leaves) <= 1 << limit
    row = leaves
    for _ in range(limit - 1):
        pairs = [(row[i][0] + row[i + 1][0], row[i][1] + row[i + 1][1]) for i in range(0, len(row) - 1, 2)]
        row = sorted(leaves + pairs)
    for _, symbols in row[:2 * len(leaves) - 2]:
        for s in symbols:
            lengths[s] += 1
    return lengths


def canonical_codes(lengths):
    """The code of each symbol: codes run in order of length, then of symbol."""
    codes, code, prev = [0] * len(lengths), 0, 0
    for n, s in sorted((n, s) for s, n in enumerate(lengths) if n):
        code <<= n - prev
        codes[s], code, prev = code, code + 1, n
    return codes


def pack_bits(symbols, lengths):
    """The symbols' codes back to back, most significant bit first, zero-padded to a byte."""
    n = np.asarray(lengths, np.int64)[symbols]
    code = np.asarray(canonical_codes(lengths), np.int64)[symbols]
    start = np.cumsum(n) - n
    bits = np.zeros(int(n.sum()), np.uint8)
    for j in range(int(n.max())):
        m = n > j
        bits[start[m] + j] = (code[m] >> (n[m] - 1 - j)) & 1
    return np.packbits(bits).tobytes()


def encode_matrix(w, c):
    """One matrix as ORDW bytes, the weights those bytes stand for, and its coded bit count."""
    w = np.ascontiguousarray(w, dtype=np.float32)
    step = np.float32(c * np.sqrt(np.mean(np.square(w, dtype=np.float64))))
    k = np.clip(np.rint(w / step), -QUANT_MAX, QUANT_MAX).astype(np.int64).reshape(-1)
    zero = max(0, -int(k.min()))                 # the symbol that stands for 0
    n_symbols = max(0, int(k.max())) + zero + 1
    symbols = k + zero
    lengths = code_lengths(np.bincount(symbols, minlength=n_symbols))
    stream = pack_bits(symbols, lengths)
    blob = struct.pack("<fII", step, zero, n_symbols) + bytes(lengths) + struct.pack("<I", len(stream)) + stream
    stored = (k.astype(np.float64) * np.float64(step)).astype(np.float32).reshape(w.shape)
    return blob, stored, int(np.asarray(lengths)[symbols].sum())


def tensor_order(n_layers):
    """Tensor names in file order, each with True for a coded matrix, False for float32 gains."""
    order = [("tok.weight", True)]
    for i in range(n_layers):
        p = f"layers.{i}."
        order += [(p + "attn_norm.weight", False)] + [(p + w + ".weight", True) for w in ("wq", "wk", "wv", "wo")]
        order += [(p + "ffn_norm.weight", False)] + [(p + w + ".weight", True) for w in ("w1", "w2", "w3")]
    return order + [("norm.weight", False)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ckpt")
    ap.add_argument("out")
    ap.add_argument("--ref", help="also save the weights as the file encodes them (.npz)")
    ap.add_argument("--quant_step", type=float, default=None, help="grid step in units of each matrix's RMS")
    a = ap.parse_args()

    sd = torch.load(a.ckpt, map_location="cpu", weights_only=False)
    cfg = sd["config"]
    c = a.quant_step if a.quant_step is not None else cfg.get("quant_step", 0.0)
    if not c > 0:
        raise SystemExit("this checkpoint trained in full precision: pass --quant_step")
    m = {k: v.float().numpy() for k, v in sd["model"].items()}

    parts = [b"ORDW" + struct.pack("<7I2f", VERSION, cfg["dim"], cfg["hidden_dim"], cfg["n_layers"], cfg["n_heads"],
                                   cfg["vocab_size"], cfg["seq_len"], cfg["norm_eps"], cfg["rope_theta"])]
    stored, n_weights, n_bits, sq_err = {}, 0, 0, 0.0
    for name, coded in tensor_order(cfg["n_layers"]):
        if coded:
            blob, stored[name], bits = encode_matrix(m[name], c)
            parts.append(blob)
            n_weights += m[name].size
            n_bits += bits
            sq_err += float(np.square(stored[name].astype(np.float64) - m[name]).sum())
        else:
            stored[name] = m[name].astype("<f4")
            parts.append(stored[name].tobytes())
    blob = b"".join(parts)
    with open(a.out, "wb") as f:
        f.write(blob)
    print(f"wrote {a.out}: {len(blob):,} bytes, sha256 {hashlib.sha256(blob).hexdigest()}")
    print(f"  step {c:g} x RMS; {n_weights:,} coded weights at {n_bits / n_weights:.4f} bits each; "
          f"RMS rounding error {np.sqrt(sq_err / n_weights):.6f}")
    if a.ref:
        np.savez(a.ref, **{k.replace(".", "__"): v for k, v in stored.items()})
        print("wrote", a.ref)


if __name__ == "__main__":
    main()
