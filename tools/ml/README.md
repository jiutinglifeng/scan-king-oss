# 离线模型

[模型目录](../../app/models/) 含四个 ONNX 模型和标题字典。使用现成模型构建应用无需 Python，也不用重新训练。应用不会在扫描时下载权重。

| 资源 | 来源与处理 |
|---|---|
| `docseg_fp16.onnx` | 找纸分割，384×384 输入。基于 TorchVision 的 LRASPP，使用 MobileNetV3-Large ImageNet 预训练骨干，在合成样张上微调，转为半精度。参见 [TorchVision](https://github.com/pytorch/vision) 和[软件许可](../../app/src/static/licenses/TorchVision.txt)。预训练权重另受上游数据和模型条款约束。 |
| `textsr.onnx` | 自训的两倍亮度超分辨率模型，16 通道、两个残差块。自有模型采用项目 MIT 许可。 |
| `uvdoc.onnx` | 来自 [UVDoc](https://github.com/tanguymagne/UVDoc/tree/main/model) 的 `best_model.pkl`，导出二维网格并转换为 FP16 ONNX。原始文件 Git 对象为 `418108b3fcc9b49df64cb3bae0f5506b3e406934`。[上游 MIT 许可](../../app/src/static/licenses/UVDoc.txt)。 |
| `title.onnx`、`title.json` | [RapidOCR 1.4.4](https://pypi.org/project/rapidocr-onnxruntime/1.4.4/) 的 `ch_PP-OCRv4_rec_infer.onnx`，模型原样保留，字典从元数据提取并补充空白符。上游为 [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)，参见 [RapidOCR 模型声明](https://github.com/RapidAI/RapidOCR#%EF%B8%8F-license) 和 [Apache-2.0](../../app/src/static/licenses/Apache-2.0.txt)。 |

[版权通知](../../app/src/static/licenses/NOTICE.txt)随 APK 打包。项目 MIT 许可适用于自有代码与自有贡献，第三方模型保留其上游条款。

## 合成数据与训练

以下命令在仓库根目录执行。建议使用独立的 GPU 环境。准备 Python 3.12、匹配的 PyTorch 与 torchvision、NumPy、Pillow、opencv-python、onnx、onnxruntime、onnxconverter-common。首次运行找纸训练可能下载预训练骨干。可用 `CJK_FONT` 指定有权使用的中文字体文件。可选背景材质放入 `vendor-ml/textures/`，使用有权使用的 JPG 文件。

```sh
python -I tools/ml/docseg/train.py --out vendor-ml/docseg/run1 --iters 20000
python -I tools/ml/textsr/train.py --out vendor-ml/textsr/run1 --c 16 --n 2 --iters 40000
```

公开的训练与验证流程使用合成数据。示例命令用于新训练，合成器、初始权重和训练阶段不同，无法保证重现随包权重。建议用独立的实拍图片验证，注意避免提交个人资料。

## 转换模型

导出时仅使用可信存档。请将下方文件名换成实际的训练产物。若要重新导出 UVDoc，将上游仓库和原始模型放在 `vendor-ml/UVDoc/` 下。

```sh
python -I tools/ml/docseg/export_onnx.py vendor-ml/docseg/run1/best.pt vendor-ml/docseg
python -I tools/ml/textsr/export_onnx.py vendor-ml/textsr/run1/best.pt vendor-ml/textsr.onnx
python -I tools/ml/export_uvdoc.py
```

先在独立目录验证输入、输出和推理结果，确认格式兼容后再替换 `app/models/` 中的相应文件并重新构建。
