"""训练“找纸”分割模型：输入照片，输出要扫的那张纸露在外面的部分。

模型：torchvision 的 LRASPP + MobileNetV3-Large（ImageNet 预训练骨干），输出 1 通道。
数据：synth.py 在线合成（多进程），不用任何真实照片。
评测使用固定种子的合成验证集。

用法：python -I tools/ml/docseg/train.py --out vendor-ml/docseg/run1 --iters 20000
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
from torchvision.models import MobileNet_V3_Large_Weights
from torchvision.models.segmentation import lraspp_mobilenet_v3_large

sys.path.insert(0, os.path.dirname(__file__))
import synth  # noqa: E402

ROOT = synth.ROOT
S = 384  # 模型输入边长（照片直接拉伸成正方形）
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def to_input(rgb):
    x = cv2.resize(rgb, (S, S), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    return ((x - MEAN) / STD).transpose(2, 0, 1)


class Synth(IterableDataset):
    def __iter__(self):
        info = torch.utils.data.get_worker_info()
        seed = (info.id if info else 0) * 100003 + int(time.time() * 1000) % 100000
        random.seed(seed)
        np.random.seed(seed % (1 << 31))
        while True:
            img, mask, _, _ = synth.make_sample()
            m = cv2.resize(mask.astype(np.float32), (S, S), interpolation=cv2.INTER_AREA)
            # 边界附近加权：纸边位置最要紧
            b = (m > 0.5).astype(np.uint8)
            k = np.ones((7, 7), np.uint8)
            edge = (cv2.dilate(b, k) - cv2.erode(b, k)).astype(np.float32)
            yield torch.from_numpy(to_input(img)), torch.from_numpy(m[None]), torch.from_numpy(1 + 4 * edge[None])


class Disk(torch.utils.data.Dataset):
    """预合成的数据（pregen.py）：只读文件，归一化和增广放到显卡上做"""
    def __init__(self, roots):
        self.roots = roots.split(',')  # 可以给多个目录，用逗号隔开，混在一起抽
        self.refresh()

    def refresh(self):
        """重新扫描目录：预合成还在进行时，数据越来越多（png 比 jpg 后写，有 png 就说明这一对完整了）"""
        self.ids = sorted(os.path.join(r, f[:-4]) for r in self.roots for f in os.listdir(r) if f.endswith('.png'))

    def __len__(self):
        return len(self.ids)

    def __getitem__(self, i):
        b = self.ids[i]
        img = cv2.imread(b + '.jpg')[:, :, ::-1]
        m = cv2.imread(b + '.png', 0)
        return torch.from_numpy(np.ascontiguousarray(img.transpose(2, 0, 1))), torch.from_numpy(m[None])


def gpu_batch(img, m):
    """显卡上：随机翻转、明暗对比度、噪声，归一化；纸边附近加权"""
    x = img.float() / 255
    y = m.float() / 255
    B = x.shape[0]
    if random.random() < 0.5:
        x, y = x.flip(3), y.flip(3)
    if random.random() < 0.3:
        x, y = x.flip(2), y.flip(2)
    g = torch.empty(B, 1, 1, 1, device=x.device)
    x = x.clamp(1e-4, 1) ** g.uniform_(0.8, 1.25)
    x = (x - 0.5) * torch.empty(B, 1, 1, 1, device=x.device).uniform_(0.8, 1.2) + 0.5 + torch.empty(B, 1, 1, 1, device=x.device).uniform_(-0.08, 0.08)
    x = (x + torch.randn_like(x) * torch.empty(B, 1, 1, 1, device=x.device).uniform_(0, 0.02)).clamp(0, 1)
    mean = torch.tensor(MEAN, device=x.device).view(1, 3, 1, 1)
    std = torch.tensor(STD, device=x.device).view(1, 3, 1, 1)
    x = (x - mean) / std
    b = (y > 0.5).float()
    edge = F.max_pool2d(b, 7, 1, 3) + F.max_pool2d(-b, 7, 1, 3)  # 膨胀减腐蚀
    w = 1 + 4 * edge
    return x, y, w


def worker_init(_):
    # 每个数据进程单线程，避免 8 个进程各开多线程互相抢 CPU
    cv2.setNumThreads(1)
    torch.set_num_threads(1)


def build_model(pretrained=True):
    m = lraspp_mobilenet_v3_large(weights=None, weights_backbone=MobileNet_V3_Large_Weights.IMAGENET1K_V1 if pretrained else None, num_classes=1)
    return m


def synth_val(n=200, seed=12345):
    """固定种子的合成验证集"""
    state = random.getstate(), np.random.get_state()
    random.seed(seed)
    np.random.seed(seed)
    items = []
    for i in range(n):
        img, mask, _, _ = synth.make_sample()
        items.append((f'val{i}', img, mask))
    random.setstate(state[0])
    np.random.set_state(state[1])
    return items


def fill_largest(m):
    """只留最大的一块并填平内部空洞（求四角时只用最外圈轮廓，空洞不影响）"""
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    if n <= 1:
        return m
    k = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
    big = (lab == k).astype(np.uint8)
    cs, _ = cv2.findContours(big, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out = np.zeros_like(big)
    cv2.drawContours(out, cs, -1, 1, -1)
    return out


@torch.no_grad()
def eval_real(model, items, dev, save_dir=None):
    model.eval()
    ious = []
    for rel, rgb, gm in items:
        x = torch.from_numpy(to_input(rgb))[None].to(dev)
        p = torch.sigmoid(model(x)['out'])[0, 0].cpu().numpy()
        p = cv2.resize(p, (rgb.shape[1], rgb.shape[0]))
        pm = fill_largest((p > 0.5).astype(np.uint8))
        inter = (pm & gm).sum()
        uni = (pm | gm).sum()
        ious.append(inter / max(uni, 1))
        if save_dir:
            vis = rgb.copy()
            vis[pm > 0] = (vis[pm > 0] * 0.6 + np.array([0, 160, 255]) * 0.4).astype(np.uint8)
            c, _ = cv2.findContours(gm, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(vis, c, -1, (0, 220, 0), 2)
            cv2.imwrite(os.path.join(save_dir, rel.replace('/', '__') + '.jpg'), cv2.resize(vis, None, fx=0.5, fy=0.5)[:, :, ::-1])
    model.train()
    return ious


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(ROOT, 'vendor-ml', 'docseg', 'run1'))
    ap.add_argument('--iters', type=int, default=20000)
    ap.add_argument('--bs', type=int, default=16)
    ap.add_argument('--lr', type=float, default=1e-3)
    ap.add_argument('--workers', type=int, default=8)
    ap.add_argument('--eval_every', type=int, default=1000)
    ap.add_argument('--resume', default=None)
    ap.add_argument('--data', default=None, help='预合成数据目录（pregen.py）；不给就边训边合成')
    ap.add_argument('--init', default=None, help='只加载权重（不接着原来的步数和学习率），用于换数据后接着训')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    dev = torch.device('cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu')
    amp = dev.type == 'cuda'
    scaler = torch.amp.GradScaler('cuda', enabled=amp)
    print('设备', dev, torch.cuda.get_device_name(0) if amp else '', flush=True)
    model = build_model().to(dev)
    start = 0
    if a.init:
        model.load_state_dict(torch.load(a.init, map_location='cpu', weights_only=True)['model'])
    if a.resume:
        ck = torch.load(a.resume, map_location='cpu', weights_only=True)
        model.load_state_dict(ck['model'])
        start = ck.get('iter', 0)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4)
    sched = lambda it: 0.5 * (1 + math.cos(math.pi * min(it, a.iters) / a.iters)) * min(1, it / 500)
    if a.data:
        ds = Disk(a.data)
        print('预合成数据', len(ds), '张', flush=True)

        def forever():
            while True:
                ds.refresh()
                print('本轮数据', len(ds), '张', flush=True)
                dl0 = DataLoader(ds, batch_size=a.bs, shuffle=True, num_workers=a.workers, persistent_workers=False, prefetch_factor=4, drop_last=True, pin_memory=True)
                for img, m in dl0:
                    yield gpu_batch(img.to(dev, non_blocking=True), m.to(dev, non_blocking=True))
        dl = forever()
    else:
        dl = DataLoader(Synth(), batch_size=a.bs, num_workers=a.workers, persistent_workers=True, prefetch_factor=4, worker_init_fn=worker_init)
    real = synth_val()
    log = open(os.path.join(a.out, 'log.txt'), 'a')
    best = -1
    t0 = time.time()
    it = start
    for x, y, w in dl:
        for g in opt.param_groups:
            g['lr'] = a.lr * sched(it)
        x, y, w = x.to(dev), y.to(dev), w.to(dev)
        with torch.autocast(dev.type, dtype=torch.float16, enabled=amp):
            logit = model(x)['out']
        logit = logit.float()
        bce = (F.binary_cross_entropy_with_logits(logit, y, reduction='none') * w).mean()
        p = torch.sigmoid(logit)
        dice = 1 - (2 * (p * y).sum((1, 2, 3)) + 1) / (p.sum((1, 2, 3)) + y.sum((1, 2, 3)) + 1)
        loss = bce + dice.mean()
        opt.zero_grad()
        scaler.scale(loss).backward()
        scaler.step(opt)
        scaler.update()
        it += 1
        if it % 50 == 0:
            msg = f'{it} loss {loss.item():.4f} bce {bce.item():.4f} dice {dice.mean().item():.4f} lr {a.lr * sched(it):.2e} {time.time() - t0:.0f}s'
            print(msg, flush=True)
            log.write(msg + '\n'); log.flush()
        if it % a.eval_every == 0 or it == a.iters:
            ious = eval_real(model, real, dev)
            m = float(np.mean(ious))
            if it % (a.eval_every * 2) == 0:  # 留中间存档
                torch.save({'model': model.state_dict(), 'iter': it}, os.path.join(a.out, f'it{it}.pt'))
            msg = f'EVAL {it} 合成验证集 IoU 平均 {m:.4f} 最差 {min(ious):.3f} ≥0.95 的 {sum(i >= 0.95 for i in ious)}/{len(ious)} ' + (' '.join(f'{i:.2f}' for i in ious) if len(ious) <= 30 else '')
            print(msg, flush=True)
            log.write(msg + '\n'); log.flush()
            torch.save({'model': model.state_dict(), 'iter': it}, os.path.join(a.out, 'last.pt'))
            if m > best:
                best = m
                torch.save({'model': model.state_dict(), 'iter': it, 'iou': m}, os.path.join(a.out, 'best.pt'))
        if it >= a.iters:
            break
    print('done', best)


if __name__ == '__main__':
    main()
