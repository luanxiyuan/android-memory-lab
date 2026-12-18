import { mkdtemp, mkdir, cp, readFile, writeFile, rm, rename, access, readdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// 生成 Windows x64 安装包（NSIS .exe）。可在 Windows 或 macOS 上运行；首次运行需联网下载 Electron 与打包工具。
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { version, devDependencies } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('package.json version 必须为三段数字。');
const filename = `Android-Memory-Lab-${version}-x64-setup.exe`;
const dist = path.join(root, 'dist');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (command, args, options = {}) => new Promise((resolve, reject) => {
  // Windows 下 .cmd 必须经由 shell 启动；参数均为本脚本内的固定值。
  const child = spawn(command, args, { stdio: 'inherit', shell: process.platform === 'win32', ...options });
  child.once('error', reject);
  child.once('close', code => code === 0 ? resolve() : reject(new Error(`${command} ${args.join(' ')} 退出码 ${code}`)));
});

try { await access(path.join(root, 'node_modules/electron-builder/package.json')); await access(path.join(root, 'node_modules/electron/package.json')); }
catch { console.log('正在安装构建依赖（electron、electron-builder）…'); await run(npm, ['install', '--no-audit', '--no-fund'], { cwd: root }); }
const electronVersion = JSON.parse(await readFile(path.join(root, 'node_modules/electron/package.json'), 'utf8')).version;

const work = await mkdtemp(path.join(os.tmpdir(), 'memory-lab-exe-'));
try {
  const app = path.join(work, 'app');
  const out = path.join(work, 'out');
  await mkdir(path.join(app, 'app-src'), { recursive: true });
  for (const name of ['main.cjs', 'preload.cjs']) await cp(path.join(root, 'native/windows', name), path.join(app, name));
  for (const name of ['src', 'public', 'package.json']) await cp(path.join(root, name), path.join(app, 'app-src', name), { recursive: true });
  await writeFile(path.join(app, 'package.json'), JSON.stringify({
    name: 'android-memory-lab', productName: 'Android Memory Lab', version, main: 'main.cjs',
    description: '本地 Android 内存采集、引导验证与报告客户端', author: 'Android Memory Lab',
  }, null, 2));
  const config = {
    appId: 'local.tools.android-memory-lab', productName: 'Android Memory Lab', electronVersion,
    directories: { app, output: out }, asar: true, compression: 'normal',
    // 只保留中英文 Chromium 语言包，减小体积。
    electronLanguages: ['zh-CN', 'en-US'],
    // 服务端源码以普通文件放入 resources/app-src，避免 ESM 从 asar 内加载。
    extraResources: [{ from: path.join(app, 'app-src'), to: 'app-src' }],
    files: ['main.cjs', 'preload.cjs', 'package.json'],
    win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: path.join(root, 'native/windows/AppIcon.ico'),
      // 非 Windows 主机缺少 wine，无法改写 exe 资源；此时安装包图标仍有效，仅程序本体沿用默认图标。
      signAndEditExecutable: process.platform === 'win32' },
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, createDesktopShortcut: true, artifactName: filename,
      shortcutName: 'Android Memory Lab', uninstallDisplayName: 'Android Memory Lab', deleteAppDataOnUninstall: false,
      // 安装向导按系统语言显示中文或英文。
      multiLanguageInstaller: true, installerLanguages: ['zh_CN', 'en_US'] },
    publish: null,
  };
  const configFile = path.join(work, 'builder.json');
  await writeFile(configFile, JSON.stringify(config));
  console.log(`正在构建 Windows 安装包（Electron ${electronVersion}）…`);
  await run(process.execPath, [path.join(root, 'node_modules/electron-builder/cli.js'), '--win', 'nsis', '--x64', '--config', configFile, '--publish', 'never'], { cwd: root, shell: false, env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
  const built = path.join(out, filename);
  await access(built);
  // 发布前检查包内容：入口与服务端源码缺失会导致安装后无法启动。
  const unpacked = path.join(out, 'win-unpacked');
  for (const file of ['Android Memory Lab.exe', 'resources/app.asar', 'resources/app-src/src/server.mjs', 'resources/app-src/public/index.html', 'resources/app-src/package.json']) {
    await access(path.join(unpacked, file)).catch(() => { throw new Error(`安装包内容不完整，缺少：${file}`); });
  }
  const asar = createRequire(import.meta.url)('@electron/asar');
  const entries = asar.listPackage(path.join(unpacked, 'resources/app.asar')).map(entry => entry.replaceAll('\\', '/'));
  for (const file of ['/main.cjs', '/preload.cjs', '/package.json']) if (!entries.includes(file)) throw new Error(`app.asar 缺少：${file}`);
  console.log('安装包内容检查通过。');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(built)) hash.update(chunk);
  await mkdir(dist, { recursive: true });
  const pending = path.join(dist, `${filename}.tmp`);
  await cp(built, pending);
  await rename(pending, path.join(dist, filename));
  await writeFile(path.join(dist, `${filename}.sha256`), `${hash.digest('hex')}  ${filename}\n`);
  console.log(`已生成：${path.join(dist, filename)}`);
} finally {
  await rm(work, { recursive: true, force: true });
}
