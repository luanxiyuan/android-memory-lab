export function parseDevices(text) {
  return text.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('List of') && !line.startsWith('*')).map(line => {
    const [serial, state, ...parts] = line.trim().split(/\s+/);
    const props = Object.fromEntries(parts.filter(x => x.includes(':')).map(x => [x.slice(0, x.indexOf(':')), x.slice(x.indexOf(':') + 1)]));
    return { serial, state, model: props.model?.replaceAll('_', ' ') || serial, product: props.product || '' };
  }).filter(x => x.serial && x.state);
}

export function parseProcesses(text, packageName) {
  const lines = text.trim().split(/\r?\n/);
  const headers = (lines.shift() || '').trim().split(/\s+/);
  const pidIndex = headers.indexOf('PID');
  const nameIndex = headers.indexOf('NAME') >= 0 ? headers.indexOf('NAME') : headers.indexOf('CMD');
  if (pidIndex < 0) throw new Error('无法解析设备进程列表：缺少 PID 列');
  return lines.map(line => {
    const cols = line.trim().split(/\s+/);
    const name = nameIndex >= 0 ? cols[nameIndex] : cols.at(-1);
    return { pid: Number(cols[pidIndex]), name };
  }).filter(p => Number.isInteger(p.pid) && p.pid > 0 && (p.name === packageName || p.name?.startsWith(packageName + ':')));
}

export function parseMeminfo(text) {
  if (!/\*\* MEMINFO in pid/.test(text)) throw new Error('进程已退出或设备未返回有效 meminfo');
  const rows = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(Native Heap|Dalvik Heap|GL mtrack|EGL mtrack|TOTAL)\s+(\d[\d\s]*)$/);
    if (match) rows[match[1]] = match[2].trim().split(/\s+/).map(Number);
  }
  const summary = label => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = text.match(new RegExp('^\\s*' + escaped + ':\\s+(\\d+)', 'm'));
    return match ? Number(match[1]) : null;
  };
  const totalPssKb = text.match(/TOTAL PSS:\s*(\d+)/)?.[1];
  // OEMs insert Rss/Swap columns. The final three Dalvik columns are Heap Size/Alloc/Free.
  const dalvik = rows['Dalvik Heap'];
  const hasHeapColumns = /Size\s+Alloc\s+Free/.test(text);
  const heapColumnsPresent = hasHeapColumns && dalvik?.length >= 6;
  const totalRss = text.match(/TOTAL RSS:\s*(\d+)/)?.[1];
  const glKb = rows['GL mtrack']?.[0] ?? null;
  const eglKb = rows['EGL mtrack']?.[0] ?? null;
  const result = {
    totalPssKb: totalPssKb ? Number(totalPssKb) : rows.TOTAL?.[0] ?? null,
    totalRssKb: totalRss ? Number(totalRss) : null,
    javaPssKb: summary('Java Heap'),
    dalvikPssKb: dalvik?.[0] ?? null,
    javaHeapSizeKb: heapColumnsPresent ? dalvik.at(-3) : null,
    javaHeapAllocKb: heapColumnsPresent ? dalvik.at(-2) : null,
    javaHeapFreeKb: heapColumnsPresent ? dalvik.at(-1) : null,
    nativePssKb: rows['Native Heap']?.[0] ?? null,
    graphicsPssKb: summary('Graphics'), glKb, eglKb,
    codePssKb: summary('Code'), systemPssKb: summary('System'),
  };
  if (result.totalPssKb === null) throw new Error('meminfo 中未找到 TOTAL PSS');
  return result;
}

export function parseProperties(text) {
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\[([^\]]+)\]: \[(.*)\]$/);
    if (m) result[m[1]] = m[2];
  }
  return result;
}

export function parsePackage(text) {
  const flags = text.match(/^\s*(?:pkgFlags|flags)=\[([^\]]+)\]/m)?.[1]?.trim() || '';
  return {
    installed: /versionCode=\d+/.test(text),
    versionCode: text.match(/versionCode=(\d+)/)?.[1] || '',
    versionName: text.match(/versionName=([^\r\n]+)/)?.[1]?.trim() || '',
    debuggable: /\bDEBUGGABLE\b/.test(flags), largeHeap: /\bLARGE_HEAP\b/.test(flags), flags,
  };
}

