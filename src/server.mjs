import { normalizeLanguage, translate } from '../public/i18n.js';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFile, stat, mkdir, writeFile, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { devices, deviceInfo, resolveAdb, validatePackage, foregroundPackage } from './adb.mjs';
import { SessionManager } from './session.mjs';
import { genericScenarios, scenariosForRun } from '../public/profiles.js';

export const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip' };
export async function startServer({ port = Number(process.env.PORT || 47831), dataDir = process.env.MEMORY_LAB_DATA || path.join(projectRoot, 'data', 'runs') } = {}) {
  const manager = new SessionManager(path.resolve(dataDir));
  const preferencesPath = path.join(manager.root, 'preferences.json');
  try { manager.language = normalizeLanguage(JSON.parse(await readFile(preferencesPath, 'utf8')).language); }
  catch (error) { if (error.code !== 'ENOENT') console.warn('Cannot read language preference:', error.message); }
  let mutation = Promise.resolve();
  const mutate = fn => { const next = mutation.then(fn); mutation = next.catch(() => {}); return next; };
  const sendJson = (res, code, value) => { res.writeHead(code, { 'Content-Type': types['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
  const body = async req => {
    if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('请求需为 application/json');
    let text = '';
    for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > 64000) throw new Error('请求内容过大'); }
    return JSON.parse(text || '{}');
  };
  const server = http.createServer(async (req, res) => {
    try {
      const actualPort = server.address().port;
      const host = `127.0.0.1:${actualPort}`;
      if (req.headers.host !== host) return sendJson(res, 403, { error: '仅接受本机 127.0.0.1 访问' });
      if (req.headers.origin && req.headers.origin !== `http://${host}`) return sendJson(res, 403, { error: '拒绝跨来源请求' });
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
      const url = new URL(req.url, `http://${host}`), route = url.pathname;
      if (req.method === 'GET' && route === '/api/preferences') return sendJson(res, 200, { language: manager.language });
      if (req.method === 'GET' && route === '/api/status') {
        let adbPath = null, adbError = null;
        try { adbPath = await resolveAdb(); } catch (e) { adbError = e.message; }
        return sendJson(res, 200, { active: manager.view(), scenarios: manager.active ? scenariosForRun(manager.active) : genericScenarios, dataDir: manager.root, adbPath, adbError });
      }
      if (req.method === 'GET' && route === '/api/foreground') return sendJson(res, 200, { packageName: await foregroundPackage(url.searchParams.get('serial')) });
      if (req.method === 'GET' && route === '/api/devices') return sendJson(res, 200, { devices: await devices() });
      if (req.method === 'GET' && route === '/api/device') return sendJson(res, 200, await deviceInfo(url.searchParams.get('serial'), validatePackage(url.searchParams.get('package'))));
      if (req.method === 'GET' && route === '/api/runs') return sendJson(res, 200, { runs: await manager.list() });
      if (req.method === 'GET' && route.startsWith('/api/run/')) return sendJson(res, 200, await manager.load(route.slice('/api/run/'.length)));
      if (req.method === 'POST') {
        const input = await body(req);
        const result = await mutate(async () => {
          switch (route) {
            case '/api/preferences': {
              if (!['zh', 'en'].includes(input.language)) throw new Error('语言仅支持 zh 或 en');
              await mkdir(manager.root, { recursive: true });
              await writeFile(preferencesPath + '.tmp', JSON.stringify({ language: input.language }));
              await rename(preferencesPath + '.tmp', preferencesPath);
              manager.language = input.language;
              if (manager.active) { manager.active.language = input.language; await manager.persist(manager.active); }
              return { language: manager.language };
            }
            case '/api/start': return manager.start(input);
            case '/api/checkpoint': return manager.event(input.label);
            case '/api/scenario': return manager.scenario(input.id);
            case '/api/result': return manager.result(input);
            case '/api/action': return manager.action(input.action);
            case '/api/stop': return manager.stop(input.notes);
            case '/api/delete-run': {
              if (input.confirmed !== true) throw new Error('请先确认删除该轮次及全部采集数据');
              return manager.deleteRun(input.id);
            }
            case '/api/export': {
              const run = await manager.load(input.id);
              if (run.status === 'running') throw new Error('请结束采集后生成最终报告');
              const baseline = input.baselineId ? await manager.load(input.baselineId) : null;
              if (baseline && (baseline.status !== 'completed' || baseline.role !== 'baseline' || baseline.id === run.id)) throw new Error('请选择其他已完成的基线轮次');
              return manager.exportRun(run, baseline, input.language || 'both');
            }
            case '/api/open-folder': {
              const dir = manager.dir(input.id); await stat(dir);
              const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
              const child = spawn(command, [dir], { stdio: 'ignore', detached: true });
              child.on('error', () => {}); child.unref();
              return { path: dir };
            }
            default: throw new Error('不存在的操作');
          }
        });
        return sendJson(res, 200, result);
      }
      if (req.method === 'GET' && route.startsWith('/artifacts/')) {
        const [, , id, file] = route.split('/');
        if (!(/^(?:report|comparison)(?:(?:\.(?:zh|en))?\.(?:html|md)|\.bilingual\.zip)$/.test(file) || ['samples.csv', 'export.json'].includes(file))) return sendJson(res, 404, { error: '文件不存在' });
        const data = await readFile(path.join(manager.dir(id), file));
        res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-store', ...(file.endsWith('.html') && url.searchParams.get('download') !== '1' ? {} : { 'Content-Disposition': `attachment; filename="${file}"` }) });
        return res.end(data);
      }
      if (req.method === 'GET' && ['/', '/app.js', '/style.css', '/favicon.png', '/i18n.js', '/translations.js', '/profiles.js'].includes(route)) {
        const file = route === '/' ? 'index.html' : route.slice(1);
        const data = await readFile(path.join(projectRoot, 'public', file));
        res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-store' }); return res.end(data);
      }
      sendJson(res, 404, { error: '未找到页面' });
    } catch (e) { if (!res.headersSent) sendJson(res, e.code === 'ENOENT' ? 404 : 400, { error: translate(e.code === 'ENOENT' ? '文件或轮次不存在' : e.message, req.headers['x-memory-lab-language']) }); else res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  let closing = false;
  const close = async () => {
    if (closing) return; closing = true;
    await mutate(async () => { if (manager.active) await manager.stop(manager.active.notes, 'interrupted'); });
    await new Promise(resolve => server.close(resolve));
  };
  return { server, manager, close, url: `http://127.0.0.1:${server.address().port}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const app = await startServer();
    console.log(`Android Memory Lab 已启动：${app.url}\n数据目录：${app.manager.root}\nCtrl+C 结束；活动轮次将保存为 interrupted。`);
    const shutdown = async () => { try { await app.close(); } finally { process.exit(0); } };
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, shutdown);
    const parentPid = Number(process.env.MEMORY_LAB_PARENT_PID);
    if (Number.isInteger(parentPid) && parentPid > 1) setInterval(() => {
      try { process.kill(parentPid, 0); } catch (e) { if (e.code === 'ESRCH') void shutdown(); }
    }, 3000).unref();
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
