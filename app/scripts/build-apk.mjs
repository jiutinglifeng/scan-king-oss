/**
 * 一条命令出安卓安装包。按 DCloud「Android 离线打包」官方步骤，在 SDK 自带的 HBuilder-Integrate-AS 示例工程上改：
 *   https://nativesupport.dcloud.net.cn/AppDocs/usesdk/android.html
 *
 *   node scripts/build-apk.mjs              正式签名包，产物 ../release-app/scan-<版本>-test.apk
 *   node scripts/build-apk.mjs --local      自测包：允许明文 HTTP（验证页要把结果回传给电脑），产物 …-debug-local.apk
 *   node scripts/build-apk.mjs --trial      试装包：没有 AppKey 和自己的证书时，用 SDK 自带的测试证书签名，
 *                                           只用来确认“能编出来、能装上”。没有 AppKey，App 启动后会被 DCloud 拦住
 *
 * 前提（只需准备一次）：
 *   1. DCloud 安卓离线 SDK 5.26（必须与 uni-app 编译器 5.26 同版本）放进 native-android/：压缩包或解压后的目录都行
 *   2. keystore/ 里有 .keystore 证书、keystore.properties（alias / storePassword / keyPassword）、
 *      dcloud.properties（appid / appkey / package）。按 README.md 准备证书，--trial 时不需要
 *   3. JDK 17（Homebrew openjdk@17）与 Android SDK（~/Library/Android/sdk）
 *
 * 首次运行会把示例工程复制到 native-android/project/（试装包是 project-trial/），之后复用。这些目录都不进仓库。
 */
import { execSync, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const NATIVE = join(root, 'native-android');
const KEYSTORE_DIR = process.env.SCAN_SIGNING_DIR || join(root, 'keystore');
const RELEASE_DIR = join(root, '../release-app');
const ANDROID_HOME = process.env.ANDROID_HOME || join(homedir(), 'Library/Android/sdk');
const JAVA_HOME = process.env.JAVA_HOME || '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home';

const args = new Set(process.argv.slice(2));
if (args.has('--skip-uni')) throw Error('请重新编译，避免混入其他应用的资源');
const LOCAL = args.has('--local');
const TRIAL = args.has('--trial');
const PROJECT = join(NATIVE, TRIAL ? 'project-trial' : 'project');
const manifestFile = join(root, 'src/manifest.json');
const readManifest = () => JSON.parse(readFileSync(manifestFile, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));

function die(msg) {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}
function step(msg) {
  console.log(`\n▶ ${msg}`);
}
function readProps(file) {
  if (!existsSync(file)) die(`缺少 ${file}`);
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([^#=\s]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function walkFind(dir, test, depth = 0) {
  if (depth > 6 || !existsSync(dir)) return null;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (test(p, f, st)) return p;
    if (st.isDirectory() && !f.startsWith('.') && f !== 'build' && f !== 'node_modules') {
      const hit = walkFind(p, test, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

// ── 0. 前提检查 ──
let dcloud;
let keystoreFile = null;
if (TRIAL) {
  dcloud = { appid: '__UNI__SCANTRY', appkey: '', package: 'com.scanking.trial' };
} else {
  dcloud = readProps(join(KEYSTORE_DIR, 'dcloud.properties'));
  const sign = readProps(join(KEYSTORE_DIR, 'keystore.properties'));
  keystoreFile = readdirSync(KEYSTORE_DIR).find((f) => /\.(keystore|jks)$/i.test(f));
  if (!keystoreFile) die('keystore/ 里没有 .keystore / .jks 证书文件（按 README.md 准备）');
  if (!dcloud.appid || !dcloud.appkey || !dcloud.package) die('keystore/dcloud.properties 缺 appid、appkey 或 package');
  if (!sign.alias || !sign.storePassword) die('keystore/keystore.properties 缺 alias 或 storePassword');
}
if (!existsSync(join(JAVA_HOME, 'bin/java'))) die(`找不到 JDK 17：${JAVA_HOME}`);
if (!existsSync(join(ANDROID_HOME, 'platforms'))) die(`找不到 Android SDK：${ANDROID_HOME}`);
const PACKAGE = dcloud.package;

// 仅在编译期间同步本机应用 ID，退出后恢复仓库中的占位值。
if (readManifest().appid !== dcloud.appid) {
  const raw = readFileSync(manifestFile, 'utf8');
  if (!/"appid"\s*:\s*"[^"]*"/.test(raw)) die('src/manifest.json 里没有 appid 字段');
  process.on('exit', () => writeFileSync(manifestFile, raw));
  writeFileSync(manifestFile, raw.replace(/("appid"\s*:\s*")[^"]*(")/, `$1${dcloud.appid}$2`));
  console.log('  编译期间临时使用构建者的应用 ID');
}
const manifest = readManifest();
const VERSION_NAME = manifest.versionName;
const VERSION_CODE = Number(manifest.versionCode);

// ── 1. App 资源 ──
const appDist = join(root, 'dist/build/app');
{
  step('编译 App 资源');
  execSync('npm run build:app', { cwd: root, stdio: 'inherit' });
}
if (!existsSync(join(appDist, 'app-service.js'))) die('没有 dist/build/app，请检查编译输出');

// ── 2. 离线打包工程 ──
if (!existsSync(PROJECT)) {
  step('准备离线打包工程（首次）');
  mkdirSync(NATIVE, { recursive: true });
  let sdkDir = walkFind(NATIVE, (p, f, st) => st.isDirectory() && f === 'HBuilder-Integrate-AS');
  if (!sdkDir) {
    const zip = readdirSync(NATIVE).find((f) => /\.zip$/i.test(f));
    if (!zip) die('native-android/ 里没有离线 SDK：请把 DCloud 安卓离线 SDK 5.26 的压缩包放进来');
    console.log(`  解压 ${zip}`);
    execFileSync('unzip', ['-q', '-o', join(NATIVE, zip), '-d', join(NATIVE, 'sdk')], { stdio: 'inherit' });
    sdkDir = walkFind(NATIVE, (p, f, st) => st.isDirectory() && f === 'HBuilder-Integrate-AS');
    if (!sdkDir) die('压缩包里没找到 HBuilder-Integrate-AS，确认下载的是"Android 离线 SDK"');
  }
  cpSync(sdkDir, PROJECT, { recursive: true });
}

// 找放 App 资源的模块（官方示例是 simpleDemo）：含 src/main/assets/data/dcloud_control.xml 的那个
const controlXml = walkFind(PROJECT, (p, f) => f === 'dcloud_control.xml' && p.includes(join('src', 'main', 'assets', 'data')));
if (!controlXml) die('工程里没找到 src/main/assets/data/dcloud_control.xml');
const MODULE = controlXml.split(join('src', 'main'))[0].replace(/\/$/, '');
const MAIN = join(MODULE, 'src/main');
console.log(`  模块：${basename(MODULE)}`);
if (!existsSync(join(MODULE, 'libs', 'lib.5plus.base-release.aar'))) die(`${join(MODULE, 'libs')} 里没有 lib.5plus.base-release.aar，SDK 示例工程不完整`);

// ── 3. 写入 App 资源与配置 ──
step('写入 App 资源、应用 ID、AppKey、包名、版本、签名、名称');
const appsDir = join(MAIN, 'assets/apps');
rmSync(appsDir, { recursive: true, force: true });
cpSync(appDist, join(appsDir, dcloud.appid, 'www'), { recursive: true });

let xml = readFileSync(controlXml, 'utf8');
xml = xml.replace(/appid="[^"]*"/, `appid="${dcloud.appid}"`).replace(/\s+debug="true"/g, '').replace(/\s+syncDebug="true"/g, '');
writeFileSync(controlXml, xml);

// AndroidManifest：AppKey、权限、是否放开明文 HTTP
const manifestXml = join(MAIN, 'AndroidManifest.xml');
let am = readFileSync(manifestXml, 'utf8');
if (!TRIAL) {
  if (!/android:name="dcloud_appkey"/.test(am)) die('AndroidManifest.xml 里没有 dcloud_appkey 这一项');
  am = am.replace(/(<meta-data[^>]*android:name="dcloud_appkey"[^>]*android:value=")[^"]*(")/, `$1${dcloud.appkey}$2`);
  am = am.replace(/(<meta-data[^>]*android:value=")[^"]*("[^>]*android:name="dcloud_appkey")/, `$1${dcloud.appkey}$2`);
}
// 权限：src/manifest.json 的 app-plus.distribute.android.permissions 只对 DCloud 云打包生效，离线打包要写进这里。已有的跳过
const wantPerms = manifest['app-plus']?.distribute?.android?.permissions ?? [];
for (const line of wantPerms) {
  const name = /android:name="([^"]+)"/.exec(line)?.[1];
  if (!name || am.includes(`android:name="${name}"`)) continue;
  am = am.replace(/(\s*)<application\b/, `$1${line}$1<application`);
}
// AAR 会合并回联网权限。清除示例工程和上次构建的声明，再在合并阶段显式移除。
if (!am.includes('xmlns:tools=')) am = am.replace('<manifest', '<manifest xmlns:tools="http://schemas.android.com/tools"');
for (const key of ['INTERNET', 'ACCESS_NETWORK_STATE']) {
  const perm = 'android.permission.' + key;
  am = am.replace(/<uses-permission\b[^>]*\/>/g, tag => tag.includes('"'+perm+'"') ? '' : tag);
  const directive = LOCAL ? '' : ' tools:node="remove"';
  am = am.replace('<application', '<uses-permission android:name="'+perm+'"'+directive+' />\n    <application');
}
am = am.replace(/\s+android:usesCleartextTraffic="[^"]*"/, '');
if (LOCAL || TRIAL) am = am.replace(/<application\b/, '<application android:usesCleartextTraffic="true"');
// 分享文件（PDF、图片）给别的 App 要用 FileProvider 给出 content:// 地址（utils/native.js 用 <包名>.skfiles）
am = am.replace(/\s*<!-- SK-PROVIDER-BEGIN -->[\s\S]*?<!-- SK-PROVIDER-END -->/, '');
am = am.replace(
  /(\s*)<\/application>/,
  `$1    <!-- SK-PROVIDER-BEGIN -->
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="${PACKAGE}.skfiles"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/sk_file_paths" />
        </provider>
        <!-- SK-PROVIDER-END -->$1</application>`,
);
writeFileSync(manifestXml, am);
mkdirSync(join(MAIN, 'res/xml'), { recursive: true });
writeFileSync(
  join(MAIN, 'res/xml/sk_file_paths.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <files-path name="files" path="." />
    <cache-path name="cache" path="." />
    <external-files-path name="ext_files" path="." />
    <external-path name="external" path="." />
    <root-path name="root" path="." />
</paths>
`,
);

// 图标和启动图（scripts/assets/，用 tools 下的脚本生成；替换示例工程自带的 HBuilder 图）
const ASSETS = join(root, 'scripts/assets');
for (const f of ['icon.png', 'splash.png']) {
  if (existsSync(join(ASSETS, f))) copyFileSync(join(ASSETS, f), join(MAIN, 'res/drawable', f));
}

// build.gradle：包名、版本、签名（证书密码从 keystore/keystore.properties 读，不写进 gradle 文件）
const gradleFile = join(MODULE, 'build.gradle');
if (!existsSync(gradleFile)) die(`${MODULE} 下没有 build.gradle（脚本只处理 Groovy 版）`);
let gradle = readFileSync(gradleFile, 'utf8');
gradle = gradle.replace(/applicationId\s+["'][^"']*["']/, `applicationId "${PACKAGE}"`);
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${VERSION_CODE}`);
gradle = gradle.replace(/versionName\s+["'][^"']*["']/, `versionName "${VERSION_NAME}"`);
gradle = gradle.replace(/minSdkVersion\s+\d+/, `minSdkVersion ${manifest['app-plus']?.distribute?.android?.minSdkVersion ?? 26}`);
if (!TRIAL) {
  // 去掉示例自带的 signingConfigs 块（配对大括号），换成读本机证书的
  const removeBlock = (src, name) => {
    const i = src.search(new RegExp(`\\b${name}\\s*\\{`));
    if (i < 0) return src;
    let depth = 0;
    for (let j = src.indexOf('{', i); j < src.length; j += 1) {
      if (src[j] === '{') depth += 1;
      else if (src[j] === '}') {
        depth -= 1;
        if (depth === 0) return src.slice(0, i) + src.slice(j + 1);
      }
    }
    return src;
  };
  gradle = removeBlock(gradle, 'signingConfigs');
  gradle = gradle.replace(/^\s*\/\/ SK-SIGNING-BEGIN[\s\S]*?\/\/ SK-SIGNING-END\s*$/m, '');
  const ksPath = join(KEYSTORE_DIR, keystoreFile).replace(/\\/g, '/');
  const propsPath = join(KEYSTORE_DIR, 'keystore.properties').replace(/\\/g, '/');
  const signingBlock = `
    // SK-SIGNING-BEGIN（scripts/build-apk.mjs 写入：证书与密码只在本机 keystore/，不进仓库）
    signingConfigs {
        sk {
            def p = new Properties()
            file("${propsPath}").withInputStream { p.load(it) }
            storeFile file("${ksPath}")
            // 一律带括号：Groovy 会把 "keyPassword (x).trim()" 解析成 keyPassword(x) 的返回值再 .trim()，报空指针
            storePassword(p['storePassword'].trim())
            keyAlias(p['alias'].trim())
            keyPassword((p['keyPassword'] ?: p['storePassword']).trim())
            v1SigningEnabled true
            v2SigningEnabled true
        }
    }
    // SK-SIGNING-END
`;
  gradle = gradle.replace(/android\s*\{/, (m) => `${m}${signingBlock}`);
  // AppKey 与证书绑定，调试包也要用同一张证书
  gradle = gradle.replace(/signingConfig\s+signingConfigs\.\w+/g, 'signingConfig signingConfigs.sk');
  if (!/signingConfig signingConfigs\.sk/.test(gradle)) die('build.gradle 的 buildTypes 里没有 signingConfig，示例工程结构变了，需要手工核对');
}
writeFileSync(gradleFile, gradle);

// 应用名
const stringsXml = join(MAIN, 'res/values/strings.xml');
if (existsSync(stringsXml)) {
  writeFileSync(stringsXml, readFileSync(stringsXml, 'utf8').replace(/(<string name="app_name">)[^<]*(<\/string>)/, `$1${manifest.name}$2`));
}

writeFileSync(join(PROJECT, 'local.properties'), `sdk.dir=${ANDROID_HOME}\n`);

// ── 4. 编译 ──
step('Gradle 编译（首次会下载 Gradle 与依赖，要几分钟）');
const gradlew = join(PROJECT, 'gradlew');
if (!existsSync(gradlew)) die('示例工程里没有 gradlew');
execFileSync('chmod', ['+x', gradlew]);
execFileSync(gradlew, [`:${basename(MODULE)}:assembleRelease`, '--no-daemon', '--console=plain'], {
  cwd: PROJECT,
  stdio: 'inherit',
  env: { ...process.env, JAVA_HOME, ANDROID_HOME, ANDROID_SDK_ROOT: ANDROID_HOME },
});

// ── 5. 产物 ──
const apk = walkFind(join(MODULE, 'build/outputs/apk/release'), (p, f) => f.endsWith('.apk'));
if (!apk) die('没找到编译出的 APK');
mkdirSync(RELEASE_DIR, { recursive: true });
const outName = `scan-${VERSION_NAME}-${TRIAL ? 'trial' : LOCAL ? 'debug-local' : 'test'}.apk`;
copyFileSync(apk, join(RELEASE_DIR, outName));
console.log(`\n✓ ${join('release-app', outName)}`);

const buildTools = readdirSync(join(ANDROID_HOME, 'build-tools')).sort().pop();
if (buildTools) {
  try {
    const badging = execFileSync(join(ANDROID_HOME, 'build-tools', buildTools, 'aapt'), ['dump', 'badging', join(RELEASE_DIR, outName)], { encoding: 'utf8' });
    console.log(badging.split('\n').filter((l) => /^(package|application-label|sdkVersion|targetSdkVersion):/.test(l)).join('\n'));
  } catch {
    /* 只是展示 */
  }
}
console.log(`\nmanifest ${VERSION_NAME} (${VERSION_CODE})`);
