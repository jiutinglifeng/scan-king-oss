"""文字修复模型：亮度单通道两倍超分辨率。

结构（在低分辨率上计算，最后像素重排放大两倍）：
  输入 1 通道 → 3×3 卷积到 C 通道 → N 个残差块（3×3 卷积 + PReLU）→ 3×3 卷积到 4 通道 → 像素重排 ×2
  再加上输入的双线性放大（全局残差：模型只学“比普通放大多出来的细节”）。
计算量约 每个输入像素 9·C·(2 + 2N) + 36·C 次乘加。手机上要快，C 和 N 都要小。
"""
import torch
import torch.nn as nn
import torch.nn.functional as F


class ResBlock(nn.Module):
    def __init__(self, c):
        super().__init__()
        self.c1 = nn.Conv2d(c, c, 3, padding=1)
        self.a = nn.PReLU(c)
        self.c2 = nn.Conv2d(c, c, 3, padding=1)

    def forward(self, x):
        return x + self.c2(self.a(self.c1(x)))


class TextSR(nn.Module):
    def __init__(self, c=16, n=2):
        super().__init__()
        self.head = nn.Sequential(nn.Conv2d(1, c, 3, padding=1), nn.PReLU(c))
        self.body = nn.Sequential(*[ResBlock(c) for _ in range(n)])
        self.tail = nn.Conv2d(c, 4, 3, padding=1)

    def forward(self, x):
        y = self.tail(self.body(self.head(x)))
        y = F.pixel_shuffle(y, 2)
        return y + F.interpolate(x, scale_factor=2, mode='bilinear', align_corners=False)
