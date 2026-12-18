import { spawn } from 'node:child_process';
import { startServer } from '../src/server.mjs';
try {
  const service = await startServer();
  console.log(`Android 内存验证台：${service.url}\n请保持此窗口打开。Ctrl+C 保存并退出。`);
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
  const child = spawn(command, [service.url], { stdio: 'ignore' });
  child.on('error', () => console.log('请手动在浏览器打开上面的地址。'));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await service.close(); process.exit(0); });
} catch (e) { console.error(e.code === 'EADDRINUSE' ? '默认端口已被占用，请先退出已经运行的浏览器版，或设置 PORT。' : e.message); process.exitCode = 1; }
