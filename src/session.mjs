import { genericScenarios, scenariosForRun } from '../public/profiles.js';
import { mkdir, writeFile, readFile, appendFile, rename, readdir, lstat, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { adb, assertDevice, validatePackage, deviceInfo, processes, logcat, appAction, sampleContext } from './adb.mjs';
import { parseMeminfo } from './parsers.mjs';
import { report, csv, stats } from './report.mjs';
import { zipReports } from './archive.mjs';

const iso = () => new Date().toISOString();
const limited = (value, max = 2000) => String(value ?? '').slice(0, max);
export class SessionManager {
  constructor(root) { this.root = root; this.language = 'zh'; this.active = null; this.collecting = null; this.timer = null; this.logger = null; this.logStream = null; }
  dir(id) { if (!/^[0-9TZ-]+-[a-f0-9]{8}$/.test(id)) throw new Error('无效轮次 ID'); return path.join(this.root, id); }
  async persist(run) {
    const { samples, ...meta } = run;
    meta.summary = { sampleCount: samples.length, validCount: stats(samples, 'totalPssKb').count, peakPssKb: stats(samples, 'totalPssKb').peak, peakHeapAllocKb: stats(samples, 'javaHeapAllocKb').peak };
    const dest = path.join(this.dir(run.id), 'run.json');
    const json = JSON.stringify(meta, null, 2);
    this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(async () => {
      await writeFile(dest + '.tmp', json); await rename(dest + '.tmp', dest);
    });
    await this.saving;
  }
  async start(input) {
    if (this.active) throw new Error('已有采集轮次正在执行，请先结束');
    const scenarioDefinitions = genericScenarios;
    const pkg = validatePackage(input.packageName);
    await assertDevice(input.serial);
    const info = await deviceInfo(input.serial, pkg);
    if (!info.app.installed) throw new Error('设备未安装该包名的 App');
    const interval = Number(input.intervalSeconds ?? 1);
    if (!Number.isFinite(interval) || interval < 1 || interval > 60) throw new Error('采样间隔需为 1–60 秒');
    const repetition = Number(input.repetition || 1);
    if (!Number.isSafeInteger(repetition) || repetition < 1 || repetition > 100) throw new Error('轮次需为 1–100');
    const id = iso().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
    const run = {
      id, schemaVersion: 4, scenarioDefinitions, language: this.language, name: limited(input.name || '内存验证', 120), packageName: pkg, device: info,
      role: input.role === 'baseline' ? 'baseline' : 'patched', repetition, intervalSeconds: interval,
      startedAt: iso(), endedAt: null, status: 'running', currentScenario: scenarioDefinitions[0].id, notes: limited(input.notes, 10000),
      samples: [], events: [], results: {}, warnings: [...info.warnings], probes: [], oomSignals: [],
    };
    await mkdir(path.join(this.dir(id), 'raw'), { recursive: true });
    await writeFile(path.join(this.dir(id), 'samples.ndjson'), '');
    this.active = run;
    try { await this.persist(run); } catch (e) { this.active = null; throw e; }
    await this.startLogs(run);
    run.events.push({ time: iso(), scenario: run.currentScenario, label: '开始采集；尚未自动重启 App', kind: 'system', sampleId: null });
    try { await this.collect(); } catch (e) {
      clearTimeout(this.timer); this.logger?.kill(); this.logger = null; this.logStream?.end(); this.logStream = null;
      run.status = 'interrupted'; run.endedAt = iso(); this.warn(run, '开始采集失败：' + e.message);
      try { await this.persist(run); } catch {}
      this.active = null; throw e;
    }
    this.schedule();
    return this.view();
  }
  warn(run, message) { if (!run.warnings.includes(message) && run.warnings.length < 200) run.warnings.push(message); }
  async startLogs(run) {
    try {
      const child = await logcat(run.device.serial);
      this.logger = child;
      const stream = createWriteStream(path.join(this.dir(run.id), 'raw', 'logcat.txt'));
      this.logStream = stream;
      let pending = '', size = 0;
      child.stdout.on('data', chunk => {
        size += chunk.length;
        if (size > 20 * 1024 * 1024) { this.warn(run, 'logcat 达到 20 MiB 上限，已停止日志流；内存采样继续。'); child.kill(); return; }
        if (!stream.write(chunk)) { child.stdout.pause(); stream.once('drain', () => child.stdout.resume()); }
        pending += chunk.toString();
        const lines = pending.split('\n'); pending = lines.pop()?.slice(-64000) || '';
        for (const line of lines) {
          const parsed = line.match(/^(\d+\.\d+)\s+(\d+)\s+\d+\s+\w\s+([^:]+):\s*(.*)$/);
          if (!parsed) continue;
          const [, epoch, pidText, tag, message] = parsed;
          const pid = Number(pidText);
          const known = run.samples.some(s => s.processes?.some(p => p.pid === pid));
          if (known && /OutOfMemoryError|Failed to allocate.*(?:allocation|bytes)/i.test(message) && run.oomSignals.length < 200) run.oomSignals.push({ time: new Date(Number(epoch) * 1000).toISOString(), pid, message: limited(message, 1000) });
          const isMain = run.samples.some(s => s.processes?.some(p => p.pid === pid && p.main));
          if (isMain && tag.trim() === 'OOM-BASELINE') {
            const used = message.match(/javaHeapUsedKb\s*[:=]\s*(\d+)/i)?.[1];
            if (used && run.probes.length < 20000) run.probes.push({ time: new Date(Number(epoch) * 1000).toISOString(), pid, javaHeapUsedKb: Number(used), message: limited(message, 500) });
          }
        }
      });
      stream.on('error', e => { this.warn(run, '日志写入失败：' + e.message); child.kill(); });
      child.stderr.on('data', c => this.warn(run, 'logcat: ' + limited(c.toString(), 500)));
      child.on('error', e => this.warn(run, '日志流不可用：' + e.message));
      child.on('close', code => { if (run.status === 'running' && code !== 0) this.warn(run, '日志流已中断，无法确认期间是否崩溃；可结束后重开轮次。'); });
    } catch (e) { this.warn(run, '无法启动 logcat：' + e.message); }
  }
  schedule() {
    if (!this.active || this.active.status !== 'running') return;
    this.timer = setTimeout(async () => {
      try { await this.collect(); } catch (e) { if (this.active) this.warn(this.active, '保存采样失败：' + e.message); }
      this.schedule();
    }, this.active.intervalSeconds * 1000);
  }
  async collect() {
    if (this.collecting) return this.collecting;
    if (!this.active) throw new Error('没有进行中的轮次');
    const run = this.active;
    this.collecting = (async () => {
      const start = Date.now();
      const frame = { id: run.samples.length + 1, startedAt: iso(), scenario: run.currentScenario, processes: [], combinedPssKb: null };
      try {
        const procs = await processes(run.device.serial, run.packageName);
        await writeFile(path.join(this.dir(run.id), 'raw', `${frame.id}-processes.txt`), procs.raw);
        for (const p of procs.list) {
          const proc = { ...p, main: p.name === run.packageName, observedAt: iso() };
          try {
            const raw = await adb(['-s', run.device.serial, 'shell', 'dumpsys', 'meminfo', String(p.pid)]);
            await writeFile(path.join(this.dir(run.id), 'raw', `${frame.id}-pid-${p.pid}-meminfo.txt`), raw);
            const observedPid = Number(raw.match(/MEMINFO in pid (\d+)/)?.[1]);
            const observedName = raw.match(/MEMINFO in pid \d+ \[([^\]]+)\]/)?.[1];
            if (observedPid !== p.pid || observedName !== p.name) throw new Error('采集期间 PID/进程身份变化，本样本不采用');
            proc.metrics = parseMeminfo(raw);
          } catch (e) { proc.error = e.message; }
          proc.finishedAt = iso(); frame.processes.push(proc);
        }
        if (!procs.list.length) frame.error = '目标进程未运行（可能尚未启动、已退出或刚被停止）';
        if (frame.processes.some(p => p.main && p.metrics) && frame.processes.every(p => p.metrics)) frame.combinedPssKb = frame.processes.reduce((sum, p) => sum + p.metrics.totalPssKb, 0);
      } catch (e) { frame.error = e.message; this.warn(run, '进程枚举失败，缺失样本已保留：' + limited(e.message, 400)); }
      try {
        frame.context = await sampleContext(run.device.serial);
        await writeFile(path.join(this.dir(run.id), 'raw', `${frame.id}-context.json`), JSON.stringify(frame.context, null, 2));
        const previous = run.samples.at(-1);
        if (previous) {
          const pidKey = sample => sample.processes.map(p => `${p.pid}:${p.name}`).sort().join(',');
          if (pidKey(previous) !== pidKey(frame)) run.events.push({ time: iso(), scenario: frame.scenario, label: '检测到目标进程列表变化', kind: 'system', sampleId: frame.id });
          if (previous.context?.foregroundPackage && frame.context.foregroundPackage && previous.context.foregroundPackage !== frame.context.foregroundPackage) run.events.push({ time: iso(), scenario: frame.scenario, label: '检测到前台 App 变化', kind: 'system', sampleId: frame.id });
        }
        for (const warning of frame.context.warnings) this.warn(run, warning);
      } catch (e) { this.warn(run, '环境采样失败：' + limited(e.message, 400)); }
      frame.finishedAt = iso(); frame.durationMs = Date.now() - start;
      run.samples.push(frame);
      await appendFile(path.join(this.dir(run.id), 'samples.ndjson'), JSON.stringify(frame) + '\n');
      if (frame.durationMs > run.intervalSeconds * 1000) this.warn(run, '部分采样耗时超过设置间隔；实际采样不重叠，时间戳已记录，不按理想间隔补点。');
      await this.persist(run);
      return frame;
    })();
    try { return await this.collecting; } finally { this.collecting = null; }
  }
  view() {
    if (!this.active) return null;
    return { ...this.active, samples: this.active.samples.slice(-1800), totalSampleCount: this.active.samples.length, outputPath: this.dir(this.active.id) };
  }
  async event(label, kind = 'manual') {
    if (!this.active) throw new Error('没有进行中的轮次');
    const frame = await this.collect();
    this.active.events.push({ time: iso(), scenario: this.active.currentScenario, label: limited(label || '手动检查点', 600), kind: label ? kind : 'system', sampleId: frame.id });
    await this.persist(this.active); return this.view();
  }
  async scenario(id) {
    if (!this.active) throw new Error('没有进行中的轮次');
    if (!scenariosForRun(this.active).some(s => s.id === id)) throw new Error('无效场景');
    if (this.collecting) await this.collecting;
    this.active.currentScenario = id;
    return this.event('进入场景：' + scenariosForRun(this.active).find(s => s.id === id).title, 'system');
  }
  async result(input) {
    if (!this.active) throw new Error('没有进行中的轮次');
    if (!scenariosForRun(this.active).some(s => s.id === input.scenario) || !['通过', '失败', '跳过', '未执行'].includes(input.status)) throw new Error('场景结果无效');
    this.active.results[input.scenario] = { status: input.status, note: limited(input.note), time: iso() };
    this.active.notes = limited(input.notes ?? this.active.notes, 10000);
    await this.persist(this.active); return this.view();
  }
  async action(action) {
    if (!this.active) throw new Error('先开始采集，确保操作前已有数据');
    if (!['stop', 'launch', 'restart'].includes(action)) throw new Error('不支持此操作');
    await this.event('用户触发 App 操作前：' + action, 'system');
    const { device, packageName } = this.active;
    if (action === 'stop' || action === 'restart') await appAction(device.serial, packageName, 'stop');
    if (action === 'launch' || action === 'restart') await appAction(device.serial, packageName, 'launch');
    return this.event('App 操作已执行：' + action + '；初始化完成仍需人工确认', 'system');
  }
  async stop(notes, status = 'completed') {
    if (!this.active) throw new Error('没有进行中的轮次');
    clearTimeout(this.timer);
    const run = this.active;
    run.status = 'stopping';
    if (this.collecting) await this.collecting;
    // Capture the user's end boundary without forcing GC.
    try { await this.event('结束采集', 'system'); } catch (e) { this.warn(run, '结束检查点失败：' + e.message); }
    run.status = status; run.endedAt = iso(); run.notes = limited(notes ?? run.notes, 10000);
    if (this.logger && this.logger.exitCode === null) {
      const child = this.logger;
      await new Promise(resolve => { const timeout = setTimeout(resolve, 1500); child.once('close', () => { clearTimeout(timeout); resolve(); }); child.kill(); });
      child.stdout.removeAllListeners('data');
    }
    this.logger = null;
    if (this.logStream) { const stream = this.logStream; this.logStream = null; await new Promise(resolve => stream.end(resolve)); }
    await this.persist(run);
    await this.exportRun(run);
    this.active = null;
    return { id: run.id, outputPath: this.dir(run.id), status };
  }
  async load(id) {
    if (this.active?.id === id) return this.active;
    const dir = this.dir(id);
    const run = JSON.parse(await readFile(path.join(dir, 'run.json'), 'utf8'));
    run.samples = [];
    for (const line of (await readFile(path.join(dir, 'samples.ndjson'), 'utf8')).split('\n').filter(Boolean)) {
      try { run.samples.push(JSON.parse(line)); } catch { run.warnings.push('样本文件存在不完整记录，已跳过；可能是上次意外退出。'); }
    }
    if (run.status === 'running' || run.status === 'stopping') { run.status = 'interrupted'; run.warnings.push('上次客户端意外结束，未完成正常停止；本报告仅含已落盘数据。'); }
    return run;
  }
  async list() {
    await mkdir(this.root, { recursive: true });
    const names = await readdir(this.root, { withFileTypes: true });
    const result = [];
    for (const name of names.filter(x => x.isDirectory())) {
      try {
        const run = JSON.parse(await readFile(path.join(this.dir(name.name), 'run.json'), 'utf8'));
        if (run.id !== this.active?.id && ['running', 'stopping'].includes(run.status)) run.status = 'interrupted';
        result.push(run);
      } catch {}
    }
    return result.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  async deleteRun(id) {
    const dir = this.dir(id);
    if (this.active?.id === id) throw new Error('正在采集的轮次不能删除，请先结束采集');
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('轮次目录无效，无法删除');
    const run = JSON.parse(await readFile(path.join(dir, 'run.json'), 'utf8'));
    if (run.id !== id) throw new Error('轮次记录不匹配，无法删除');
    await rm(dir, { recursive: true });
    return { id, deleted: true };
  }
  async exportRun(run, baseline = null, language = 'both') {
    if (!['zh', 'en', 'both'].includes(language)) throw new Error('报告语言仅支持 zh、en 或 both');
    const dest = this.dir(run.id), prefix = baseline ? 'comparison' : 'report';
    const languages = language === 'both' ? ['zh', 'en'] : [language];
    const reports = [], bundleFiles = {};
    for (const selected of languages) {
      const out = report(run, baseline, selected), localizedPrefix = `${prefix}.${selected}`;
      bundleFiles[localizedPrefix + '.md'] = out.markdown;
      bundleFiles[localizedPrefix + '.html'] = out.html;
      await writeFile(path.join(dest, localizedPrefix + '.md'), out.markdown);
      await writeFile(path.join(dest, localizedPrefix + '.html'), out.html);
      // Keep existing report links working; language-specific files remain independent.
      if (selected === (language === 'both' ? (run.language === 'en' ? 'en' : 'zh') : language)) {
        await writeFile(path.join(dest, prefix + '.md'), out.markdown);
        await writeFile(path.join(dest, prefix + '.html'), out.html);
      }
      reports.push({ language: selected, prefix: localizedPrefix });
    }
    const bundle = language === 'both' ? `${prefix}.bilingual.zip` : null;
    if (bundle) await writeFile(path.join(dest, bundle), zipReports(bundleFiles));
    await writeFile(path.join(dest, 'samples.csv'), csv(run.samples));
    await writeFile(path.join(dest, 'export.json'), JSON.stringify(run, null, 2));
    return { id: run.id, prefix, reports, bundle, outputPath: dest };
  }
}
