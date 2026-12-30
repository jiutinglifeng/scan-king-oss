"""把 UVDoc（MIT 许可，https://github.com/tanguymagne/UVDoc）导出成 ONNX。只在本机运行。
用法：python -I tools/ml/export_uvdoc.py
输入：vendor-ml/UVDoc/model/best_model.pkl；输出：vendor-ml/uvdoc.onnx
"""
import os
import sys

root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
repo = os.path.join(root, "vendor-ml", "UVDoc")
sys.path.insert(0, repo)  # 只为导入它的 model.py（网络结构定义）

import torch  # noqa: E402
from model import UVDocnet  # noqa: E402

ckpt = torch.load(os.path.join(repo, "model", "best_model.pkl"), map_location="cpu", weights_only=True)
print("checkpoint keys:", list(ckpt.keys()))
net = UVDocnet(num_filter=32, kernel_size=5)
net.load_state_dict(ckpt["model_state"])
net.eval()


class Wrap(torch.nn.Module):
    def __init__(self, m):
        super().__init__()
        self.m = m

    def forward(self, x):
        return self.m(x)[0]  # 只要 2D 网格


x = torch.rand(1, 3, 712, 488)
with torch.no_grad():
    y = Wrap(net)(x)
print("output", tuple(y.shape))
out = os.path.join(root, "vendor-ml", "uvdoc.onnx")
torch.onnx.export(Wrap(net), x, out, input_names=["image"], output_names=["grid"], opset_version=11, dynamo=False)
print("saved", out, os.path.getsize(out) // 1024, "KB")

# 半精度版本（体积减半，误差可忽略，App 里用这个）
import onnx  # noqa: E402
from onnxconverter_common import float16  # noqa: E402

m16 = float16.convert_float_to_float16(onnx.load(out), keep_io_types=True)
out16 = os.path.join(root, "vendor-ml", "uvdoc_fp16.onnx")
onnx.save(m16, out16)
print("saved", out16, os.path.getsize(out16) // 1024, "KB")
