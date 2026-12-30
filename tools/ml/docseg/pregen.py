"""预先合成找纸模型的训练数据，存到硬盘，训练时只读文件，显卡才能跑满。
每张存成训练尺寸（384×384）：图 JPEG（质量 92），标签 PNG（0/255）。文件名 000123.jpg / 000123.png。
多进程，每个进程负责一段编号，重复运行会跳过已有的文件（可以中断后续跑、或追加更多张）。

用法：python -u tools/ml/docseg/pregen.py --out 目录 --n 200000 --procs 12
"""
import argparse
import os
import random
import sys
import time
from multiprocessing import Process

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import synth  # noqa: E402

S = 384


def work(out, start, end, seed):
    cv2.setNumThreads(1)
    random.seed(seed)
    np.random.seed(seed % (1 << 31))
    t0 = time.time()
    for i in range(start, end):
        fi, fm = os.path.join(out, f'{i:06d}.jpg'), os.path.join(out, f'{i:06d}.png')
        if os.path.exists(fi) and os.path.exists(fm):
            continue
        img, mask, _, _ = synth.make_sample()
        img = cv2.resize(img, (S, S), interpolation=cv2.INTER_AREA)
        m = cv2.resize(mask.astype(np.float32), (S, S), interpolation=cv2.INTER_AREA)
        cv2.imwrite(fi, img[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, 92])
        cv2.imwrite(fm, (m * 255).round().astype(np.uint8))
        if (i - start) % 2000 == 0:
            print(f'进程 {start // max(1, end - start)}：{i - start}/{end - start}，{time.time() - t0:.0f}s', flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--n', type=int, default=200000)
    ap.add_argument('--start', type=int, default=0, help='起始编号（追加数据时用）')
    ap.add_argument('--procs', type=int, default=12)
    ap.add_argument('--seed', type=int, default=20261127)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    print(f'目标 {a.start + a.n} 张', flush=True)  # 进度窗口靠这一行知道总数
    per =(a.n + a.procs - 1) // a.procs
    ps = []
    for k in range(a.procs):
        s, e = a.start + k * per, min(a.start + a.n, a.start + (k + 1) * per)
        p = Process(target=work, args=(a.out, s, e, a.seed + 1009 * k + a.start))
        p.start()
        ps.append(p)
    for p in ps:
        p.join()
    print('done', flush=True)


if __name__ == '__main__':
    main()
