# 随手扫描

一款用 uni-app 和 OpenCV.js 编写的离线文档扫描应用。可以拍摄或导入照片，调整纸张四角、校正透视、拉直表格、增强文字、拼排证件，并导出图片或多页 PDF。扫描件保存在设备上。

## 快速运行

在 macOS 上用 Node.js 24 和 npm 11 验证过。首次安装依赖需要访问 npm 或使用已有缓存。运行时无需联网下载模型。

```sh
cd app
npm ci
npm test
npm run dev:h5 -- --host 127.0.0.1
```

打开 http://127.0.0.1:5191/ 。网页预览和安卓应用使用同一套图像处理代码。系统相册、相机和原生分享需要在手机上验证。测试只使用程序生成的图形。只编译 uni-app 资源可运行 `npm run build:app`。

## 构建 Android 应用

以下命令均在 `app/` 下执行。准备 JDK 17、Android SDK 和 [DCloud Android 离线 SDK](https://nativesupport.dcloud.net.cn/AppDocs/usesdk/android.html)。离线 SDK 版本须与 uni-app 编译器匹配，本版为 5.26。把原始 SDK 压缩包放入 `native-android/`，目录下只保留一个 SDK 版本。按本机安装位置设置 `JAVA_HOME` 和 `ANDROID_HOME`。首次 Gradle 编译可能需要联网下载依赖。

```sh
npm run build:apk -- --trial
```

试装包使用 SDK 示例签名，包名为 `com.scanking.trial`，只用于验证打包流程。没有匹配的 DCloud AppKey 时启动会受限。请勿分发试装包。

### 使用自己的应用身份签名

1. 在本机准备一份独立的 Android 签名证书，安全备份私钥和密码。可用下方命令交互式生成，已有证书请跳过生成步骤。
2. 在 DCloud 开发者中心用自己的应用 ID、包名和证书信息申请对应 AppKey。
3. 在 `keystore/` 放置唯一的 `.jks` 或 `.keystore` 文件，并创建下表中的两个本地文件。每项单独一行，按 `字段名=值` 填写。不要将密钥、密码、原生构建目录或编译日志提交到仓库。
4. 运行 `npm run build:apk`。产物在仓库根目录的 `release-app/`。安装前核对包名、签名和权限。

```sh
umask 077
mkdir -p keystore
"$JAVA_HOME/bin/keytool" -genkeypair -keystore keystore/app.jks -alias scan -keyalg RSA -keysize 3072 -validity 10000
```

| 本地文件 | 所需字段 |
| --- | --- |
| `keystore/keystore.properties` | `alias`、`storePassword`、`keyPassword`，别名与证书一致 |
| `keystore/dcloud.properties` | `appid`、`package`、`appkey` |

构建时会暂时替换 `src/manifest.json` 中的占位 ID。异常中断后提交前检查该文件。安卓构建脚本以 macOS 为验证环境，依赖 Bash 环境中的 `unzip`、`chmod` 等工具。

## 可选的离线模型

默认构建不含模型权重。普通文档使用传统找边、透视拉正和基于直线的校正。标题可手动输入。模型辅助找边、UVDoc 展平、低清文字修复和首页标题识别需另备兼容模型，结果会与启用模型的版本不同。

将有权使用的文件放到 `app/models/`，重新启动预览或构建。准备脚本只复制完整的模型组。输入输出格式、尺寸和预处理须与表中对应模块一致。标题识别和文字修复还需在设置中打开。

| 用途 | 文件 | `app/src/cv/` 下的接口 |
| --- | --- | --- |
| 找纸 | `docseg_fp16.onnx` | `docseg.js`、`docseg_ort.js` |
| 曲面展平 | `uvdoc.onnx` | `uvdoc.js`、`uvdoc_ort.js` |
| 文字修复 | `textsr.onnx` | `textsr.js`、`textsr_ort.js` |
| 首页标题 | `title.onnx`、`title.json` | `title.js` |

## 源码导航

- `app/src/pages/` 和 `app/src/components/` 实现文档管理、取景、相册、裁剪、预览和导出。
- `app/src/cv/engine.js` 在视图层调度图像处理。卡片定位见 `cardEdges.js` 和 `cardCandidates.js`，表格校正见 `geometry.js`。
- `app/src/utils/` 管理本地文件、文档索引和 PDF 生成。
- `app/scripts/` 准备运行资源并构建 APK。`tools/` 包含合成回归测试。

## 许可

本项目自有代码使用 [MIT 许可证](LICENSE)。第三方依赖、外部 SDK 和自行提供的模型各有授权条件，见[第三方说明](THIRD_PARTY.md)。请勿在问题报告中上传身份证、个人文档、签名文件或含凭据的日志。
