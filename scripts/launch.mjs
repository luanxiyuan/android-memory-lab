import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// npm start 的跨平台入口：macOS 打开原生客户端；Windows 优先用本机 Electron 打开桌面窗口；其余情况打开浏览器版。
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (process.platform === 'darwin') await import('./launch-mac.mjs');
else {
  let electron = null;
  if (process.platform === 'win32') {
    try { electron = createRequire(import.meta.url)('electron'); } catch {}
    if (typeof electron !== 'string') {
      console.log('未安装 Electron，改用浏览器版。如需桌面窗口，请先在工程目录执行 npm install。');
      electron = null;
    }
  }
  if (!electron) await import('./open-web.mjs');
  else {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron, [path.join(root, 'native/windows/main.cjs')], { detached: true, stdio: 'ignore', env, windowsHide: false });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    console.log('已打开 Android Memory Lab。');
  }
}
