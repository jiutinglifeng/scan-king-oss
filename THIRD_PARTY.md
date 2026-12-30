# 第三方组件

下表为直接依赖中的主要组件。版本与完整依赖树以 `app/package-lock.json` 为准。分发编译产物前应检查各组件随附的许可、版权和 NOTICE 要求。

| 组件 | 用途 | npm 包声明的许可 |
| --- | --- | --- |
| [uni-app](https://github.com/dcloudio/uni-app) | 页面和应用编译 | `@dcloudio/uni-app` 为 Apache-2.0 |
| [Vue](https://github.com/vuejs/core)、[Vue I18n](https://github.com/intlify/vue-i18n) | 界面 | MIT |
| [Vite](https://github.com/vitejs/vite) | 构建 | MIT |
| [OpenCV.js](https://github.com/TechStark/opencv-js) | 本地图像处理 | Apache-2.0 |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) | 可选离线推理 | MIT |

OpenCV.js 从锁定的 npm 包还原，推理引擎的加载器和 WASM 在准备相应模型时复制。依赖许可请查阅各安装包随附文件及上游项目。

[DCloud Android 离线 SDK](https://nativesupport.dcloud.net.cn/AppDocs/usesdk/android.html) 由构建者自行获取并适用其授权条款。随库模型的来源和改动见[模型说明](tools/ml/README.md)，随包声明见[许可目录](app/src/static/licenses/)。外部训练数据、字体和材质不随库分发。收款码用于自愿捐助，不适用代码的 MIT 授权。
