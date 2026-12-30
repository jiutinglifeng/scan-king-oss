"""把文字修复存档导出成 ONNX（输入尺寸可变）。
输入 'x'：1×1×h×w 亮度 0~1；输出 'y'：1×1×2h×2w。
用法：python -I tools/ml/textsr/export_onnx.py 存档.pt 输出.onnx
"""
import os
import sys

import numpy as np
import onnxruntime as ort
import torch

sys.path.insert(0, os.path.dirname(__file__))
from model import TextSR  # noqa: E402

ck = torch.load(sys.argv[1], map_location='cpu', weights_only=True)
m = TextSR(ck['c'], ck['n'])
m.load_state_dict(ck['model'])
m.eval()
x = torch.rand(1, 1, 200, 150)
torch.onnx.export(m, x, sys.argv[2], input_names=['x'], output_names=['y'],
                  dynamic_axes={'x': {2: 'h', 3: 'w'}, 'y': {2: 'h2', 3: 'w2'}}, opset_version=17, dynamo=False)
with torch.no_grad():
    ref = m(x).numpy()
out = ort.InferenceSession(sys.argv[2]).run(None, {'x': x.numpy()})[0]
print(os.path.basename(sys.argv[2]), f'{os.path.getsize(sys.argv[2]) / 1e3:.0f} KB', '最大差异', float(np.abs(out - ref).max()),
      '训练步数', ck.get('iter'), '合成验证 PSNR', ck.get('psnr'))
