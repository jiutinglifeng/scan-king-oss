<p align="center"><img src="app/scripts/assets/icon.png" width="92" alt="随手扫描图标"></p>

# 随手扫描

**[下载 Android 安装包](https://github.com/jiutinglifeng/scan-king-oss/releases/latest)** · [构建指南](#构建-android-应用) · [模型与训练](tools/ml/README.md) · [反馈问题](https://github.com/jiutinglifeng/scan-king-oss/issues)

一款用 uni-app 和 OpenCV.js 编写的离线文档扫描应用。可以拍摄或导入照片，调整纸张四角、校正透视、拉直表格、增强文字、拼排证件，并导出图片或多页 PDF。扫描件保存在设备上。

## 用手机扫描

- 拍摄或从相册多选，自动找边，也能手动拖动四角。用双指放大核对文字和纸边。
- 扫描表格、书页和卡片时，可使用透视拉正、曲面展平或证件拼版。证件可按实际尺寸排在 A4 上。
- 新建普通文档可从首页识别标题，识别不稳时用日期。证件按类型命名。扫描、处理和导出均可离线完成。
- 可合并多份文档、调整页面顺序、添加遮挡并导出 PDF。分享前请检查每一页。

支持 Android 8.0 及以上。打开下载页后，在附件中选择以 `.apk` 结尾的文件即可安装。安装包已包含离线模型。需要校验文件时，可下载同页的 `SHA256SUMS.txt` 核对 SHA-256。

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

也可以通过环境变量 `SCAN_SIGNING_DIR` 指定仓库外的签名目录绝对路径。DCloud AppKey 会随正式 APK 分发，可从安装包提取。请使用与本应用匹配的 AppKey，并将签名私钥和密码仅保存在安全的本地环境。构建时会暂时替换 `src/manifest.json` 中的占位 ID。异常中断后提交前检查该文件。安卓构建脚本以 macOS 为验证环境，依赖 Bash 环境中的 `unzip`、`chmod` 等工具。

## 随包提供的离线模型

四个 ONNX 模型及标题字典已放在 `app/models/`，共约 33.24 MB。构建时自动复制模型与推理引擎。标题识别和低清文字修复可在设置中关闭。训练方法、模型来源和各自许可见[模型说明](tools/ml/README.md)。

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

## 支持开发者

如果随手扫描帮你处理了文件、节省了时间，欢迎请开发者喝杯咖啡。捐助完全自愿，所有功能免费开放。

| 微信支付 | 支付宝 |
| :---: | :---: |
| <img src="app/src/static/support/wechat.png" alt="微信收款码" width="210"> | <img src="app/src/static/support/alipay.png" alt="支付宝收款码" width="210"> |

应用内也可打开「设置 → 支持开发者」保存收款码。付款由外部支付应用完成。请在[官方仓库](https://github.com/jiutinglifeng/scan-king-oss)核对收款码，付款前确认收款人。

## 许可

本项目自有代码使用 [MIT 许可证](LICENSE)。第三方依赖、外部 SDK 和模型权重各有授权条件，见[第三方说明](THIRD_PARTY.md)。请勿在问题报告中上传身份证、个人文档、签名文件或含凭据的日志。
