"""Ordinance model: a small Llama-style transformer (RMSNorm, RoPE, SwiGLU, tied embeddings)."""
from dataclasses import dataclass, asdict

import torch
import torch.nn as nn
import torch.nn.functional as F


@dataclass
class Config:
    dim: int = 384
    n_layers: int = 8
    n_heads: int = 6
    hidden_dim: int = 1024
    vocab_size: int = 4096
    seq_len: int = 512
    norm_eps: float = 1e-5
    rope_theta: float = 10000.0
    quant_step: float = 0.0     # weight grid step in units of each matrix's RMS; 0 trains in full precision

    def to_dict(self):
        return asdict(self)


QUANT_MAX = 127    # a stored weight is step * k with k a whole number in -QUANT_MAX..QUANT_MAX


def quant_step(w, c):
    """The grid step of one weight matrix: c times its root mean square."""
    return c * w.detach().float().pow(2).mean().sqrt()


def fake_quant(w, c):
    """Snap w to its grid for the forward pass; the gradient passes straight through to w.

    Training on the snapped weights means the exported model (whole numbers times one step
    per matrix, see export.py) runs on the weights the training loss was measured with.
    """
    if not c:
        return w
    wf = w.float()
    step = quant_step(wf, c)
    q = torch.clamp(torch.round(wf / step), -QUANT_MAX, QUANT_MAX) * step
    return wf + (q - wf).detach()


class RMSNorm(nn.Module):
    def __init__(self, dim, eps):
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x):
        xf = x.float()
        xf = xf * torch.rsqrt(xf.pow(2).mean(-1, keepdim=True) + self.eps)
        return (xf * self.weight.float()).type_as(x)


def rope_tables(cfg, device, dtype=torch.float32):
    hd = cfg.dim // cfg.n_heads
    i = torch.arange(0, hd, 2, device=device, dtype=torch.float64)
    freqs = 1.0 / (cfg.rope_theta ** (i / hd))
    t = torch.arange(cfg.seq_len, device=device, dtype=torch.float64)
    ang = torch.outer(t, freqs)
    return ang.cos().to(dtype), ang.sin().to(dtype)


def apply_rope(x, cos, sin):
    # x: (B, T, H, hd). Rotate interleaved pairs (x[2i], x[2i+1]) by angle pos * freq_i.
    T = x.shape[1]
    c = cos[None, :T, None, :]
    s = sin[None, :T, None, :]
    x1, x2 = x[..., 0::2].to(c.dtype), x[..., 1::2].to(c.dtype)
    y = torch.stack((x1 * c - x2 * s, x1 * s + x2 * c), dim=-1).flatten(-2)
    return y.type_as(x)


class Block(nn.Module):
    def __init__(self, cfg):
        super().__init__()
        d, h = cfg.dim, cfg.hidden_dim
        self.n_heads = cfg.n_heads
        self.c = cfg.quant_step
        self.attn_norm = RMSNorm(d, cfg.norm_eps)
        self.wq = nn.Linear(d, d, bias=False)
        self.wk = nn.Linear(d, d, bias=False)
        self.wv = nn.Linear(d, d, bias=False)
        self.wo = nn.Linear(d, d, bias=False)
        self.ffn_norm = RMSNorm(d, cfg.norm_eps)
        self.w1 = nn.Linear(d, h, bias=False)
        self.w2 = nn.Linear(h, d, bias=False)
        self.w3 = nn.Linear(d, h, bias=False)

    def forward(self, x, cos, sin):
        B, T, C = x.shape
        H = self.n_heads
        hd = C // H
        c = self.c
        lin = lambda m, t: F.linear(t, fake_quant(m.weight, c))  # noqa: E731
        h = self.attn_norm(x)
        q = apply_rope(lin(self.wq, h).view(B, T, H, hd), cos, sin)
        k = apply_rope(lin(self.wk, h).view(B, T, H, hd), cos, sin)
        v = lin(self.wv, h).view(B, T, H, hd)
        y = F.scaled_dot_product_attention(q.transpose(1, 2), k.transpose(1, 2), v.transpose(1, 2), is_causal=True)
        x = x + lin(self.wo, y.transpose(1, 2).reshape(B, T, C))
        h = self.ffn_norm(x)
        return x + lin(self.w2, F.silu(lin(self.w1, h)) * lin(self.w3, h))


class Transformer(nn.Module):
    def __init__(self, cfg: Config):
        super().__init__()
        self.cfg = cfg
        self.tok = nn.Embedding(cfg.vocab_size, cfg.dim)
        self.layers = nn.ModuleList([Block(cfg) for _ in range(cfg.n_layers)])
        self.norm = RMSNorm(cfg.dim, cfg.norm_eps)
        cos, sin = rope_tables(cfg, "cpu")
        self.register_buffer("cos", cos, persistent=False)
        self.register_buffer("sin", sin, persistent=False)
        self.apply(self._init)
        for n, p in self.named_parameters():
            if n.endswith("wo.weight") or n.endswith("w2.weight"):
                nn.init.normal_(p, 0.0, 0.02 / (2 * cfg.n_layers) ** 0.5)

    @staticmethod
    def _init(m):
        if isinstance(m, (nn.Linear, nn.Embedding)):
            nn.init.normal_(m.weight, 0.0, 0.02)

    def forward(self, idx, targets=None):
        emb = fake_quant(self.tok.weight, self.cfg.quant_step)
        x = F.embedding(idx, emb)
        for layer in self.layers:
            x = layer(x, self.cos, self.sin)
        x = self.norm(x)
        logits = x @ emb.t().to(x.dtype)
        if targets is None:
            return logits
        return F.cross_entropy(logits.float().view(-1, logits.size(-1)), targets.view(-1))

    def n_params(self):
        return sum(p.numel() for p in self.parameters())
