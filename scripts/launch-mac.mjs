import { access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (process.platform !== 'darwin') { console.error('请使用 npm run web。'); process.exit(1); }
const app = path.join(root, 'dist', 'Android Memory Lab.app');
try { await access(app); } catch { await import('./build-mac.mjs'); }
const child = spawn(path.join(app, 'Contents/MacOS/AndroidMemoryLab'), [], { detached: true, stdio: 'ignore', env: process.env });
await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
child.unref();
console.log('已打开 Android Memory Lab。');
