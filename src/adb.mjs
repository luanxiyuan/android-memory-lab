import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseDevices, parseProcesses, parseProperties, parsePackage } from './parsers.mjs';

const exec = promisify(execFile);
let binary;
// 按优先级列出 adb 候选路径；路径风格跟随 platform，便于在任意系统上测试。
export function adbCandidates({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const exe = platform === 'win32' ? 'adb.exe' : 'adb';
  const sdkRoots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT];
  if (platform === 'win32') sdkRoots.push(env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, 'Android', 'Sdk'), p.join(home, 'AppData', 'Local', 'Android', 'Sdk'));
  else sdkRoots.push(platform === 'darwin' ? p.join(home, 'Library', 'Android', 'sdk') : null, p.join(home, 'Android', 'Sdk'));
  const fixed = platform === 'win32' ? [] : ['/opt/homebrew/bin/adb', '/usr/local/bin/adb'];
  return [...new Set([env.ADB_PATH, ...sdkRoots.filter(Boolean).map(root => p.join(root, 'platform-tools', exe)), ...fixed].filter(Boolean))];
}
export async function resolveAdb() {
  if (binary) return binary;
  for (const candidate of adbCandidates()) {
    try { await access(candidate); binary = candidate; return binary; } catch {}
  }
  try { await exec('adb', ['version'], { windowsHide: true }); binary = 'adb'; return binary; } catch { throw new Error('未找到 adb。请安装 Android Studio Platform-Tools，或设置 ADB_PATH。'); }
}
export async function adb(args, timeout = 15000) {
  try {
    const result = await exec(await resolveAdb(), args, { timeout, maxBuffer: 12 * 1024 * 1024, encoding: 'utf8', windowsHide: true });
    return result.stdout;
  } catch (e) { throw new Error((e.stderr || e.message || 'ADB 执行失败').trim().slice(0, 1500)); }
}
export async function devices() { return parseDevices(await adb(['devices', '-l'])); }
export async function assertDevice(serial) {
  if (typeof serial !== 'string' || serial.length > 160 || !serial) throw new Error('请选择设备');
  const match = (await devices()).find(d => d.serial === serial);
  if (!match || match.state !== 'device') throw new Error('设备未就绪：请检查连接、解锁并允许 USB 调试。');
}
export function validatePackage(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)+$/.test(value) || value.length > 180) throw new Error('Android 包名格式无效');
  return value;
}
export async function processes(serial, pkg) {
  let text;
  try { text = await adb(['-s', serial, 'shell', 'ps', '-A', '-o', 'PID,NAME']); }
  catch { text = await adb(['-s', serial, 'shell', 'ps', '-A']); }
  return { raw: text, list: parseProcesses(text, pkg) };
}
export async function deviceInfo(serial, pkg) {
  await assertDevice(serial); validatePackage(pkg);
  const results = await Promise.allSettled([
    adb(['-s', serial, 'shell', 'getprop']),
    adb(['-s', serial, 'shell', 'cat', '/proc/meminfo']),
    adb(['-s', serial, 'shell', 'dumpsys', 'package', pkg]),
    adb(['-s', serial, 'shell', 'wm', 'size']),
    adb(['-s', serial, 'shell', 'dumpsys', 'input']),
    adb(['-s', serial, 'shell', 'dumpsys', 'activity', 'activities']),
    processes(serial, pkg),
  ]);
  const out = i => results[i].status === 'fulfilled' ? results[i].value : '';
  const p = parseProperties(out(0));
  const rotation = parseRotation(out(4));
  return {
    serial, model: p['ro.product.model'] || serial, manufacturer: p['ro.product.manufacturer'] || '',
    android: p['ro.build.version.release'] || '', sdk: p['ro.build.version.sdk'] || '',
    fingerprint: p['ro.build.fingerprint'] || '',
    ramKb: Number(out(1).match(/MemTotal:\s*(\d+)/)?.[1]) || null,
    availableKb: Number(out(1).match(/MemAvailable:\s*(\d+)/)?.[1]) || null,
    screen: out(3).trim(), rotation: rotation ?? null,
    heapGrowthLimitProperty: p['dalvik.vm.heapgrowthlimit'] || '', heapSizeProperty: p['dalvik.vm.heapsize'] || '',
    app: parsePackage(out(2)),
    foregroundPackage: out(5).match(/(?:mResumedActivity|topResumedActivity|ResumedActivity)[^\n]*?\s([\w.]+)\//)?.[1] || null,
    runningProcesses: results[6].status === 'fulfilled' ? results[6].value.list : [],
    warnings: results.flatMap((r, i) => r.status === 'rejected' ? [`设备信息字段 ${i} 获取失败：${r.reason.message}`] : []),
  };
}
export async function logcat(serial) {
  return spawn(await resolveAdb(), ['-s', serial, 'logcat', '-v', 'epoch', '-T', '1', 'OOM-BASELINE:V', 'AndroidRuntime:E', 'libc:F', 'ActivityManager:I', 'lmkd:I', '*:S'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}
export async function appAction(serial, pkg, action) {
  await assertDevice(serial); validatePackage(pkg);
  if (action === 'stop') return adb(['-s', serial, 'shell', 'am', 'force-stop', pkg]);
  if (action === 'launch') {
    const result = await adb(['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', pkg]);
    const component = result.split(/\r?\n/).map(x => x.trim()).find(x => /^[\w.$]+\/[\w.$]+$/.test(x));
    if (!component) throw new Error('找不到启动 Activity，请从设备桌面手动打开 App。');
    return adb(['-s', serial, 'shell', 'am', 'start', '-n', component]);
  }
  throw new Error('未知 App 操作');
}

export async function foregroundPackage(serial) {
  await assertDevice(serial);
  const activity = await adb(['-s', serial, 'shell', 'dumpsys', 'activity', 'activities']);
  return activity.match(/(?:mResumedActivity|topResumedActivity|ResumedActivity)[^\n]*?\s([\w.]+)\//)?.[1] || null;
}

// Rotation is relative to the display's natural orientation, not a portrait/landscape guess.
function parseRotation(raw) {
  return raw.match(/Viewport[^\n]*displayId=0,[^\n]*orientation=(\d+)/)?.[1]
    ?? raw.match(/SurfaceOrientation:\s*(\d+)/)?.[1] ?? null;
}
export async function sampleContext(serial) {
  const results = await Promise.allSettled([
    adb(['-s', serial, 'shell', 'cat', '/proc/meminfo']),
    adb(['-s', serial, 'shell', 'dumpsys', 'activity', 'activities']),
    adb(['-s', serial, 'shell', 'dumpsys', 'input']),
  ]);
  const out = index => results[index].status === 'fulfilled' ? results[index].value : '';
  return {
    observedAt: new Date().toISOString(),
    availableKb: Number(out(0).match(/MemAvailable:\s*(\d+)/)?.[1]) || null,
    foregroundPackage: out(1).match(/(?:mResumedActivity|topResumedActivity|ResumedActivity)[^\n]*?\s([\w.]+)\//)?.[1] || null,
    rotation: parseRotation(out(2)),
    warnings: results.flatMap((result, index) => result.status === 'rejected' ? [`环境字段 ${index} 采集失败：${result.reason.message}`] : []),
  };
}
