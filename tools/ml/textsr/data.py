"""文字修复（两倍超分辨率）的合成训练数据。全程合成，不用任何真实照片。

目标图（HR）：干净扫描件的样子，白底、清晰的文字（各种字号、粗细、颜色）、表格线、印章、手写、点阵打印。
输入图（LR）：同一页先做轻微几何抖动、模糊，缩小一半（有时缩得更小再放回），加纸面噪声和 JPEG 压缩，
             再套一个随机的明暗曲线和残余底色。模拟“低清照片经过拉正和增强之后”的样子。
模型只处理亮度（单通道），颜色在 App 里用普通插值放大后合回去。

用法（自测）：python -I tools/ml/textsr/data.py 输出目录
"""
import math
import os
import random
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'docseg'))
import synth  # noqa: E402  复用字体和随机文字

rint, runi = synth.rint, synth.runi


def render_hr(W, H):
    """渲染一块高清目标图（灰度，0~255）"""
    img = Image.new('RGB', (W, H), (255, 255, 255))
    d = ImageDraw.Draw(img)
    y = rint(-10, 20)
    while y < H:
        k = random.random()
        if k < 0.6:  # 一行或几行字
            size = rint(14, 46)
            ink = random.choice([(0, 0, 0), (20, 20, 20), (40, 40, 40), (90, 90, 90), (140, 140, 140), (20, 40, 150), (190, 30, 30)])
            x = rint(-20, 40)
            n = int((W - x) / size * runi(0.5, 1.3))
            cjk = random.random() < 0.75
            s = synth.rand_text(n) if cjk else ''.join(random.choice(synth.LATIN + '  .,:-/()') for _ in range(int(n * 1.6)))
            f = synth.font(size, cjk=cjk or random.random() < 0.5)  # 中文必须用中文字体；英文数字两种都行
            if random.random() < 0.15:  # 粗体：描边
                d.text((x, y), s, fill=ink, font=f, stroke_width=1, stroke_fill=ink)
            else:
                d.text((x, y), s, fill=ink, font=f)
            y += int(size * runi(1.25, 2.0))
        elif k < 0.72:  # 表格线、下划线
            c = rint(0, 120)
            for _ in range(rint(1, 3)):
                d.line([(rint(0, W // 3), y), (rint(W // 2, W), y)], fill=(c, c, c), width=rint(1, 3))
                y += rint(8, 30)
            if random.random() < 0.5:
                x = rint(0, W)
                d.line([(x, y - 60), (x, y)], fill=(c, c, c), width=rint(1, 2))
        elif k < 0.8:  # 点阵打印的数字
            size = rint(16, 30)
            f = synth.font(size, cjk=False)
            tmp = Image.new('L', (W, size + 6), 255)
            ImageDraw.Draw(tmp).text((rint(0, 40), 0), synth.rand_digits(rint(6, 18)), fill=0, font=f)
            a = np.array(tmp)
            dots = np.ones_like(a) * 255
            p = rint(2, 3)
            dots[::p, ::p] = a[::p, ::p]
            dots = cv2.erode(dots, np.ones((2, 2), np.uint8)) if random.random() < 0.5 else dots
            g = rint(60, 160)
            col = np.where(dots < 128, g, 255).astype(np.uint8)
            img.paste(Image.fromarray(col).convert('RGB'), (0, y))
            y += size + rint(10, 30)
        elif k < 0.88:  # 手写：随机折线
            ink = random.choice([(10, 10, 10), (20, 30, 120)])
            sz = rint(18, 40)
            x = rint(0, 40)
            while x < W - sz:
                for _ in range(rint(2, 4)):
                    pts = [(x + runi(0, sz), y + runi(0, sz)) for _ in range(rint(2, 4))]
                    d.line(pts, fill=ink, width=rint(1, 3))
                x += int(sz * runi(1.0, 1.4))
            y += int(sz * 1.8)
        else:  # 印章一角
            synth.stamp(img, rint(0, W), y + rint(20, 60), rint(40, 90))
            y += rint(30, 80)
    g = np.array(img.convert('L'), np.float32)
    return g


def degrade(hr):
    """HR（灰度 float）→ LR（尺寸一半），模拟低清照片经过拉正、增强后的样子"""
    H, W = hr.shape
    x = hr.copy()
    if random.random() < 0.7:  # 亚像素抖动 / 轻微旋转（拉正时重采样）
        a = runi(-1.5, 1.5)
        M = cv2.getRotationMatrix2D((W / 2, H / 2), a, 1.0)
        M[:, 2] += np.random.uniform(-1, 1, 2)
        x = cv2.warpAffine(x, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        hr = cv2.warpAffine(hr, M, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    s = runi(0.3, 1.6)  # 对焦模糊
    x = cv2.GaussianBlur(x, (0, 0), s)
    if random.random() < 0.15:  # 抖动模糊
        L = rint(3, 7)
        k = np.zeros((L, L), np.float32)
        k[L // 2] = 1
        k = cv2.warpAffine(k, cv2.getRotationMatrix2D((L / 2, L / 2), runi(0, 180), 1), (L, L))
        x = cv2.filter2D(x, -1, k / max(k.sum(), 1e-6))
    lw, lh = W // 2, H // 2
    f = runi(1.0, 1.7) if random.random() < 0.5 else 1.0  # 有时比一半更低清
    x = cv2.resize(x, (max(8, int(lw / f)), max(8, int(lh / f))), interpolation=cv2.INTER_AREA)
    # 纸面噪声（拍照的传感器噪声在增强里被放大）
    x = x + np.random.normal(0, runi(0, 6), x.shape)
    x = np.clip(x, 0, 255).astype(np.uint8)
    if random.random() < 0.85:  # 手机 JPEG
        ok, enc = cv2.imencode('.jpg', x, [cv2.IMWRITE_JPEG_QUALITY, rint(30, 92)])
        x = cv2.imdecode(enc, 0)
    x = cv2.resize(x, (lw, lh), interpolation=cv2.INTER_CUBIC if f > 1 else cv2.INTER_LINEAR).astype(np.float32)
    if random.random() < 0.6:
        # 模拟 enhanceDocument 的曲线（App 里是先增强、再修复）：暗度低于“噪声底”的变纯白，最深的变纯黑。
        # 模糊后的细笔画暗度低，会被削掉一截，这就是 v1 断笔的原因。目标图套同一条曲线（清晰的笔画不会被削），
        # 模型要学会把被削断的笔画接回来，输出的色调也和增强后一致
        floor = runi(6, 28)  # 太高会让输入里的淡字整个消失，模型只能凭空猜
        dmax = runi(floor + 60, 230)
        g = runi(0.8, 1.1)
        if random.random() < 0.5:  # 增强里的锐化
            bl = cv2.GaussianBlur(x, (0, 0), runi(0.8, 1.5))
            x = x + runi(0.3, 0.8) * (x - bl)

        def curve(v):
            t = np.clip((255 - v - floor) / (dmax - floor), 0, 1)
            return 255 - 255 * np.power(t, g)
        return np.clip(curve(x), 0, 255), np.clip(curve(hr), 0, 255)
    # 增强之后残留的底色和明暗曲线
    bg = runi(225, 255)
    gamma = runi(0.7, 1.4)
    x = 255 * np.power(np.clip(x / 255, 0, 1), gamma)
    x = x * (bg / 255)
    if random.random() < 0.3:  # 残留的不均匀底色
        ys, xs = np.mgrid[0:lh, 0:lw].astype(np.float32)
        x = x * (1 - runi(0, 0.08) * ((xs / lw) * math.cos(runi(0, 6.3)) + (ys / lh) * math.sin(runi(0, 6.3))))
    return np.clip(x, 0, 255), hr


def make_pair(hr_size=192):
    hr = render_hr(hr_size, hr_size)
    lr, hr = degrade(hr)
    return lr.astype(np.float32) / 255, hr.astype(np.float32) / 255


if __name__ == '__main__':
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    random.seed(1)
    np.random.seed(1)
    rows = []
    for i in range(6):
        lr, hr = make_pair(256)
        up = cv2.resize(lr, (256, 256), interpolation=cv2.INTER_CUBIC)
        rows.append(np.concatenate([up, hr], 1))
    cv2.imwrite(os.path.join(out, 'textsr_pairs.png'), (np.concatenate(rows, 0) * 255).clip(0, 255).astype(np.uint8))
    print('ok')
