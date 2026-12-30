"""把找纸模型存档导出成 ONNX（fp32 和 fp16）。
输入 'img'：1×3×384×384，RGB，已按 ImageNet 均值方差归一化（同 train.to_input）；输出 'mask'：1×1×384×384 的 logits。
用法：python -I tools/ml/docseg/export_onnx.py 存档.pt 输出前缀
   → 输出前缀.onnx、输出前缀_fp16.onnx，并用 onnxruntime 核对和 PyTorch 的差异。
"""
import os
import sys

import numpy as np
import onnx
import onnxruntime as ort
import torch

sys.path.insert(0, os.path.dirname(__file__))
import train  # noqa: E402


class Wrap(torch.nn.Module):
    def __init__(self, m):
        super().__init__()
        self.m = m

    def forward(self, x):
        return self.m(x)['out']


ck, prefix = sys.argv[1], sys.argv[2]
m = train.build_model(False)
m.load_state_dict(torch.load(ck, map_location='cpu', weights_only=True)['model'])
m.eval()
w = Wrap(m).eval()
x = torch.randn(1, 3, train.S, train.S)
torch.onnx.export(w, x, prefix + '.onnx', input_names=['img'], output_names=['mask'], opset_version=17, dynamo=False)
from onnxconverter_common import float16  # noqa: E402

m16 = float16.convert_float_to_float16(onnx.load(prefix + '.onnx'), keep_io_types=True)
onnx.save(m16, prefix + '_fp16.onnx')
with torch.no_grad():
    ref = w(x).numpy()
for f in (prefix + '.onnx', prefix + '_fp16.onnx'):
    out = ort.InferenceSession(f).run(None, {'img': x.numpy()})[0]
    print(os.path.basename(f), f'{os.path.getsize(f) / 1e6:.1f} MB', '最大差异', float(np.abs(out - ref).max()))
