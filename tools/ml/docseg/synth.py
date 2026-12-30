"""找纸模型的合成训练数据。全程本机生成，不用任何真实证件照片。

一张合成照片 = 背景（CC0 材质 / 纯色 / 键盘 / 白桌面）+ 杂物 + 底下垫的纸 + 目标纸张（透视、卷曲、折痕）
            + 遮挡物 + 光照阴影反光 + 模糊噪声压缩。
标签：目标纸张露在外面的部分（mask），以及目标纸张四个角（可能在画面外）。

用法（自测，出几张看看）：python -I tools/ml/docseg/synth.py 输出目录 张数
"""
import math
import os
import sys
import glob
import random

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
TEX_DIR = os.path.join(ROOT, 'vendor-ml', 'textures')
FONTS_CJK = ['/System/Library/Fonts/Hiragino Sans GB.ttc', '/System/Library/Fonts/STHeiti Light.ttc',
             '/System/Library/Fonts/STHeiti Medium.ttc', '/System/Library/Fonts/Supplemental/Songti.ttc',
             # Windows自带的中文字体
             'C:/Windows/Fonts/msyh.ttc', 'C:/Windows/Fonts/msyhbd.ttc', 'C:/Windows/Fonts/simhei.ttf',
             'C:/Windows/Fonts/simsun.ttc', 'C:/Windows/Fonts/simkai.ttf', 'C:/Windows/Fonts/simfang.ttf', 'C:/Windows/Fonts/Deng.ttf']
FONTS_CJK = [f for f in [os.getenv('CJK_FONT',''), *FONTS_CJK] if os.path.isfile(f)] or [None]
FONT_LATIN = next((f for f in ['/System/Library/Fonts/Helvetica.ttc', 'C:/Windows/Fonts/arial.ttf'] if os.path.exists(f)), None)
HANZI = ('的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经'
         '十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内'
         '数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流'
         '路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处府研华局监督管理营业执照注册资本成立日期住所经营范围统一社会信用代码登记机关'
         '发票联号码金额合计税价开户许可证银行账号核准有限责任公司股份法定代表人')
LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'


def rint(a, b):
    return random.randint(a, b)


def runi(a, b):
    return random.uniform(a, b)


_FONT_CACHE = {}


def font(size, cjk=True):
    """字体按（文件, 字号）缓存：每次都打开字体文件很慢（Windows 的微软雅黑有 20 MB）"""
    f = random.choice(FONTS_CJK) if cjk else FONT_LATIN
    key = (f, size)
    if key not in _FONT_CACHE:
        try:
            _FONT_CACHE[key] = ImageFont.truetype(f, size)
        except OSError:
            _FONT_CACHE[key] = ImageFont.load_default()
        if len(_FONT_CACHE) > 400:
            _FONT_CACHE.pop(next(iter(_FONT_CACHE)))
    return _FONT_CACHE[key]


def rand_text(n):
    return ''.join(random.choice(HANZI) for _ in range(n))


def rand_digits(n):
    return ''.join(random.choice('0123456789') for _ in range(n))


# ———————————————————— 纸张页面 ————————————————————

PAPER_COLORS = [(250, 250, 248), (246, 244, 238), (252, 250, 242), (240, 240, 240), (248, 246, 250), (236, 236, 232)]
TINTS = [(250, 236, 238), (244, 240, 226), (232, 240, 248), (246, 246, 236), (238, 246, 238), (250, 244, 230)]
INK = [(20, 20, 20), (40, 40, 45), (30, 30, 80), (60, 60, 60)]


def text_block(d, x0, y0, x1, y1, size, ink, line_gap=1.6, cjk=True, jitter=0):
    f = font(size, cjk)
    y = y0
    while y + size < y1:
        n = max(1, int((x1 - x0) / (size * (1.0 if cjk else 0.55)) * runi(0.4, 1.0)))
        s = rand_text(n) if cjk else ''.join(random.choice(LATIN + '    ') for _ in range(int(n * 1.6)))
        d.text((x0 + rint(-jitter, jitter), y), s, fill=ink, font=f)
        y += int(size * line_gap * runi(0.9, 1.15))


def guilloche_border(img, x0, y0, x1, y1, band, color):
    """证书花边：一圈带子里画几组正弦花纹"""
    d = ImageDraw.Draw(img)
    for k in range(rint(3, 6)):
        amp = band * runi(0.2, 0.45)
        per = runi(10, 30)
        ph = runi(0, 6.28)
        off = band * runi(0.3, 0.7)
        col = tuple(int(c * runi(0.85, 1.1)) for c in color)
        for side in range(4):
            if side in (0, 2):
                L = x1 - x0
                yb = y0 + off if side == 0 else y1 - off
                pts = [(x0 + t, yb + amp * math.sin(t / per + ph + k)) for t in range(0, int(L), 2)]
            else:
                L = y1 - y0
                xb = x0 + off if side == 3 else x1 - off
                pts = [(xb + amp * math.sin(t / per + ph + k), y0 + t) for t in range(0, int(L), 2)]
            d.line(pts, fill=col, width=1)
    d.rectangle([x0, y0, x1, y1], outline=color, width=2)
    d.rectangle([x0 + band, y0 + band, x1 - band, y1 - band], outline=color, width=1)


def dense_guilloche(img, x0, y0, x1, y1, band, colors):
    """密集花边（营业执照、许可证那种）：整条带子先铺底色，再密密地画几十条交错的正弦线。
    run3 在这类真实证书上把花边当成了“不是纸”，所以单独加这种页面。"""
    d = ImageDraw.Draw(img)
    if random.random() < 0.6:  # 带子底色
        fc = tuple(min(255, int(c * runi(1.1, 1.5))) for c in colors[0])  # 比花纹浅
        for r in ([x0, y0, x1, y0 + band], [x0, y1 - band, x1, y1], [x0, y0, x0 + band, y1], [x1 - band, y0, x1, y1]):
            d.rectangle(r, fill=fc)
    n = rint(12, 40)
    per = runi(4, 14)
    for k in range(n):
        col = random.choice(colors)
        amp = band * runi(0.15, 0.5)
        off = band * runi(0.15, 0.85)
        ph = k * runi(0.2, 0.7)
        for side in range(4):
            if side in (0, 2):
                L = x1 - x0
                yb = y0 + off if side == 0 else y1 - off
                pts = [(x0 + t, yb + amp * math.sin(t / per + ph)) for t in range(0, int(L), 2)]
            else:
                L = y1 - y0
                xb = x0 + off if side == 3 else x1 - off
                pts = [(xb + amp * math.sin(t / per + ph), y0 + t) for t in range(0, int(L), 2)]
            d.line(pts, fill=col, width=1)
    d.rectangle([x0, y0, x1, y1], outline=colors[0], width=rint(1, 3))
    d.rectangle([x0 + band, y0 + band, x1 - band, y1 - band], outline=colors[-1], width=rint(1, 2))


def micro_pattern(img, x0, y0, x1, y1, base):
    """防伪底纹：整片区域铺细密的波纹线（间距几个像素），可能两组交叉成网"""
    d = ImageDraw.Draw(img)
    for fam in range(rint(1, 2)):
        gap = runi(2.5, 7)
        amp = runi(1, 6)
        per = runi(6, 30)
        col = tuple(max(0, int(c * runi(0.8, 0.95))) for c in base)
        if random.random() < 0.3:
            col = (rint(150, 220), rint(150, 220), rint(150, 220))
        horiz = (fam == 0) == (random.random() < 0.7)
        if horiz:
            y = y0
            while y < y1:
                d.line([(x, y + amp * math.sin(x / per + y * 0.05)) for x in range(int(x0), int(x1), 3)], fill=col, width=1)
                y += gap
        else:
            x = x0
            while x < x1:
                d.line([(x + amp * math.sin(y / per + x * 0.05), y) for y in range(int(y0), int(y1), 3)], fill=col, width=1)
                x += gap


def emblem_watermark(img, cx, cy, r, base):
    """居中的大号浅色团花：同心圆加放射线"""
    d = ImageDraw.Draw(img)
    col = tuple(max(0, int(c * runi(0.85, 0.95))) for c in base)
    for k in range(rint(4, 12)):
        rr = r * (k + 1) / 12
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=col, width=1)
    for k in range(rint(24, 72)):
        a = 2 * math.pi * k / 72
        d.line([(cx, cy), (cx + r * math.cos(a), cy + r * math.sin(a))], fill=col, width=1)


def texture_overlay(arr):
    """把一块 CC0 材质淡淡地叠在纸面上（整页或一块区域），让模型别把“有纹理”当成“不是纸”"""
    h, w = arr.shape[:2]
    if random.random() < 0.5:
        x0, y0, x1, y1 = 0, 0, w, h
    else:
        x0, y0 = rint(0, w // 2), rint(0, h // 2)
        x1, y1 = rint(x0 + w // 4, w), rint(y0 + h // 4, h)
    t = bg_texture(y1 - y0, x1 - x0)
    g = t.mean(2, keepdims=True)
    t = g + (t - g) * runi(0, 0.6)  # 纸上的底纹一般颜色淡
    a = runi(0.1, 0.4)
    reg = arr[y0:y1, x0:x1].astype(np.float32)
    if random.random() < 0.5:  # 正片叠底：像印上去的
        out = reg * (1 - a + a * t / 255)
    else:
        out = reg * (1 - a) + t * a
    arr[y0:y1, x0:x1] = np.clip(out, 0, 255)
    return arr


def stamp(img, cx, cy, r):
    d = ImageDraw.Draw(img)
    col = (rint(180, 230), rint(20, 60), rint(30, 60))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=col, width=max(2, r // 18))
    d.polygon([(cx + r * 0.3 * math.cos(a), cy + r * 0.3 * math.sin(a)) for a in [i * 4 * math.pi / 5 - math.pi / 2 for i in range(5)]], fill=col)
    f = font(max(8, r // 4))
    for i, ch in enumerate(rand_text(rint(6, 12))):
        a = math.pi * (0.8 + 1.4 * i / 12)
        d.text((cx + r * 0.72 * math.cos(a) - r // 8, cy + r * 0.72 * math.sin(a) - r // 8), ch, fill=col, font=f)


def dense_extras(img, w, h):
    """往页面上加大号彩色字、色块、照片、二维码（模型容易把大块内容当成“不是纸”）"""
    d = ImageDraw.Draw(img)
    for _ in range(rint(0, 3)):
        k = random.random()
        x, y = rint(0, int(w * 0.7)), rint(0, int(h * 0.8))
        if k < 0.35:  # 大号彩色字
            ts = int(min(w, h) * runi(0.08, 0.16))
            col = random.choice([(rint(190, 230), rint(150, 185), rint(30, 80)), (rint(180, 230), 30, 30), (20, 40, rint(120, 180)), (10, 10, 10)])
            d.text((x, y), rand_text(rint(2, 5)), fill=col, font=font(ts))
        elif k < 0.6:  # 色块 / 表头底色
            bw, bh = int(w * runi(0.2, 0.8)), int(h * runi(0.03, 0.15))
            d.rectangle([x, y, x + bw, y + bh], fill=tuple(rint(40, 230) for _ in range(3)))
        elif k < 0.8:  # 照片
            bw, bh = int(w * runi(0.15, 0.4)), int(h * runi(0.1, 0.3))
            ph = (np.random.rand(8, 8, 3) * 255).astype(np.uint8)
            ph = cv2.resize(ph, (bw, bh), interpolation=cv2.INTER_CUBIC)
            img.paste(Image.fromarray(ph), (x, y))
        else:  # 二维码
            n = rint(21, 33)
            q = (np.random.rand(n, n) > 0.5).astype(np.uint8) * 255
            sz = int(min(w, h) * runi(0.08, 0.15))
            q = cv2.resize(255 - q, (sz, sz), interpolation=cv2.INTER_NEAREST)
            img.paste(Image.fromarray(q).convert('RGB'), (x, y))


def page_doc(w, h, bg):
    img = Image.new('RGB', (w, h), bg)
    d = ImageDraw.Draw(img)
    ink = random.choice(INK)
    m = int(w * runi(0.06, 0.13))
    y = m
    if random.random() < 0.85:
        ts = int(w * runi(0.035, 0.06))
        d.text((w // 2 - ts * 4, y), rand_text(rint(4, 10)), fill=ink, font=font(ts))
        y += int(ts * 2.2)
    while y < h - m * 1.5:
        kind = random.random()
        if kind < 0.6:
            hh = int(h * runi(0.08, 0.25))
            text_block(d, m, y, w - m, min(h - m, y + hh), int(w * runi(0.018, 0.03)), ink)
            y += hh + int(h * 0.02)
        elif kind < 0.85:
            rows, cols = rint(3, 8), rint(2, 6)
            th = int(h * runi(0.1, 0.3))
            th = min(th, h - m - y)
            if th < 30:
                break
            for r in range(rows + 1):
                d.line([(m, y + r * th // rows), (w - m, y + r * th // rows)], fill=ink, width=1)
            for c in range(cols + 1):
                d.line([(m + c * (w - 2 * m) // cols, y), (m + c * (w - 2 * m) // cols, y + th)], fill=ink, width=1)
            fs = max(8, th // rows // 2)
            for r in range(rows):
                for c in range(cols):
                    if random.random() < 0.7:
                        d.text((m + c * (w - 2 * m) // cols + 4, y + r * th // rows + 3), rand_text(rint(2, 5)), fill=ink, font=font(fs))
            y += th + int(h * 0.03)
        else:
            stamp(img, rint(m + 40, w - m - 40), min(h - m - 40, y + 40), int(w * runi(0.06, 0.1)))
            y += int(h * 0.1)
    return img


def page_cert(w, h, bg):
    """证书：外圈白色留白，花边，里面有底纹色"""
    img = Image.new('RGB', (w, h), bg)
    mg = int(min(w, h) * runi(0.01, 0.1))
    band = int(min(w, h) * runi(0.025, 0.05))
    tint = random.choice(TINTS) if random.random() < 0.7 else bg
    if random.random() < 0.25:  # 颜色更重的底（蓝色许可证、绿色执照之类）
        tint = random.choice([(200, 222, 245), (215, 235, 215), (245, 220, 200), (230, 215, 240)])
    d = ImageDraw.Draw(img)
    d.rectangle([mg, mg, w - mg, h - mg], fill=tint)
    if random.random() < 0.5:  # 防伪底纹
        micro_pattern(img, mg, mg, w - mg, h - mg, tint)
    if random.random() < 0.3:
        emblem_watermark(img, w // 2, h // 2, int(min(w, h) * runi(0.2, 0.4)), tint)
    if random.random() < 0.6:  # 密集花边，带子更宽
        band = int(min(w, h) * runi(0.04, 0.1))
        hue = random.choice([(120, 150, 190), (190, 150, 90), (150, 120, 160), (110, 160, 140), (180, 110, 110)])
        cols = [tuple(min(255, max(0, int(c * runi(0.7, 1.15)))) for c in hue) for _ in range(rint(2, 4))]
        dense_guilloche(img, mg, mg, w - mg, h - mg, band, cols)
    else:
        guilloche_border(img, mg, mg, w - mg, h - mg, band, (rint(90, 160), rint(90, 150), rint(70, 130)))
    if random.random() < 0.6:  # 国徽一类的圆形图案
        r = int(min(w, h) * runi(0.06, 0.1))
        cx = w // 2
        d.ellipse([cx - r, mg - r // 2, cx + r, mg + r * 1.5], fill=(rint(190, 230), rint(40, 80), 40), outline=(220, 180, 60), width=4)
    ts = int(min(w, h) * runi(0.07, 0.11))
    gold = (rint(190, 220), rint(150, 180), rint(40, 80))
    d.text((w // 2 - int(ts * 2), mg + band + int(h * 0.15)), rand_text(4), fill=gold, font=font(ts))
    text_block(d, mg + band * 2, int(h * 0.45), w // 2, h - mg - band * 2, int(min(w, h) * 0.025), random.choice(INK), 2.0)
    text_block(d, w // 2 + band, int(h * 0.45), w - mg - band * 2, int(h * 0.7), int(min(w, h) * 0.025), random.choice(INK), 2.0)
    if random.random() < 0.8:
        stamp(img, int(w * 0.78), int(h * 0.75), int(min(w, h) * 0.08))
    if random.random() < 0.5:  # 页脚印在花边外
        d.text((mg + band, h - mg + 2), rand_text(rint(6, 12)), fill=random.choice(INK), font=font(max(8, mg // 2)))
    return img


def page_receipt(w, h, bg):
    img = Image.new('RGB', (w, h), bg)
    d = ImageDraw.Draw(img)
    col = (rint(110, 170),) * 3 if random.random() < 0.5 else random.choice(INK)
    text_block(d, int(w * 0.08), int(h * 0.05), int(w * 0.92), int(h * 0.95), int(w * runi(0.035, 0.06)), col, 1.5)
    if random.random() < 0.5:  # 红色标题和印章
        d.text((int(w * 0.2), int(h * 0.02)), rand_text(rint(4, 8)), fill=(200, 60, 40), font=font(int(w * 0.06)))
        stamp(img, int(w * 0.65), int(h * 0.7), int(w * 0.12))
    if random.random() < 0.4:  # 撕边孔
        for y in range(int(h * 0.05), h, int(h * 0.08)):
            for x in (int(w * 0.03), int(w * 0.97)):
                d.ellipse([x - 6, y - 6, x + 6, y + 6], fill=tuple(int(c * 0.85) for c in bg))
    return img


def page_card(w, h, bg):
    base = random.choice([(230, 240, 248), (250, 236, 236), (240, 240, 230), (220, 230, 245)])
    img = Image.new('RGB', (w, h), base)
    d = ImageDraw.Draw(img)
    for _ in range(rint(10, 40)):  # 底纹
        x, y = rint(0, w), rint(0, h)
        d.arc([x - 80, y - 80, x + 80, y + 80], rint(0, 360), rint(0, 360), fill=tuple(int(c * 0.9) for c in base))
    if random.random() < 0.6:
        px0 = int(w * 0.65)
        d.rectangle([px0, int(h * 0.15), int(w * 0.92), int(h * 0.75)], fill=(rint(120, 200), rint(100, 180), rint(90, 170)))
    text_block(d, int(w * 0.06), int(h * 0.12), int(w * 0.6), int(h * 0.75), int(h * 0.07), random.choice(INK), 1.7)
    d.text((int(w * 0.06), int(h * 0.82)), rand_digits(18), fill=(20, 20, 20), font=font(int(h * 0.07), False))
    return img


def page_hand(w, h, bg):
    img = Image.new('RGB', (w, h), bg)
    d = ImageDraw.Draw(img)
    if random.random() < 0.5:  # 横线纸
        gap = int(h * runi(0.03, 0.05))
        lc = (rint(150, 200), rint(170, 210), rint(200, 235))
        for y in range(int(h * 0.08), h - int(h * 0.04), gap):
            d.line([(0, y), (w, y)], fill=lc, width=1)
    ink = random.choice([(20, 20, 30), (20, 30, 90), (10, 10, 10)])
    m = int(w * runi(0.05, 0.12))
    y = int(h * runi(0.05, 0.1))
    sz = int(w * runi(0.025, 0.045))
    while y < h - m:
        x = m + rint(0, sz * 2)
        end = w - m - rint(0, w // 3)
        while x < end:  # 一个“字”：几笔随机折线
            for _ in range(rint(2, 5)):
                pts = [(x + runi(0, sz), y + runi(0, sz)) for _ in range(rint(2, 4))]
                d.line(pts, fill=ink, width=rint(1, 3))
            x += int(sz * runi(1.0, 1.4))
        y += int(sz * runi(1.6, 2.4))
    return img


def page_blank(w, h, bg):
    img = Image.new('RGB', (w, h), bg)
    d = ImageDraw.Draw(img)
    if random.random() < 0.6:
        text_block(d, int(w * 0.1), int(h * 0.1), int(w * 0.9), int(h * runi(0.15, 0.4)), int(w * 0.025), random.choice(INK))
    return img


PAGE_KINDS = [(page_doc, 0.28), (page_cert, 0.28), (page_receipt, 0.1), (page_card, 0.09), (page_hand, 0.13), (page_blank, 0.12)]
ASPECTS = {'doc': [1.414, 1.294, 1.5], 'cert': [0.707, 0.75, 1.414], 'receipt': [2.0, 2.5, 0.5, 0.55], 'card': [0.631], 'hand': [1.414, 1.3], 'blank': [1.414, 0.707, 1.0]}


_POOL = []


def render_page(long_side=640):
    """每个进程缓存 24 页，大约每 3 次换一页新的（渲染文字比较慢）"""
    if len(_POOL) < 24 or random.random() < 0.35:
        p = _render_page(long_side)
        if len(_POOL) < 24:
            _POOL.append(p)
        else:
            _POOL[random.randrange(24)] = p
        return p
    return random.choice(_POOL)


def _render_page(long_side=640):
    f = random.choices([k for k, _ in PAGE_KINDS], weights=[p for _, p in PAGE_KINDS])[0]
    name = f.__name__[5:]
    ar = random.choice(ASPECTS[name])  # 高 / 宽
    if ar >= 1:
        h, w = long_side, int(long_side / ar)
    else:
        w, h = long_side, int(long_side * ar)
    bg = random.choice(PAPER_COLORS)
    if random.random() < 0.08:
        bg = random.choice([(250, 240, 180), (250, 215, 220), (210, 230, 250), (215, 240, 215)])  # 彩色纸
    img = f(w, h, bg)
    if name in ('doc', 'cert', 'blank', 'receipt') and random.random() < 0.5:
        dense_extras(img, w, h)
    alpha = np.full((h, w), 255, np.uint8)
    if name == 'card':  # 圆角
        r = int(min(w, h) * 0.06)
        a = Image.new('L', (w, h), 0)
        ImageDraw.Draw(a).rounded_rectangle([0, 0, w - 1, h - 1], r, fill=255)
        alpha = np.array(a)
    arr = np.array(img).astype(np.float32)
    if name != 'card' and random.random() < 0.2:
        arr = texture_overlay(arr)
    arr += np.random.normal(0, runi(0, 3), arr.shape)  # 纸面纹理
    return np.clip(arr, 0, 255).astype(np.uint8), alpha, name


# ———————————————————— 背景 ————————————————————

_TEX = None


def textures():
    global _TEX
    if _TEX is None:
        _TEX = sorted(glob.glob(os.path.join(TEX_DIR, '*.jpg')))
    return _TEX


_TEX_CACHE = {}


def bg_texture(H, W):
    f = random.choice(textures())
    if f not in _TEX_CACHE:  # 每个进程缓存 40 张解码好的材质
        if len(_TEX_CACHE) >= 40:
            _TEX_CACHE.pop(random.choice(list(_TEX_CACHE)))
        _TEX_CACHE[f] = cv2.imread(f)[:, :, ::-1]
    t = _TEX_CACHE[f]
    s = runi(0.5, 2.0)
    t = cv2.resize(t, None, fx=s, fy=s)
    if random.random() < 0.5:
        t = np.rot90(t, rint(1, 3)).copy()
    while t.shape[0] < H or t.shape[1] < W:
        t = np.concatenate([t, t[::-1]], 0) if t.shape[0] < H else np.concatenate([t, t[:, ::-1]], 1)
    y, x = rint(0, t.shape[0] - H), rint(0, t.shape[1] - W)
    t = t[y:y + H, x:x + W].astype(np.float32)
    t = t * runi(0.5, 1.3) + runi(-30, 30)  # 明暗
    if random.random() < 0.3:  # 去色或偏色
        g = t.mean(2, keepdims=True)
        t = g + (t - g) * runi(0, 1.5)
    return np.clip(t, 0, 255)


def bg_plain(H, W):
    c = np.array([rint(20, 250)] * 3, np.float32) if random.random() < 0.5 else np.array([rint(20, 250), rint(20, 250), rint(20, 250)], np.float32)
    img = np.ones((H, W, 3), np.float32) * c
    img += np.random.normal(0, runi(1, 8), (H, W, 1))
    return np.clip(img, 0, 255)


def bg_white_table(H, W):
    """白桌面 / 白色大理石：和纸很像"""
    v = rint(200, 245)
    img = np.ones((H, W, 3), np.float32) * np.array([v, v - rint(0, 8), v - rint(0, 12)], np.float32)
    if random.random() < 0.6:  # 大理石纹
        n = cv2.resize(np.random.rand(8, 8).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
        veins = np.abs(np.sin(n * runi(10, 30)))
        img -= (veins < 0.08)[..., None] * runi(10, 40)
    img += np.random.normal(0, 3, (H, W, 1))
    return np.clip(img, 0, 255)


def bg_keyboard(H, W):
    base = rint(15, 60)
    img = np.full((H, W, 3), base, np.uint8)
    key = rint(30, 70)
    gap = int(key * 0.15)
    ox, oy = rint(0, key), rint(0, key)
    kc = base + rint(10, 40)
    for y in range(-oy, H, key):
        for x in range(-ox + (y // key % 2) * key // 3, W, key):
            cv2.rectangle(img, (x + gap, y + gap), (x + key - gap, y + key - gap), (kc, kc, kc), -1)
            if random.random() < 0.5:
                cv2.putText(img, random.choice(LATIN[:26]), (x + key // 3, y + key * 2 // 3), cv2.FONT_HERSHEY_SIMPLEX, key / 80, (min(255, kc + 60),) * 3, 1)
    return img.astype(np.float32)


def background(H, W):
    r = random.random()
    if r < 0.55 and textures():
        return bg_texture(H, W)
    if r < 0.7:
        return bg_plain(H, W)
    if r < 0.85:
        return bg_white_table(H, W)
    return bg_keyboard(H, W)


def clutter(img, n):
    H, W = img.shape[:2]
    for _ in range(n):
        k = random.random()
        col = tuple(float(c) for c in np.random.randint(0, 255, 3))
        if k < 0.3:  # 水果、杯子
            r = int(min(H, W) * runi(0.05, 0.15))
            cv2.circle(img, (rint(0, W), rint(0, H)), r, col, -1)
        elif k < 0.55:  # 线缆
            p = np.array([[rint(0, W), rint(0, H)] for _ in range(4)], np.float32)
            t = np.linspace(0, 1, 60)[:, None]
            curve = ((1 - t) ** 3) * p[0] + 3 * ((1 - t) ** 2) * t * p[1] + 3 * (1 - t) * t * t * p[2] + t ** 3 * p[3]
            cv2.polylines(img, [curve.astype(np.int32)], False, col, rint(3, 10))
        elif k < 0.75:  # 笔
            x, y = rint(0, W), rint(0, H)
            a = runi(0, math.pi)
            L = min(H, W) * runi(0.2, 0.5)
            cv2.line(img, (x, y), (int(x + L * math.cos(a)), int(y + L * math.sin(a))), col, rint(6, 14))
        else:  # 手机、书
            w, h = int(W * runi(0.1, 0.3)), int(H * runi(0.15, 0.35))
            box = cv2.boxPoints(((rint(0, W), rint(0, H)), (w, h), runi(0, 90))).astype(np.int32)
            cv2.fillPoly(img, [box], col)


# ———————————————————— 几何 ————————————————————

def page_warp_fn(w, h):
    """纸面自身的弯曲：返回位移函数 d(x, y) -> (dx, dy)（纸面像素），以及明暗调制"""
    kinds = []
    A = min(w, h)
    if random.random() < 0.35:  # 两侧向里弓（卷曲的纸）或向外鼓
        a = A * runi(-0.06, 0.06)
        kinds.append(lambda x, y: ((x / w - 0.5) * 2 * a * np.sin(np.pi * y / h), 0 * x))
    if random.random() < 0.35:  # 上下边弯
        a = A * runi(-0.05, 0.05)
        kinds.append(lambda x, y: (0 * x, (y / h - 0.5) * 2 * a * np.sin(np.pi * x / w)))
    if random.random() < 0.3:  # 随机低频
        g = np.random.randn(2, 3, 3).astype(np.float32) * A * runi(0.005, 0.025)
        gx = cv2.resize(g[0], (64, 64), interpolation=cv2.INTER_CUBIC)
        gy = cv2.resize(g[1], (64, 64), interpolation=cv2.INTER_CUBIC)

        def f(x, y, gx=gx, gy=gy):
            xi = np.clip((x / w * 63).astype(np.int32), 0, 63)
            yi = np.clip((y / h * 63).astype(np.int32), 0, 63)
            return gx[yi, xi], gy[yi, xi]
        kinds.append(f)

    def disp(x, y):
        dx = np.zeros_like(x)
        dy = np.zeros_like(y)
        for k in kinds:
            a, b = k(x, y)
            dx = dx + a
            dy = dy + b
        return dx, dy
    return disp, bool(kinds)


def place_page(page, alpha, H, W, mode):
    """把纸放进画面：返回 RGB(float) 层、alpha 层（0~1）、四角（画面坐标）"""
    h, w = page.shape[:2]
    # 纸在画面里的大小：多数占 35%～90%；mode='big' 时偏大，可能超出画面
    frac = runi(0.35, 0.95) if mode != 'big' else runi(0.8, 1.3)
    s = math.sqrt(frac * H * W / (w * h))
    if max(w * s, h * s) > 1.4 * max(H, W):
        s = 1.4 * max(H, W) / max(w, h)
    rot = runi(-25, 25) + (random.random() < 0.12) * 90
    cx = W / 2 + runi(-0.2, 0.2) * W
    cy = H / 2 + runi(-0.2, 0.2) * H
    if mode == 'big':
        cx += runi(-0.15, 0.15) * W
        cy += runi(-0.15, 0.15) * H
    corners = np.array([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], np.float32) * s
    c, sn = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    corners = corners @ np.array([[c, sn], [-sn, c]], np.float32) + np.array([cx, cy], np.float32)
    # 透视：四角随机挪动
    jit = min(H, W) * runi(0.0, 0.12)
    corners += np.random.uniform(-jit, jit, (4, 2)).astype(np.float32)
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
    Hm = cv2.getPerspectiveTransform(src, corners)
    Hinv = np.linalg.inv(Hm)
    disp, bent = page_warp_fn(w, h)
    # 映射在 1/4 分辨率的网格上算，再插值放大（变形很平滑，结果几乎一样，快很多）
    gh, gw = H // 4 + 1, W // 4 + 1
    ys, xs = np.mgrid[0:gh, 0:gw].astype(np.float32)
    xs *= (W - 1) / (gw - 1)
    ys *= (H - 1) / (gh - 1)
    P = np.stack([xs.ravel(), ys.ravel(), np.ones(gh * gw, np.float32)])
    Q = Hinv @ P
    px, py = Q[0] / Q[2], Q[1] / Q[2]
    if bent:  # 反解 q + d(q) = p
        qx, qy = px.copy(), py.copy()
        for _ in range(4):
            dx, dy = disp(qx, qy)
            qx, qy = px - dx, py - dy
        px, py = qx, qy
    mxs, mys = px.reshape(gh, gw).astype(np.float32), py.reshape(gh, gw).astype(np.float32)
    mx = cv2.resize(mxs, (W, H), interpolation=cv2.INTER_LINEAR)
    my = cv2.resize(mys, (W, H), interpolation=cv2.INTER_LINEAR)
    layer = cv2.remap(page, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0)).astype(np.float32)
    a = cv2.remap(alpha, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0).astype(np.float32) / 255
    if bent:  # 弯曲处明暗变化
        dxm, dym = disp(mxs, mys)
        shade = cv2.resize((1 + 0.004 * (dxm + dym) * runi(-1, 1)).astype(np.float32), (W, H), interpolation=cv2.INTER_LINEAR)
        layer *= np.clip(shade, 0.75, 1.15)[..., None]
    # 真实角点（含弯曲）
    cs = []
    for (x, y) in src:
        dx, dy = disp(np.array([x], np.float32), np.array([y], np.float32))
        v = Hm @ np.array([x + dx[0], y + dy[0], 1.0])
        cs.append([v[0] / v[2], v[1] / v[2]])
    return layer, a, np.array(cs, np.float32)


def composite(img, layer, a, shadow=True, strength=None):
    if shadow:  # 纸下的投影：让纸压纸的边有一点暗线
        k = rint(3, 11) | 1
        sh = cv2.GaussianBlur(a, (k * 3, k * 3), 0)
        off = (rint(-4, 4), rint(1, 6))
        sh = np.roll(np.roll(sh, off[1], 0), off[0], 1)
        img *= (1 - 0.35 * (strength if strength is not None else runi(0.2, 1)) * np.clip(sh - a, 0, 1))[..., None]
    img[:] = img * (1 - a[..., None]) + layer * a[..., None]


def make_sample(H=None, W=None):
    if H is None:
        H, W = random.choice([(448, 336), (336, 448), (448, 252), (252, 448), (400, 400)])
    img = background(H, W)
    clutter(img, rint(0, 4))
    mode = 'big' if random.random() < 0.4 else 'normal'
    page, alpha, kind = render_page()
    # 底下垫的纸（纸压纸）：大一圈的白纸，或者一叠错开的纸
    has_under = random.random() < 0.35
    if has_under:
        under = render_page()[0] if random.random() < 0.4 else np.full_like(page, random.choice(PAPER_COLORS)[0])
        ua = np.full(under.shape[:2], 255, np.uint8)
        state = random.getstate()
        l2, a2, _ = place_page(under, ua, H, W, 'big' if random.random() < 0.5 else 'normal')
        # 错开、转一点：真实的纸压纸，下面那张露出来的边宽窄不一；四边均匀平行的白边更像证书自己的留白（run5 把两者搞混了）
        M = cv2.getRotationMatrix2D((W / 2, H / 2), runi(-8, 8), 1.0)
        M[:, 2] += [runi(-0.1, 0.1) * W, runi(-0.1, 0.1) * H]
        l2 = cv2.warpAffine(l2, M, (W, H), flags=cv2.INTER_LINEAR, borderValue=0)
        a2 = cv2.warpAffine(a2, M, (W, H), flags=cv2.INTER_LINEAR, borderValue=0)
        l2 *= np.array([runi(0.84, 0.98)] * 3, np.float32) * np.random.uniform(0.97, 1.03, 3).astype(np.float32)  # 两张纸的白不一样
        composite(img, l2, a2)
        random.setstate(state)
    # 画面里别处还有别的纸
    other = None
    if random.random() < 0.25:
        p2, al2, _ = render_page()
        l2, other, _ = place_page(p2, al2, H, W, 'normal')
        composite(img, l2, other)
    layer, a, corners = place_page(page, alpha, H, W, mode)
    composite(img, layer, a, strength=runi(0.6, 1) if has_under else None)  # 压在别的纸上时，交界处的投影明显一些
    mask = a.copy()
    # 别的纸露出来的比目标纸还显眼时，“该扫哪一张”有歧义，标签会教坏模型（run4 合成验证集里最差的几张都是这样）：重来。
    # 实际拍照时，要扫的那张一般在最上面、最显眼
    if other is not None and (other * (1 - a)).sum() > 0.7 * mask.sum():
        return make_sample(H, W)
    # 遮挡物：盖住纸的一部分（键盘边、手、压在上面的纸、笔）
    if random.random() < 0.3:
        occ = np.zeros((H, W), np.float32)
        k = random.random()
        if k < 0.35:  # 一侧压着键盘 / 本子
            band = int((H if random.random() < 0.5 else W) * runi(0.05, 0.25))
            kb = bg_keyboard(H, W) if random.random() < 0.5 else bg_plain(H, W)
            side = rint(0, 3)
            if side == 0:
                occ[:band] = 1
            elif side == 1:
                occ[-band:] = 1
            elif side == 2:
                occ[:, :band] = 1
            else:
                occ[:, -band:] = 1
            if random.random() < 0.5:  # 边缘做成弧形
                occ = cv2.GaussianBlur(occ, (0, 0), runi(1, 20))
                occ = (occ > 0.5).astype(np.float32)
            img[:] = img * (1 - occ[..., None]) + kb * occ[..., None]
        elif k < 0.6:  # 手（肤色团块）
            cx, cy = rint(0, W), rint(0, H)
            r = int(min(H, W) * runi(0.08, 0.2))
            cv2.ellipse(occ, (cx, cy), (r, int(r * 1.6)), runi(0, 180), 0, 360, 1, -1)
            skin = np.array([rint(180, 230), rint(130, 180), rint(110, 160)], np.float32)
            img[:] = img * (1 - occ[..., None]) + skin * occ[..., None]
        elif k < 0.85:  # 另一张纸压在上面一角
            p2, al2, _ = render_page()
            l2, a2, _ = place_page(p2, al2, H, W, 'normal')
            # 只保留靠边的一部分
            ys, xs = np.mgrid[0:H, 0:W]
            cut = (xs * runi(-1, 1) + ys * runi(-1, 1) + runi(-0.5, 0.5) * (H + W)) > 0
            a2 = a2 * cut
            composite(img, l2, a2)
            occ = a2
        else:  # 笔、线
            clutter(occ[..., None].repeat(3, 2), 0)
            x0, y0 = rint(0, W), rint(0, H)
            ang = runi(0, math.pi)
            L = min(H, W) * runi(0.3, 0.7)
            cv2.line(occ, (x0, y0), (int(x0 + L * math.cos(ang)), int(y0 + L * math.sin(ang))), 1, rint(5, 14))
            col = np.random.randint(0, 255, 3).astype(np.float32)
            img[:] = img * (1 - occ[..., None]) + col * occ[..., None]
        newmask = mask * (1 - np.clip(occ, 0, 1))
        if newmask.sum() < 0.6 * mask.sum():  # 遮得太多就重来一张（标签会误导：只剩一小条的纸不该是目标）
            return make_sample(H, W)
        if k >= 0.6 and k < 0.85 and occ.sum() > 0.5 * newmask.sum():  # 压在上面的纸比目标纸还大：有歧义，重来
            return make_sample(H, W)
        mask = newmask
    if mask.sum() < 0.12 * H * W:
        return make_sample(H, W)
    # 光照：整体渐变、局部阴影（手影）、反光
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    g = 1 + runi(-0.35, 0.25) * ((xs / W - 0.5) * math.cos(runi(0, 6.28)) + (ys / H - 0.5) * math.sin(runi(0, 6.28)))
    img *= g[..., None]
    if random.random() < 0.35:
        sh = np.zeros((H, W), np.float32)
        cv2.ellipse(sh, (rint(0, W), rint(0, H)), (int(W * runi(0.1, 0.4)), int(H * runi(0.1, 0.4))), runi(0, 180), 0, 360, 1, -1)
        sh = cv2.GaussianBlur(sh, (0, 0), runi(10, 50))
        img *= (1 - runi(0.2, 0.6) * sh)[..., None]
    if random.random() < 0.2:
        gl = np.zeros((H, W), np.float32)
        cv2.ellipse(gl, (rint(0, W), rint(0, H)), (int(W * runi(0.05, 0.2)), int(H * runi(0.03, 0.1))), runi(0, 180), 0, 360, 1, -1)
        gl = cv2.GaussianBlur(gl, (0, 0), runi(5, 20))
        img += (runi(40, 120) * gl)[..., None]
    img *= np.array([runi(0.9, 1.1), runi(0.95, 1.05), runi(0.85, 1.1)], np.float32)  # 色温
    img = np.clip(img, 0, 255).astype(np.uint8)
    if random.random() < 0.4:
        img = cv2.GaussianBlur(img, (0, 0), runi(0.3, 1.5))
    if random.random() < 0.3:  # 低分辨率
        f = runi(0.4, 0.8)
        img = cv2.resize(cv2.resize(img, None, fx=f, fy=f), (W, H))
    img = np.clip(img.astype(np.float32) + np.random.normal(0, runi(0, 6), img.shape), 0, 255).astype(np.uint8)
    ok, enc = cv2.imencode('.jpg', img[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, rint(40, 95)])
    img = cv2.imdecode(enc, 1)[:, :, ::-1]
    return img, (mask > 0.5).astype(np.uint8), corners, kind


if __name__ == '__main__':
    out = sys.argv[1]
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    os.makedirs(out, exist_ok=True)
    random.seed(int(sys.argv[3]) if len(sys.argv) > 3 else 0)
    np.random.seed(random.randint(0, 1 << 30))
    tiles = []
    for i in range(n):
        img, mask, corners, kind = make_sample()
        vis = img.copy()
        cont, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(vis, cont, -1, (0, 255, 0), 2)
        for (x, y) in corners:
            cv2.circle(vis, (int(x), int(y)), 6, (255, 0, 0), -1)
        tiles.append(cv2.resize(vis, (300, 300)))
    rows = [np.concatenate(tiles[i:i + 4], 1) for i in range(0, len(tiles) - len(tiles) % 4, 4)]
    cv2.imwrite(os.path.join(out, 'preview.jpg'), np.concatenate(rows, 0)[:, :, ::-1])
    print('ok', os.path.join(out, 'preview.jpg'))
