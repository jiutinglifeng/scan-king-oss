// 和安卓系统打交道（逻辑层用）：系统分享、存到“下载”目录、存相册、用别的 App 打开。
// 分享文件要经 FileProvider 给出 content:// 地址；出包脚本会在 AndroidManifest 里注册 <包名>.skfiles。
// 浏览器预览（H5）里没有这些能力，退化成浏览器下载。
import { absPath, readBase64, isApp } from './fs.js';

const APP_DIR = '随手扫描';

function h5Download(rel, name, mime) {
  return readBase64(rel).then((b64) => {
    const a = document.createElement('a');
    a.href = `data:${mime};base64,${b64}`;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
}

function contentUri(abs) {
  const main = plus.android.runtimeMainActivity();
  const File = plus.android.importClass('java.io.File');
  const FileProvider = plus.android.importClass('androidx.core.content.FileProvider');
  return FileProvider.getUriForFile(main, main.getPackageName() + '.skfiles', new File(abs));
}

/** 系统分享。rels：相对路径数组；mime：如 'application/pdf'、'image/jpeg' */
export function shareFiles(rels, mime, title = '分享到') {
  if (!isApp()) return Promise.all(rels.map((r, i) => h5Download(r, r.split('/').pop() || `file${i}`, mime)));
  return new Promise((resolve, reject) => {
    try {
      const Intent = plus.android.importClass('android.content.Intent');
      const main = plus.android.runtimeMainActivity();
      let intent;
      if (rels.length === 1) {
        intent = new Intent(Intent.ACTION_SEND);
        intent.putExtra(Intent.EXTRA_STREAM, contentUri(absPath(rels[0])));
      } else {
        intent = new Intent(Intent.ACTION_SEND_MULTIPLE);
        const ArrayList = plus.android.importClass('java.util.ArrayList');
        const list = new ArrayList();
        rels.forEach((r) => list.add(contentUri(absPath(r))));
        intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, list);
      }
      intent.setType(mime);
      intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      main.startActivity(Intent.createChooser(intent, title));
      resolve();
    } catch (e) {
      reject(e);
    }
  });
}

/** 存到手机的“下载/随手扫描”目录，返回给用户看的位置描述 */
export function saveToDownloads(rel, name, mime) {
  if (!isApp()) return h5Download(rel, name, mime).then(() => '浏览器下载');
  return new Promise((resolve, reject) => {
    try {
      const abs = absPath(rel);
      const Build = plus.android.importClass('android.os.Build');
      if (Build.VERSION.SDK_INT >= 29) {
        const main = plus.android.runtimeMainActivity();
        const ContentValues = plus.android.importClass('android.content.ContentValues');
        const Downloads = plus.android.importClass('android.provider.MediaStore$Downloads');
        const values = new ContentValues();
        values.put('_display_name', name);
        values.put('mime_type', mime);
        values.put('relative_path', 'Download/' + APP_DIR);
        const resolver = main.getContentResolver();
        plus.android.importClass(resolver);
        const uri = resolver.insert(Downloads.EXTERNAL_CONTENT_URI, values);
        if (!uri) throw new Error('系统没有给出保存位置');
        const out = resolver.openOutputStream(uri);
        plus.android.importClass(out);
        const FileInputStream = plus.android.importClass('java.io.FileInputStream');
        const inp = new FileInputStream(abs);
        const FileUtils = plus.android.importClass('android.os.FileUtils');
        FileUtils.copy(inp, out);
        plus.android.invoke(inp, 'close');
        plus.android.invoke(out, 'close');
        resolve('下载/' + APP_DIR + '/' + name);
      } else {
        // 安卓 9 及以下：直接拷到公共下载目录（清单里声明了 maxSdkVersion=29 的写存储权限）
        const Environment = plus.android.importClass('android.os.Environment');
        const dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        plus.android.importClass(dir);
        const target = dir.getAbsolutePath() + '/' + APP_DIR;
        plus.io.resolveLocalFileSystemURL('file://' + abs, (src) => {
          plus.io.resolveLocalFileSystemURL('file://' + dir.getAbsolutePath(), (root) => {
            root.getDirectory(APP_DIR, { create: true }, (d) => {
              src.copyTo(d, name, () => resolve(target + '/' + name), reject);
            }, reject);
          }, reject);
        }, reject);
      }
    } catch (e) {
      reject(e);
    }
  });
}

/** 存进系统相册 */
export function saveToAlbum(rel) {
  if (!isApp()) return h5Download(rel, rel.split('/').pop(), 'image/jpeg');
  return new Promise((resolve, reject) => {
    uni.saveImageToPhotosAlbum({ filePath: absPath(rel), success: resolve, fail: (e) => reject(new Error(e.errMsg || '存相册失败')) });
  });
}

/** 用别的 App 打开（如 PDF 阅读器） */
export function openWithSystem(rel) {
  if (!isApp()) return h5Download(rel, rel.split('/').pop(), 'application/pdf');
  return new Promise((resolve, reject) => {
    plus.runtime.openFile(absPath(rel), {}, (e) => reject(new Error((e && e.message) || '没有能打开的应用')));
    setTimeout(resolve, 300);
  });
}

/** 申请相机权限（安卓），返回是否授予 */
export function requestCamera() {
  if (!isApp() || plus.os.name !== 'Android') return Promise.resolve(true);
  return new Promise((resolve) => {
    plus.android.requestPermissions(['android.permission.CAMERA'], (r) => resolve(!!(r.granted && r.granted.length)), () => resolve(false));
  });
}
