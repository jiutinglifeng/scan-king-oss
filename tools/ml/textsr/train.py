"""训练文字修复模型（亮度两倍超分辨率）。建议使用支持 CUDA 的 GPU。

用法：python -u tools/ml/textsr/train.py --out 输出目录 --c 16 --n 2 --iters 40000
损失：L1 + 0.5 × 梯度 L1（笔画边缘要清楚）。验证：固定种子的 200 对合成图，算放大后的 PSNR，
      同时给出普通双三次放大的 PSNR 作对照。
"""
import argparse
import math
import os
import random
import sys
import time

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from torch.utils.data import DataLoader, IterableDataset

sys.path.insert(0, os.path.dirname(__file__))
import data  # noqa: E402
from model import TextSR  # noqa: E402

HR = 192


class Pairs(IterableDataset):
    def __iter__(self):
        info = torch.utils.data.get_worker_info()
        seed = (info.id if info else 0) * 7919 + int(time.time() * 1000) % 100000
        random.seed(seed)
        np.random.seed(seed % (1 << 31))
        while True:
            lr, hr = data.make_pair(HR)
            yield torch.from_numpy(lr[None]), torch.from_numpy(hr[None])


def worker_init(_):
    cv2.setNumThreads(1)
    torch.set_num_threads(1)


def grad_l1(a, b):
    ga = (a[..., 1:, :] - a[..., :-1, :], a[..., :, 1:] - a[..., :, :-1])
    gb = (b[..., 1:, :] - b[..., :-1, :], b[..., :, 1:] - b[..., :, :-1])
    return (ga[0] - gb[0]).abs().mean() + (ga[1] - gb[1]).abs().mean()


def val_set(n=200):
    st = random.getstate(), np.random.get_state()
    random.seed(4242)
    np.random.seed(4242)
    v = [data.make_pair(HR) for _ in range(n)]
    random.setstate(st[0])
    np.random.set_state(st[1])
    return v


@torch.no_grad()
def evaluate(model, val, dev):
    model.eval()
    ps, pb = [], []
    for lr, hr in val:
        x = torch.from_numpy(lr[None, None]).to(dev)
        y = model(x).clamp(0, 1)[0, 0].cpu().numpy()
        bic = cv2.resize(lr, (HR, HR), interpolation=cv2.INTER_CUBIC).clip(0, 1)
        ps.append(10 * math.log10(1 / max(np.mean((y - hr) ** 2), 1e-10)))
        pb.append(10 * math.log10(1 / max(np.mean((bic - hr) ** 2), 1e-10)))
    model.train()
    return float(np.mean(ps)), float(np.mean(pb))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--c', type=int, default=16)
    ap.add_argument('--n', type=int, default=2)
    ap.add_argument('--iters', type=int, default=40000)
    ap.add_argument('--bs', type=int, default=48)
    ap.add_argument('--lr', type=float, default=2e-3)
    ap.add_argument('--workers', type=int, default=10)
    ap.add_argument('--eval_every', type=int, default=2000)
    ap.add_argument('--init', default=None, help='从已有存档的权重开始（只加载权重，步数和学习率从头算）')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    dev = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    model = TextSR(a.c, a.n).to(dev)
    if a.init:
        model.load_state_dict(torch.load(a.init, map_location=dev, weights_only=True)['model'])
        print('从', a.init, '开始', flush=True)
    opt = torch.optim.Adam(model.parameters(), lr=a.lr)
    sched = lambda it: 0.5 * (1 + math.cos(math.pi * min(it, a.iters) / a.iters)) * min(1, it / 300)
    dl = DataLoader(Pairs(), batch_size=a.bs, num_workers=a.workers, persistent_workers=True, prefetch_factor=4, worker_init_fn=worker_init)
    val = val_set()
    log = open(os.path.join(a.out, 'log.txt'), 'a', encoding='utf8')
    best, it, t0 = -1, 0, time.time()
    print('设备', dev, '参数量', sum(p.numel() for p in model.parameters()), flush=True)
    for x, y in dl:
        for g in opt.param_groups:
            g['lr'] = a.lr * sched(it)
        x, y = x.to(dev), y.to(dev)
        p = model(x)
        loss = (p - y).abs().mean() + 0.5 * grad_l1(p, y)
        opt.zero_grad()
        loss.backward()
        opt.step()
        it += 1
        if it % 100 == 0:
            msg = f'{it} loss {loss.item():.4f} {time.time() - t0:.0f}s'
            print(msg, flush=True)
            log.write(msg + '\n'); log.flush()
        if it % a.eval_every == 0 or it == a.iters:
            ps, pb = evaluate(model, val, dev)
            msg = f'EVAL {it} PSNR 模型 {ps:.2f} dB，双三次 {pb:.2f} dB'
            print(msg, flush=True)
            log.write(msg + '\n'); log.flush()
            torch.save({'model': model.state_dict(), 'iter': it, 'c': a.c, 'n': a.n}, os.path.join(a.out, 'last.pt'))
            if ps > best:
                best = ps
                torch.save({'model': model.state_dict(), 'iter': it, 'c': a.c, 'n': a.n, 'psnr': ps}, os.path.join(a.out, 'best.pt'))
        if it >= a.iters:
            break
    print('done', best, flush=True)


if __name__ == '__main__':
    main()
