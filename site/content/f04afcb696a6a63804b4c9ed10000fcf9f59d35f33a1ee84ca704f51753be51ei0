"""Pre-train on FineWeb-Edu, then fine-tune on the canon.

usage:
  python train.py pretrain --tokens 6e8 --out build/ckpt_pretrain.pt
  python train.py finetune --init build/ckpt_pretrain.pt --steps 600 --out build/ckpt_final.pt
"""
import argparse
import json
import math
import time
from pathlib import Path

import numpy as np
import torch

from model import Config, Transformer

p = argparse.ArgumentParser()
p.add_argument("mode", choices=["pretrain", "finetune", "bench"])
p.add_argument("--build", default="build")
p.add_argument("--tokens", type=float, default=6e8)
p.add_argument("--steps", type=int, default=0)
p.add_argument("--batch", type=int, default=128)
p.add_argument("--lr", type=float, default=2e-3)
p.add_argument("--min_lr", type=float, default=2e-4)
p.add_argument("--warmup", type=int, default=500)
p.add_argument("--canon_frac", type=float, default=0.5)
p.add_argument("--starts_frac", type=float, default=0.0, help="share of each fine-tune batch from canon_starts.bin")
p.add_argument("--quant_step", type=float, default=0.0,
               help="train on weights snapped to a grid of this step, in units of each matrix's RMS (0 = off)")
p.add_argument("--quant_from", type=int, default=0, help="first step that trains on snapped weights")
p.add_argument("--init", default="")
p.add_argument("--out", default="")
p.add_argument("--seed", type=int, default=1337)
p.add_argument("--no_compile", action="store_true")
a = p.parse_args()

torch.manual_seed(a.seed)
rng = np.random.default_rng(a.seed)
dev = "cuda"
torch.backends.cuda.matmul.allow_tf32 = True
torch.backends.cudnn.allow_tf32 = True
B = Path(a.build)
cfg = Config(quant_step=a.quant_step)
T = cfg.seq_len

fw_train = np.memmap(B / "fw_train.bin", dtype=np.uint16, mode="r")
fw_val = np.memmap(B / "fw_val.bin", dtype=np.uint16, mode="r")
canon = np.memmap(B / "canon_train.bin", dtype=np.uint16, mode="r")
starts = None
if a.starts_frac > 0:
    starts = np.fromfile(B / "canon_starts.bin", dtype=np.uint16).reshape(-1, T + 1)


def batch_from(src, n):
    ix = rng.integers(0, len(src) - T - 1, n)
    x = np.stack([src[i:i + T] for i in ix]).astype(np.int64)
    y = np.stack([src[i + 1:i + T + 1] for i in ix]).astype(np.int64)
    return x, y


def rows_from(n):
    r = starts[rng.integers(0, len(starts), n)].astype(np.int64)
    return r[:, :T], r[:, 1:]


def get_batch(split="train"):
    if split == "val":
        x, y = batch_from(fw_val, a.batch)
    elif split == "canon":
        x, y = batch_from(canon, a.batch)
    elif split == "starts":
        x, y = rows_from(a.batch)
    elif a.mode == "finetune":
        nc = int(round(a.batch * a.canon_frac))
        ns = int(round(a.batch * a.starts_frac)) if starts is not None else 0
        xc, yc = batch_from(canon, nc)
        xs, ys = rows_from(ns) if ns else (np.empty((0, T), np.int64), np.empty((0, T), np.int64))
        xf, yf = batch_from(fw_train, a.batch - nc - ns)
        x, y = np.concatenate([xc, xs, xf]), np.concatenate([yc, ys, yf])
    else:
        x, y = batch_from(fw_train, a.batch)
    return (torch.from_numpy(x).pin_memory().to(dev, non_blocking=True),
            torch.from_numpy(y).pin_memory().to(dev, non_blocking=True))


model = Transformer(cfg).to(dev)
if a.init:
    sd = torch.load(a.init, map_location=dev)
    model.load_state_dict(sd["model"])
print(f"params: {model.n_params():,}", flush=True)
decay = [p for n, p in model.named_parameters() if p.dim() >= 2]
no_decay = [p for n, p in model.named_parameters() if p.dim() < 2]
opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.1}, {"params": no_decay, "weight_decay": 0.0}],
                        lr=a.lr, betas=(0.9, 0.95), eps=1e-8, fused=True)


def set_quant(c):
    model.cfg.quant_step = c
    for layer in model.layers:
        layer.c = c


if a.quant_from > 0:
    set_quant(0.0)
fwd = model if a.no_compile else torch.compile(model)

steps = a.steps or int(a.tokens // (a.batch * T))
if a.mode == "bench":
    steps = a.steps or 60


def lr_at(s):
    if s < a.warmup:
        return a.lr * (s + 1) / a.warmup
    r = (s - a.warmup) / max(1, steps - a.warmup)
    return a.min_lr + 0.5 * (a.lr - a.min_lr) * (1 + math.cos(math.pi * min(1.0, r)))


@torch.no_grad()
def evaluate(split, n=20):
    model.eval()
    tot = 0.0
    for _ in range(n):
        x, y = get_batch(split)
        with torch.autocast("cuda", dtype=torch.bfloat16):
            tot += fwd(x, y).item()
    model.train()
    return tot / n


print(f"mode={a.mode} steps={steps} batch={a.batch}x{T} tokens={steps * a.batch * T:,} lr={a.lr}", flush=True)
hist = []
t0 = time.time()
tlast, slast = t0, 0
x, y = get_batch()
for s in range(steps):
    if a.quant_from > 0 and s == a.quant_from:
        set_quant(a.quant_step)
    for g in opt.param_groups:
        g["lr"] = lr_at(s)
    with torch.autocast("cuda", dtype=torch.bfloat16):
        loss = fwd(x, y)
    x, y = get_batch()
    loss.backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
    opt.step()
    opt.zero_grad(set_to_none=True)
    if s % 100 == 0 or s == steps - 1:
        torch.cuda.synchronize()
        now = time.time()
        tps = (s - slast) * a.batch * T / max(1e-9, now - tlast) if s > slast else 0
        tlast, slast = now, s
        rec = {"step": s, "loss": round(loss.item(), 4), "lr": round(lr_at(s), 6), "tok_s": int(tps),
               "elapsed_s": round(now - t0, 1)}
        if a.mode != "bench" and (s % 1000 == 0 or s == steps - 1):
            rec["val"] = round(evaluate("val"), 4)
            rec["canon"] = round(evaluate("canon"), 4)
            if starts is not None:
                rec["starts"] = round(evaluate("starts"), 4)
        hist.append(rec)
        print(json.dumps(rec), flush=True)

if a.out:
    set_quant(a.quant_step)
    torch.save({"model": model.state_dict(), "config": model.cfg.to_dict(), "history": hist, "args": vars(a)}, a.out)
    print("saved", a.out, flush=True)
