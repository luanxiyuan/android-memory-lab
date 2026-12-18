'use strict';
// Windows 桌面入口（Electron）。本地服务在主进程内运行，退出时先保存采集记录。
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.setName('AndroidMemoryLab');
const appRoot = app.isPackaged ? path.join(process.resourcesPath, 'app-src') : path.resolve(__dirname, '..', '..');
const prefFile = () => path.join(app.getPath('userData'), 'native-language.json');
let language = 'zh';
try { language = JSON.parse(fs.readFileSync(prefFile(), 'utf8')).language === 'en' ? 'en' : 'zh'; } catch {}
const l = (zh, en) => language === 'en' ? en : zh;
let win = null, service = null, quitting = false;
// 窗口关闭后（点 X 触发退出）BrowserWindow 已销毁，不能再调用其方法。
const alive = () => win && !win.isDestroyed();
const title = () => l('Android Memory Lab · Android 内存验证台', 'Android Memory Lab');

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: l('文件', 'File'), submenu: [{ label: l('退出', 'Quit'), accelerator: 'Alt+F4', role: 'quit' }] },
    { label: l('编辑', 'Edit'), submenu: [
      { label: l('撤销', 'Undo'), role: 'undo' }, { label: l('剪切', 'Cut'), role: 'cut' }, { label: l('复制', 'Copy'), role: 'copy' },
      { label: l('粘贴', 'Paste'), role: 'paste' }, { label: l('全选', 'Select All'), role: 'selectAll' }] },
  ]));
}

ipcMain.on('memory-lab:language', (_event, next) => {
  if (!['zh', 'en'].includes(next) || next === language) return;
  language = next;
  try { fs.writeFileSync(prefFile(), JSON.stringify({ language })); } catch {}
  buildMenu();
  if (alive()) win.setTitle(title());
});

async function start() {
  buildMenu();
  win = new BrowserWindow({
    width: 1440, height: 960, minWidth: 1000, minHeight: 740, title: title(), show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  win.on('page-title-updated', event => event.preventDefault());
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<meta charset="utf-8"><body style="font:16px 'Segoe UI',sans-serif;padding:50px;color:#28513e">${l('正在启动本地采集服务…', 'Starting local capture service…')}</body>`));
  try {
    const { startServer } = await import(pathToFileURL(path.join(appRoot, 'src', 'server.mjs')).href);
    service = await startServer({ port: 0, dataDir: process.env.MEMORY_LAB_DATA || path.join(app.getPath('userData'), 'runs') });
  } catch (error) {
    dialog.showErrorBox(l('无法启动内存验证台', 'Could not start Memory Lab'), error.code === 'EADDRINUSE' ? 'EADDRINUSE' : String(error.message || error));
    app.exit(1); return;
  }
  // 本应用不需要摄像头、定位、通知等权限，一律拒绝。
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  const origin = new URL(service.url).origin;
  const isLocal = url => { try { return new URL(url).origin === origin; } catch { return false; } };
  win.webContents.on('will-navigate', (event, url) => { if (!isLocal(url) && !url.startsWith('data:')) event.preventDefault(); });
  win.webContents.session.on('will-download', (_event, item) => { item.setSaveDialogOptions({ title: l('保存文件', 'Save file') }); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isLocal(url) && new URL(url).pathname.startsWith('/artifacts/')) shell.openExternal(url);
    return { action: 'deny' };
  });
  await win.loadURL(service.url);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (alive()) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (quitting || !service) return;
    event.preventDefault(); quitting = true;
    if (alive()) win.setTitle(l('正在保存采集记录，请稍候…', 'Saving capture data, please wait…'));
    const done = () => app.exit(0);
    setTimeout(done, 45000).unref();
    service.close().then(done, done);
  });
}
