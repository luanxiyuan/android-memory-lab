import { mkdir, writeFile, cp, access, mkdtemp, rm, readFile, chmod } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
const exec = promisify(execFile);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (process.platform !== 'darwin') throw new Error('原生桌面版需要在 macOS 构建；其他平台请使用浏览器版。');
const outputArg = process.argv.find(arg => arg.startsWith('--output='));
const app = path.join(outputArg ? path.resolve(outputArg.slice('--output='.length)) : path.join(root, 'dist'), 'Android Memory Lab.app');
const bundleNode = process.argv.includes('--bundle-node');
const universal = process.argv.includes('--universal');
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('package.json version 必须为三段数字。');
// 分发版要求 macOS 14+，使两个架构使用相同的最低系统版本。
const minimumOS = universal ? '14.0' : null;
await mkdir(path.join(app, 'Contents', 'MacOS'), {recursive:true});
await mkdir(path.join(app, 'Contents', 'Resources', 'app'), {recursive:true});
const executable = path.join(app, 'Contents/MacOS/AndroidMemoryLab');
const compileArgs = ['-O', '-framework', 'Cocoa', '-framework', 'WebKit', path.join(root, 'native/macos/main.swift')];
if (universal) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'memory-lab-swift-'));
  try {
    const slices = [];
    for (const arch of ['arm64', 'x86_64']) {
      const slice = path.join(temp, arch);
      await exec('xcrun', ['swiftc', ...compileArgs, '-target', `${arch}-apple-macosx${minimumOS}`, '-o', slice]);
      slices.push(slice);
    }
    await exec('/usr/bin/lipo', ['-create', ...slices, '-output', executable]);
  } finally { await rm(temp, { recursive: true, force: true }); }
} else {
  await exec('xcrun', ['swiftc', ...compileArgs, '-o', executable]);
}
for (const name of ['src','public','package.json']) await cp(path.join(root,name),path.join(app,'Contents/Resources/app',name),{recursive:true});
await cp(path.join(root, 'native/macos/AppIcon.icns'), path.join(app, 'Contents/Resources/AppIcon.icns'));
if (bundleNode) {
  if (universal) {
    const { stdout } = await exec('/usr/bin/lipo', ['-archs', process.execPath]);
    if (!['arm64', 'x86_64'].every(arch => stdout.trim().split(/\s+/).includes(arch))) {
      throw new Error('通用分发版需要包含 arm64 和 x86_64 的 Node.js 可执行文件。请使用官方 macOS 通用版 Node.js 构建。');
    }
  }
  const runtime = path.join(app, 'Contents/Resources/runtime');
  await mkdir(runtime, { recursive: true });
  await cp(process.execPath, path.join(runtime, 'node'));
  await chmod(path.join(runtime, 'node'), 0o755);
  // Node 的 LICENSE 还包含内置第三方组件的许可，随二进制一同分发。
  const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`无法获取 Node.js LICENSE：HTTP ${response.status}`);
  const license = await response.text();
  if (!license.includes('Node.js') || !license.includes('Permission is hereby granted')) throw new Error('Node.js LICENSE 内容异常。');
  await writeFile(path.join(runtime, 'LICENSE.node.txt'), license);
  await writeFile(path.join(runtime, 'version.txt'), `${process.version}\n`);
  await exec('/usr/bin/codesign', ['--force', '--sign', '-', path.join(runtime, 'node')]);
}
await writeFile(path.join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>AndroidMemoryLab</string><key>CFBundleIdentifier</key><string>local.tools.android-memory-lab</string><key>CFBundleName</key><string>Android Memory Lab</string><key>CFBundleDisplayName</key><string>Android Memory Lab</string><key>CFBundleIconFile</key><string>AppIcon.icns</string><key>CFBundleVersion</key><string>${version}</string><key>CFBundleShortVersionString</key><string>${version}</string>${minimumOS ? `<key>LSMinimumSystemVersion</key><string>${minimumOS}</string>` : ''}<key>NSHighResolutionCapable</key><true/><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>`);
await exec('/usr/bin/codesign',['--force','--sign','-',app]);
await access(path.join(app,'Contents/MacOS/AndroidMemoryLab'));
console.log('已构建：'+app+`\n${bundleNode ? '已内置 Node.js；采集设备数据仍需本机 adb。' : '运行需要本机 Node.js 20+ 与 adb。'}`);
