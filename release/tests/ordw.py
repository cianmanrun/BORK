"""Read an ORDW version 2 file (SPEC.txt section 3) with numpy.

Written from the spec, apart from both runners and from the exporter, so the tests can
use it as a second opinion on what a model file holds.

    header, tensors = ordw.read("model.ordw")

header has the eight fields of the file header. tensors maps the names model.py uses
("tok.weight", "layers.0.wq.weight", ..., "norm.weight") to float32 arrays.
"""
import struct

import numpy as np

CODE_BITS = 15           # the longest code
FIELDS = ("dim", "hidden_dim", "n_layers", "n_heads", "vocab_size", "seq_len")


def tensor_names(n_layers):
    """Tensor names in file order: (name, rows or None for a vector of gains)."""
    names = [("tok.weight", "matrix")]
    for i in range(n_layers):
        p = f"layers.{i}."
        names += [(p + "attn_norm.weight", "floats")] + [(p + w + ".weight", "matrix") for w in ("wq", "wk", "wv", "wo")]
        names += [(p + "ffn_norm.weight", "floats")] + [(p + w + ".weight", "matrix") for w in ("w1", "w2", "w3")]
    return names + [("norm.weight", "floats")]


def shape_of(name, h):
    d, f, v = h["dim"], h["hidden_dim"], h["vocab_size"]
    part = name.split(".")[-2]
    return {"tok": (v, d), "w1": (f, d), "w3": (f, d), "w2": (d, f)}.get(part, (d, d))


def read_matrix(buf, off, rows, cols):
    """One coded matrix starting at buf[off]. Returns (float32 array, offset after it)."""
    step, zero, n_symbols = struct.unpack_from("<fII", buf, off)
    lengths = list(buf[off + 12:off + 12 + n_symbols])
    (n_bytes,) = struct.unpack_from("<I", buf, off + 12 + n_symbols)
    off += 16 + n_symbols
    bits = np.unpackbits(np.frombuffer(buf, np.uint8, n_bytes, off))
    # canonical code: codes count up in order of (length, symbol). A lookup from the next
    # CODE_BITS bits gives the symbol that starts there and the number of bits it takes.
    length_of, symbol_of = np.zeros(1 << CODE_BITS, np.int64), np.zeros(1 << CODE_BITS, np.int64)
    code, prev = 0, 0
    for n, s in sorted((n, s) for s, n in enumerate(lengths) if n):
        code <<= n - prev
        lo, span = code << (CODE_BITS - n), 1 << (CODE_BITS - n)
        length_of[lo:lo + span], symbol_of[lo:lo + span] = n, s
        code, prev = code + 1, n
    padded = np.concatenate([bits, np.zeros(CODE_BITS, np.uint8)]).astype(np.int64)
    window = np.zeros(len(bits), np.int64)
    for j in range(CODE_BITS):
        window = (window << 1) | padded[j:j + len(bits)]
    step_at = length_of[window].tolist()
    where, p = [0] * (rows * cols), 0
    for i in range(rows * cols):
        where[i] = p
        if not step_at[p]:
            raise ValueError("bad code in a matrix")
        p += step_at[p]
    if not 0 <= len(bits) - p < 8:
        raise ValueError("a matrix has the wrong number of bits")
    whole = symbol_of[window[np.asarray(where)]] - zero
    values = (whole * np.float64(step)).astype(np.float32)
    return values.reshape(rows, cols), off + n_bytes


def read(path):
    buf = open(path, "rb").read()
    if buf[:4] != b"ORDW" or struct.unpack_from("<I", buf, 4)[0] != 2:
        raise ValueError("not an ORDW version 2 file")
    header = dict(zip(FIELDS, struct.unpack_from("<6I", buf, 8)))
    header["norm_eps"], header["rope_theta"] = struct.unpack_from("<2f", buf, 32)
    off, tensors = 40, {}
    for name, kind in tensor_names(header["n_layers"]):
        if kind == "matrix":
            tensors[name], off = read_matrix(buf, off, *shape_of(name, header))
        else:
            tensors[name] = np.frombuffer(buf, "<f4", header["dim"], off).astype(np.float32)
            off += 4 * header["dim"]
    if off != len(buf):
        raise ValueError("bytes left over after the last tensor")
    return header, tensors
