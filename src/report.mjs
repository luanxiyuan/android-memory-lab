import { translator, localizeScenario, normalizeLanguage } from '../public/i18n.js';
import { scenariosForRun, notesForRun } from '../public/profiles.js';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));
const md = value => String(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
export const mb = value => Number.isFinite(value) ? (value / 1024).toFixed(1) : '缺失';
export function stats(samples, metric, { scenario, aggregate = false } = {}) {
  const selected = samples.filter(s => !scenario || s.scenario === scenario);
  const values = selected.map(s => aggregate ? s[metric] : s.processes?.find(p => p.main && p.metrics)?.metrics?.[metric]).filter(Number.isFinite);
  return { count: values.length, first: values[0] ?? null, last: values.at(-1) ?? null, peak: values.length ? Math.max(...values) : null, delta: values.length > 1 ? values.at(-1) - values[0] : null };
}
export const metrics = [
  ['totalPssKb', '主进程 Total PSS'], ['javaHeapAllocKb', 'Dalvik Heap Alloc'], ['javaPssKb', 'Java Heap PSS'],
  ['nativePssKb', 'Native Heap PSS'], ['graphicsPssKb', 'Graphics PSS'], ['glKb', 'GL mtrack PSS'], ['totalRssKb', '主进程 RSS'],
];
export function compatibility(run, baseline, language = 'zh') {
  const { t, tr } = translator(language);
  if (!baseline) return [];
  const checks = [
    [t('设备序列号'), run.device.serial, baseline.device.serial], ['Android SDK', run.device.sdk, baseline.device.sdk],
    [t('包名'), run.packageName, baseline.packageName],
    [t('系统构建'), run.device.fingerprint, baseline.device.fingerprint],
    ['heapgrowthlimit', run.device.heapGrowthLimitProperty, baseline.device.heapGrowthLimitProperty], ['heapsize', run.device.heapSizeProperty, baseline.device.heapSizeProperty],
    ['DEBUGGABLE', run.device.app.debuggable, baseline.device.app.debuggable], ['largeHeap', run.device.app.largeHeap, baseline.device.app.largeHeap],
    [t('采样间隔'), run.intervalSeconds, baseline.intervalSeconds],
  ];
  const warnings = checks.filter(([, a, b]) => a !== b).map(([label, a, b]) => tr`${label}不同：当前 ${a ?? t('未填写')} / 基线 ${b ?? t('未填写')}`);
  for (const [label, a, b] of checks) {
    if ((a == null || a === '' || b == null || b === '')) warnings.push(tr`对比字段 ${label} 未完整填写，无法确认可比性`);
  }
  const rotations = item => [...new Set((item.samples || []).map(sample => sample.context?.rotation).filter(value => value != null))].sort();
  if (JSON.stringify(rotations(run)) !== JSON.stringify(rotations(baseline))) warnings.push(t('观察到的屏幕旋转不同，请检查操作条件。'));
  warnings.push(t('账号数据、缓存、外部诊断工具与操作节奏无法自动确认；比较结果仅描述已采到的样本。'));
  if (JSON.stringify(scenariosForRun(run)) !== JSON.stringify(scenariosForRun(baseline))) warnings.push(t('场景定义不同，请勿把同名阶段视为完全相同的操作'));
  return warnings;
}
function chart(samples, language) {
  const { t } = translator(language);
  const sets = [['totalPssKb', '#167d69'], ['javaHeapAllocKb', '#93601a'], ['graphicsPssKb', '#5667aa']];
  const points = samples.map(s => ({ t: Date.parse(s.startedAt), m: s.processes?.find(p => p.main && p.metrics)?.metrics }));
  const all = points.flatMap(p => sets.map(([key]) => p.m?.[key])).filter(Number.isFinite);
  if (!all.length) return t('<p>没有有效内存样本。请确认目标进程正在运行。</p>');
  const start = points[0].t, duration = Math.max(1, points.at(-1).t - start), max = Math.max(1024, ...all) * 1.1;
  const x = t => 66 + (t - start) / duration * 800, y = v => 236 - v / max * 200;
  let svg = t('<svg viewBox="0 0 900 285" role="img" aria-label="内存时间线，单位 MiB">');
  for (let i = 0; i <= 4; i++) svg += `<line x1="66" x2="866" y1="${y(max * i / 4)}" y2="${y(max * i / 4)}" stroke="#e5e9e7"/><text x="4" y="${y(max * i / 4) + 4}" font-size="11" fill="#60706b">${mb(max * i / 4)}</text>`;
  for (const [key, color] of sets) {
    let path = '', connected = false;
    for (const p of points) {
      if (Number.isFinite(p.m?.[key])) { path += `${connected ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.m[key]).toFixed(1)} `; connected = true; }
      else connected = false;
    }
    svg += `<path d="${path}" fill="none" stroke="${color}" stroke-width="2"/>`;
    if (points.length === 1 && Number.isFinite(points[0].m?.[key])) svg += `<circle cx="${x(points[0].t)}" cy="${y(points[0].m[key])}" r="3" fill="${color}"/>`;
  }
  // Script-free hover/focus targets work both offline and under the preview CSP.
  for (let i = 0; i < points.length; i++) {
    const point = points[i], px = x(point.t);
    const left = i ? (x(points[i - 1].t) + px) / 2 : 66;
    const right = i < points.length - 1 ? (px + x(points[i + 1].t)) / 2 : 866;
    const elapsed = ((point.t - start) / 1000).toFixed(1);
    const heading = `${t('采样时间')} · +${elapsed} s`;
    const timestamp = new Date(point.t).toISOString();
    const values = sets.map(([key]) => Number.isFinite(point.m?.[key]) ? `${mb(point.m[key])} MiB` : t('缺失'));
    const labels = ['Total PSS', 'Dalvik Heap Alloc', 'Graphics PSS'];
    const description = [heading, timestamp, ...labels.map((label, n) => `${label}: ${values[n]}`)].join(' · ');
    const tooltipX = Math.max(66, Math.min(546, px + 12));
    svg += `<g class="chart-sample" tabindex="0" role="group" aria-label="${escapeHtml(description)}"><title>${escapeHtml(description)}</title><rect class="chart-hit" x="${left}" y="30" width="${Math.max(0, right - left)}" height="206" fill="transparent"/><g class="chart-detail" pointer-events="none" aria-hidden="true"><line x1="${px}" x2="${px}" y1="30" y2="236" stroke="#71847b" stroke-dasharray="4 4"/>`;
    for (const [key, color] of sets) {
      if (Number.isFinite(point.m?.[key])) svg += `<circle cx="${px}" cy="${y(point.m[key])}" r="4" fill="${color}" stroke="white" stroke-width="1.5"/>`;
    }
    svg += `<g transform="translate(${tooltipX},38)"><rect width="320" height="142" rx="8" fill="#fff" stroke="#bacbc1"/><text x="14" y="23" font-size="13" font-weight="600" fill="#23322e">${escapeHtml(heading)}</text><text x="14" y="44" font-size="12" fill="#60706b">${timestamp}</text>`;
    labels.forEach((label, n) => { svg += `<text x="14" y="${72 + n * 26}" font-size="13" fill="${sets[n][1]}">${label}<tspan x="305" text-anchor="end" font-weight="600">${values[n]}</tspan></text>`; });
    svg += '</g></g></g>';
  }
  svg += `<text x="66" y="262" fill="#60706b" font-size="11">0 s</text><text x="800" y="262" fill="#60706b" font-size="11">${Math.round(duration / 1000)} s</text></svg>`;
  return svg + `<p class="legend">${t('悬停或使用 Tab 聚焦图表，查看采样时间（UTC）与内存数值。')}</p>` + t('<p class="legend">绿色 Total PSS · 棕色 Dalvik Heap Alloc · 蓝色 Graphics PSS。缺失样本会断线，不补零。</p>');
}

export function report(run, baseline = null, language = run.language || 'zh') {
  language = normalizeLanguage(language);
  const { t, tr } = translator(language);
  const mb = value => Number.isFinite(value) ? (value / 1024).toFixed(1) : t('缺失');
  const localizedScenarios = scenariosForRun(run).map(sc => localizeScenario(sc, language));
  const samples = run.samples || [], warnings = compatibility(run, baseline, language);
  const pids = [...new Map(samples.flatMap(s => s.processes || []).map(p => [p.pid + ':' + p.name, p])).values()];
  const valid = samples.filter(s => s.processes?.some(p => p.main && p.metrics)).length;
  const probeValues = (run.probes || []).map(x => x.javaHeapUsedKb).filter(Number.isFinite);
  const lines = [
    tr`# Android 内存验证报告 · ${md(run.name)}`, '',
    tr`- 轮次：${run.role === 'baseline' ? t('修复前 / 基线') : t('修复后')} · 第 ${run.repetition} 轮`,
    tr`- 开始：${run.startedAt}；结束：${run.endedAt || t('未正常结束')}；状态：${run.status}`,
    tr`- 设备：${md(run.device.manufacturer)} ${md(run.device.model)}；序列号 ${md(run.device.serial)}；Android ${md(run.device.android)} / SDK ${md(run.device.sdk)}；RAM ${mb(run.device.ramKb)} MiB`,
    tr`- App：${md(run.packageName)}；${md(run.device.app.versionName)} (${md(run.device.app.versionCode)})`,
    `- debuggable=${run.device.app.debuggable}；largeHeap=${run.device.app.largeHeap}`,
    tr`- 实际时长：${run.endedAt ? ((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000).toFixed(1) : t('未正常结束')} s`,
    tr`- 屏幕：${md(run.device.screen || t('未获取'))}`,
    tr`- 系统构建：${md(run.device.fingerprint || t('未获取'))}`,
    tr`- 系统堆配置：heapgrowthlimit=${md(run.device.heapGrowthLimitProperty || t('未获取'))}；heapsize=${md(run.device.heapSizeProperty || t('未获取'))}`,
    tr`- 请求采样间隔 ${run.intervalSeconds}s；采样 ${samples.length} 次；主进程有效 ${valid} 次；主进程缺失/采样失败 ${samples.length - valid} 次。每次实际耗时见 samples.csv。`,
    '', t('## 1. 结论与证据边界'), '',
    t('**本工具没有自动判定性能或功能通过。** 采样描述已观察到的内存变化；未出现 OOM 不等于没有泄漏或短时峰值。根因需要结合业务操作、分配调用栈和对象持有链分析。'), '',
    tr`- 与目标进程 PID 关联的疑似 OOM 日志：${run.oomSignals?.length || 0} 条；没有记录不代表没有崩溃（采样/日志可能缺失）。详见 raw/logcat.txt。`,
    tr`- 埋点 javaHeapUsedKb：${probeValues.length ? tr`最大 ${mb(Math.max(...probeValues))} MiB，${probeValues.length} 条` : t('未获取；不以 Java Heap PSS 代替') }。`,
    t('### 测试备注说明'), '',
    ...(notesForRun(run) ? notesForRun(run).split(/\r?\n/).map(line => '- ' + md(line)) : [t('未填写测试备注')]), '',
    t('### 自动采集覆盖情况'), '',
    t('| 数据 | 已获取 / 总样本 | 观察结果 |'), '|---|---:|---|',
    tr`| 系统可用 RAM | ${samples.filter(sample => Number.isFinite(sample.context?.availableKb)).length} / ${samples.length} | ${mb(Math.min(...samples.map(sample => sample.context?.availableKb).filter(Number.isFinite)))} MiB |`,
    tr`| 前台 App | ${samples.filter(sample => sample.context?.foregroundPackage).length} / ${samples.length} | ${md([...new Set(samples.map(sample => sample.context?.foregroundPackage).filter(Boolean))].join(', ') || t('未获取'))} |`,
    tr`| 屏幕旋转 | ${samples.filter(sample => sample.context?.rotation != null).length} / ${samples.length} | ${md([...new Set(samples.map(sample => sample.context?.rotation).filter(value => value != null))].join(', ') || t('未获取'))} |`, '',
    t('RAM 列为采样期间观察到的最低可用值。旋转值 0/1/2/3 对应相对自然方向的 0/90/180/270 度；不直接推断横竖屏。环境字段与进程内存按顺序读取，并非同一瞬间；详见 CSV 与 raw/*-context.json。'), '',
    t('无法通用自动识别账号、业务数据规模、缓存内容、源码 Commit、外部 Profiler/覆盖率工具状态或业务是否成功。未填写的业务信息为未确认，不作为通过依据。App 版本来自已安装包，不代替源码 Commit。'), '',
    t('## 2. 主进程内存指标'), '',
    t('| 指标 | 有效样本 | 首值 MiB | 末值 MiB | 峰值 MiB | 末减首 MiB |'), '|---|---:|---:|---:|---:|---:|',
    ...metrics.map(([key, label]) => { const s = stats(samples, key); return `| ${t(label)} | ${s.count} | ${mb(s.first)} | ${mb(s.last)} | ${mb(s.peak)} | ${mb(s.delta)} |`; }), '',
    t('## 3. 场景记录'), '',
    t('| 场景 | 人工结果 | 样本数 | Total PSS 末减首 MiB | Heap Alloc 峰值 MiB | 观察 |'), '|---|---|---:|---:|---:|---|',
    ...localizedScenarios.map(sc => { const s = stats(samples, 'totalPssKb', { scenario: sc.id }); const j = stats(samples, 'javaHeapAllocKb', { scenario: sc.id }); const result = run.results?.[sc.id]; return `| ${md(sc.title)} | ${md(t(result?.status || '未执行'))} | ${s.count} | ${mb(s.delta)} | ${mb(j.peak)} | ${md(result?.note || '')} |`; }), '',
    t('场景内首末差值受操作阶段与 GC 影响，不能自动解释为泄漏。反复进入同一场景时应结合检查点分析，不把合并差值当成单次操作成本。'), '',
    t('## 4. 检查点与操作'), '',
    t('| 时间 | 场景 | 事件 | 对应样本 | 主进程 PSS MiB | Heap Alloc MiB |'), '|---|---|---|---|---:|---:|',
    ...(run.events || []).map(e => { const s = samples.find(s => s.id === e.sampleId); const m = s?.processes?.find(p => p.main && p.metrics)?.metrics; return `| ${md(e.time)} | ${md(e.scenario)} | ${md(e.kind === 'system' ? t(e.label) : e.label)} | ${e.sampleId ?? t('无')} | ${mb(m?.totalPssKb)} | ${mb(m?.javaHeapAllocKb)} |`; }), '',
    t('## 5. 进程范围与附属进程'), '',
    t('仅按目标包名及「包名:后缀」关联进程。其他命名的 WebView/隔离进程不自动归属，因此这里不是所有 SDK 进程的完整内存清单。PID 改变会保留为独立进程记录。'), '',
    t('| PID | 名称 | 首次出现 | 最后出现 | PSS 峰值 MiB |'), '|---:|---|---|---|---:|',
    ...pids.map(p => { const matches = samples.filter(s => s.processes?.some(q => q.pid === p.pid && q.name === p.name)); const vals = matches.flatMap(s => s.processes.filter(q => q.pid === p.pid && q.name === p.name).map(q => q.metrics?.totalPssKb)).filter(Number.isFinite); return `| ${p.pid} | ${md(p.name)} | ${matches[0]?.startedAt || ''} | ${matches.at(-1)?.startedAt || ''} | ${mb(vals.length ? Math.max(...vals) : null)} |`; }), '',
    tr`相关进程 PSS 采样合计峰值：${mb(stats(samples, 'combinedPssKb', { aggregate: true }).peak)} MiB。只对当前轮内已识别且全部成功的进程求和；逐 PID 顺序采样并非同一时刻，耗时见原始记录；不跨会话拼接峰值。`, '',
    t('## 6. 基线比较'), '',
  ];
  if (baseline) {
    lines.push(tr`基线：${md(baseline.name)} (${baseline.id})；当前：${md(run.name)} (${run.id})。`, '',
      ...(warnings.length ? [t('**可比性提醒：**'), ...warnings.map(x => '- ' + md(x))] : [t('已获取的主要环境字段一致；账号数据内容和操作节奏仍需人工确认。')]), '',
      t('| 同名场景 | 基线 Heap Alloc 峰值 MiB | 当前峰值 MiB | 差值 MiB | 基线 PSS 峰值 MiB | 当前峰值 MiB |'), '|---|---:|---:|---:|---:|---:|',
      ...localizedScenarios.map(sc => { const a = stats(baseline.samples || [], 'javaHeapAllocKb', { scenario: sc.id }), b = stats(samples, 'javaHeapAllocKb', { scenario: sc.id }); return `| ${md(sc.title)} | ${mb(a.peak)} | ${mb(b.peak)} | ${mb(a.peak !== null && b.peak !== null ? b.peak - a.peak : null)} | ${mb(stats(baseline.samples || [], 'totalPssKb', { scenario: sc.id }).peak)} | ${mb(stats(samples, 'totalPssKb', { scenario: sc.id }).peak)} |`; }), '',
      t('这里只比较所选两个轮次，不构成三轮统计或显著性结论。建议每版至少三轮，按相同阶段分别对比。未运行场景显示缺失，不补零。'));
  } else lines.push(t('未选择已完成的基线轮次，未进行前后改善判断。请在历史记录中选择同条件的基线，再生成比较报告。'));
  lines.push('', t('## 7. 采集异常与限制'), '',
    ...(run.warnings?.length ? run.warnings.map(x => '- ' + md(t(x))) : [t('未记录到采集层异常；不表示应用无问题。')]), '',
    t('- 原始 adb meminfo/进程列表位于 raw/；samples.ndjson、samples.csv 保留每次采样及耗时。采样失败按缺失处理。'),
    t('- 数值单位来自 dumpsys 的 KiB（显示标签为 KB）；报告按 1024 换算 MiB。Java Heap PSS、Dalvik Heap Alloc、埋点 used 是不同指标。'),
    t('- 设备 dalvik.vm.heapgrowthlimit / heapsize 仅为系统配置属性，不是当前进程实测上限；不据此计算 OOM 百分比。'),
    t('- GC、短时峰值、断连和快于采样间隔的进程可能漏采。日志只收集指定标签，OOM 匹配依赖已观测 PID。'),
    t('- 日志中的 javaHeapUsedKb 仅在 OOM-BASELINE 埋点存在且 PID 与目标主进程匹配时采用；埋点 PSS 不用于分析。'),
    t('- 不主动执行 GC、heap dump、内存压力注入、安装/卸载、清除数据。Heap dump / allocation 诊断应单独进行。'),
    t('- 未执行 Android UI 自动化；翻页数量、后台初始化完成和功能正确性需人工确认。'),
    t('- Total PSS、RSS、托管堆和 Native/Graphics 是不同指标；不使用统一数值判断所有 App 是否会 OOM。'),
    t('- 原始数据可能包含设备序列号、包名、日志和数据库路径；输出只保存在本机，分享前请检查脱敏。'), '',
    t('## 8. 后续验证'), '',
    t('1. 在同设备、同数据和同构建配置下重复相同业务路径，建议每版至少三轮。'),
    t('2. 使用检查点比较相同操作阶段，并记录缓存、GC、前后台切换等影响。'),
    t('3. 如需定位根因，单独采集并手动使用 Profiler / Heap Dump，在备注记录工具、时机与证据路径。'),
    t('4. 结合业务正确性与诊断证据作出结论，不把单次内存增长直接判为泄漏。'), '');
  const markdown = lines.join('\n');
  // Render a deliberately small, escaped Markdown subset. No remote assets or executable Markdown.
  let htmlBody = '', inTable = false, inList = false;
  for (const line of lines) {
    const isTable = line.startsWith('|');
    if (!isTable && inTable) { htmlBody += '</tbody></table></div>'; inTable = false; }
    if (isTable) {
      if (/^\|[-:| ]+\|$/.test(line)) continue;
      if (!inTable) { htmlBody += '<div class="table-wrap"><table><tbody>'; inTable = true; }
      htmlBody += '<tr>' + line.slice(1, -1).split(/(?<!\\)\|/).map(c => `<td>${escapeHtml(c.trim().replaceAll('\\|', '|'))}</td>`).join('') + '</tr>'; continue;
    }
    if (line.startsWith('# ')) htmlBody += tr`<h1>${escapeHtml(line.slice(2))}</h1><p class="eyebrow">ANDROID MEMORY LAB · 本地采集报告</p>${chart(samples, language)}`;
    else if (line.startsWith('### ')) htmlBody += `<h3>${escapeHtml(line.slice(4))}</h3>`;
    else if (line.startsWith('## ')) htmlBody += `<h2>${escapeHtml(line.slice(3))}</h2>`;
    else if (line) htmlBody += `<p>${escapeHtml(line).replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')}</p>`;
  }
  if (inTable) htmlBody += '</tbody></table></div>';
  const html = tr`<!doctype html><html lang="${language === 'en' ? 'en' : 'zh-CN'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(run.name)} · 内存验证报告</title><style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#23322e;background:#f4f7f5;margin:0}main{max-width:1120px;margin:32px auto;padding:40px;background:white;border:1px solid #dce5df;border-radius:12px}h1{font-size:28px;line-height:1.3}h2{margin-top:36px;font-size:19px;border-top:1px solid #dce5df;padding-top:22px}.eyebrow,.legend{color:#66786f;font-size:12px}.table-wrap{overflow:auto}table{border-collapse:collapse;width:100%;font-size:12px}td{padding:10px;text-align:left;border-bottom:1px solid #e6ece8;overflow-wrap:anywhere}tr:first-child{font-weight:600;background:#f2f6f3}p{overflow-wrap:anywhere}svg{width:100%;height:auto}.chart-detail{display:none}.chart-sample:hover .chart-detail,.chart-sample:focus .chart-detail{display:block}.chart-sample{outline:none}.chart-hit{cursor:crosshair}@media print{.chart-detail{display:none!important}body{background:white}main{margin:0;border:0;padding:0}tr,svg{break-inside:avoid}}@media(max-width:600px){main{margin:0;padding:20px}h1{font-size:23px}}</style><main>${htmlBody}</main></html>`;
  return { markdown, html };
}

export function csv(samples) {
  const keys = metrics.map(([key]) => key);
  const fields = ['sampleId', 'startedAt', 'finishedAt', 'durationMs', 'scenario', 'pid', 'processName', 'main', ...keys, 'combinedPssKb', 'contextObservedAt', 'systemAvailableKb', 'foregroundPackage', 'rotation', 'error'];
  const quote = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  const rows = samples.flatMap(s => (s.processes?.length ? s.processes : [{ error: s.error || '没有目标进程' }]).map(p => [s.id, s.startedAt, s.finishedAt, s.durationMs, s.scenario, p.pid, p.name, p.main, ...keys.map(k => p.metrics?.[k]), s.combinedPssKb, s.context?.observedAt, s.context?.availableKb, s.context?.foregroundPackage, s.context?.rotation, p.error || s.error || '']));
  return '\ufeff' + [fields, ...rows].map(row => row.map(quote).join(',')).join('\n');
}
