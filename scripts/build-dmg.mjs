import { mkdtemp, mkdir, cp, symlink, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw new Error('DMG 只能在 macOS 上构建。');
const exec = promisify(execFile);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('package.json version 必须为三段数字。');
const dist = path.join(root, 'dist');
const filename = `Android-Memory-Lab-${version}-universal.dmg`;
const work = await mkdtemp(path.join(os.tmpdir(), 'memory-lab-dmg-'));
try {
  const stage = path.join(work, 'stage');
  await mkdir(stage);
  console.log('正在构建通用客户端并内置 Node.js…');
  const build = await exec(process.execPath, [path.join(root, 'scripts/build-mac.mjs'), `--output=${stage}`, '--bundle-node', '--universal'], { timeout: 300000 });
  process.stdout.write(build.stdout);
  const app = path.join(stage, 'Android Memory Lab.app');
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  await cp(path.join(root, 'docs/INSTALL.zh-CN.txt'), path.join(stage, '安装说明.txt'));
  await symlink('/Applications', path.join(stage, 'Applications'));
  const image = path.join(work, filename);
  console.log('正在生成压缩 DMG…');
  await exec('/usr/bin/hdiutil', ['create', '-volname', 'Android Memory Lab', '-srcfolder', stage, '-format', 'UDZO', '-ov', image], { timeout: 180000 });
  await exec('/usr/bin/hdiutil', ['verify', image], { timeout: 120000 });
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(image)) hash.update(chunk);
  await mkdir(dist, { recursive: true });
  // 临时文件位于 dist，保证最终替换在同一文件系统内完成。
  const pending = path.join(dist, `${filename}.tmp`);
  await cp(image, pending);
  await rename(pending, path.join(dist, filename));
  await writeFile(path.join(dist, `${filename}.sha256`), `${hash.digest('hex')}  ${filename}\n`);
  console.log(`已生成并校验：${path.join(dist, filename)}`);
} finally {
  await rm(work, { recursive: true, force: true });
}
