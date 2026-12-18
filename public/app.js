import { genericScenarios, scenariosForRun, notesForRun } from './profiles.js';
import { translator, bindStaticTranslations, localizeScenario, normalizeLanguage } from './i18n.js';
let language = 'zh';
let { t, tr } = translator(language);
const applyStaticLanguage = bindStaticTranslations();
let currentView = 'capture', detectedDevices = [];
const $ = id => document.getElementById(id);
const h = v => String(v ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));
const mib = v => Number.isFinite(v) ? (v / 1024).toFixed(1) : '—';
let state = { active: null, scenarios: [] }, inspected = null, history = [], selectedScenario = 'G1', detailScenario = '', detailRun = '', scenarioListKey = '', loading = false;

async function api(route, input) {
  const headers = { 'X-Memory-Lab-Language': language };
  const res = await fetch('/api/' + route, input === undefined ? { headers } : { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || t('请求失败'));
  return value;
}
function notice(message, error = false) { $('notification').hidden = false; $('notification').textContent = message; $('notification').classList.toggle('error', error); }
async function task(fn) {
  if (loading) return;
  loading = true; $('language').disabled = true; document.body.style.cursor = 'progress';
  for (const el of document.querySelectorAll('button')) el.disabled = true;
  try { await fn(); } catch (e) { notice(t(e.message), true); }
  finally { loading = false; document.body.style.cursor = ''; for (const el of document.querySelectorAll('button')) el.disabled = false; syncDisabled(); }
}
function syncDisabled() {
  $('language').disabled = loading;
  $('start').disabled = Boolean(state.active) || !inspected?.app.installed || inspected.serial !== $('device').value || loading;
  $('device').disabled = Boolean(state.active); $('package').disabled = Boolean(state.active); $('inspect').disabled = Boolean(state.active) || loading;
}
async function refreshDevices() {
  const previous = $('device').value;
  try {
    const { devices } = await api('devices');
    detectedDevices = devices;
    $('device').innerHTML = t('<option value="">请选择设备</option>') + devices.map(d => `<option value="${h(d.serial)}" ${d.state !== 'device' ? 'disabled' : ''}>${h(d.model)} · ${h(d.serial)} · ${h(d.state)}</option>`).join('');
    const ready = devices.filter(d => d.state === 'device');
    if (devices.some(d => d.serial === previous && d.state === 'device')) $('device').value = previous;
    else if (ready.length === 1 && !state.active) $('device').value = ready[0].serial;
    if (state.active) $('device').value = state.active.device.serial;
    $('adb-status').textContent = tr`${ready.length} 台已授权 / ${devices.length} 台连接`;
    if (!devices.length) notice(t('未发现设备。请连接 USB、开启 USB 调试并解锁授权。'), true);
    else if (!ready.length) notice(t('设备未授权或离线：请解锁手机并允许 USB 调试；offline 请检查连接。'), true);
    else if (ready.length > 1 && !$('device').value) notice(t('检测到多台设备，请明确选择本轮使用的 serial。'));
    if ($('device').value && !state.active) await inspectDevice();
  } catch (e) { $('adb-status').textContent = t('ADB 不可用'); notice(t(e.message), true); }
  syncDisabled();
}
async function inspectDevice() {
  const serial = $('device').value; let pkg = $('package').value.trim(); inspected = null; syncDisabled();
  if (!serial) { $('device-info').textContent = t('请选择已授权的设备。'); return; }
  $('device-info').textContent = t('读取设备、系统和安装包信息中…');
  if (!pkg) {
    const foreground = await api(`foreground?serial=${encodeURIComponent(serial)}`);
    if (!foreground.packageName) { $('device-info').textContent = t('无法识别前台 App，请手动输入目标包名。'); return; }
    if ($('device').value !== serial || $('package').value.trim()) return;
    pkg = foreground.packageName; $('package').value = pkg;
    notice(t('已识别当前前台 App，请确认目标包名后开始采集。'));
  }
  const info = await api(`device?serial=${encodeURIComponent(serial)}&package=${encodeURIComponent(pkg)}`);
  if ($('device').value !== serial || $('package').value.trim() !== pkg) return;
  inspected = info; renderDevice(info); syncDisabled();
}
function renderDevice(info) {
  $('device-info').innerHTML = tr`<strong>${h(info.manufacturer)} ${h(info.model)}</strong><span>Android ${h(info.android)} / API ${h(info.sdk)}</span><span>RAM ${mib(info.ramKb / 1024)} GiB</span><span>${info.app.installed ? `App ${h(info.app.versionName)} (${h(info.app.versionCode)})` : t('未安装目标 App')}</span><span>${info.app.debuggable ? t('可调试') : t('非 debuggable')} · ${info.app.largeHeap ? 'largeHeap' : t('默认堆配置')}</span><span>${h(info.screen)}</span><span>前台：${h(info.foregroundPackage || t('未识别'))}</span><span>目标进程：${h(info.runningProcesses?.map(p => p.pid).join(', ') || t('未运行'))}</span>`;
}
function renderChart(run) {
  const samples = run.samples, points = samples.map(s => ({ t: Date.parse(s.startedAt), m: s.processes.find(p => p.main && p.metrics)?.metrics }));
  const keys = [['totalPssKb', '#167d69'], ['javaHeapAllocKb', '#93601a'], ['graphicsPssKb', '#5667aa']];
  const values = points.flatMap(p => keys.map(([k]) => p.m?.[k])).filter(Number.isFinite);
  if (!values.length) { $('chart').innerHTML = t('<div class="empty-state">正在等待目标进程的有效内存样本。<br>采集已开始，可点击向导中的「冷启动 App」。</div>'); return; }
  const start = points[0].t, duration = Math.max(1, points.at(-1).t - start), max = Math.max(...values, 1024) * 1.12;
  const x = t => 55 + (t - start) / duration * 1060, y = v => 190 - v / max * 160;
  let svg = t('<svg viewBox="0 0 1140 220" role="img" aria-label="内存时间线，单位 MiB">');
  for (let i = 0; i <= 4; i++) svg += `<line x1="55" x2="1115" y1="${y(max * i / 4)}" y2="${y(max * i / 4)}" stroke="#e9eeeb"/><text x="0" y="${y(max * i / 4) + 4}" fill="#8a988e" font-size="10">${mib(max * i / 4)}</text>`;
  for (const [key, color] of keys) {
    let path = '', connected = false;
    for (const p of points) {
      if (Number.isFinite(p.m?.[key])) { path += `${connected ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.m[key]).toFixed(1)} `; connected = true; } else connected = false;
    }
    svg += `<path d="${path}" fill="none" stroke="${color}" stroke-width="2"/>`;
    if (points.length === 1 && Number.isFinite(points[0].m?.[key])) svg += `<circle cx="${x(points[0].t)}" cy="${y(points[0].m[key])}" r="3" fill="${color}"/>`;
  }
  svg += `<text x="55" y="213" fill="#8a988e" font-size="10">${h(new Date(start).toLocaleTimeString(language === 'en' ? 'en-GB' : 'zh-CN'))}</text><text x="1040" y="213" fill="#8a988e" font-size="10">${h(new Date(points.at(-1).t).toLocaleTimeString(language === 'en' ? 'en-GB' : 'zh-CN'))}</text></svg>`;
  $('chart').innerHTML = svg;
}
function renderScenario(run, force = false) {
  const listKey = JSON.stringify([run.id, selectedScenario, run.currentScenario, run.results]);
  if (scenarioListKey !== listKey) {
    scenarioListKey = listKey;
    $('scenario-list').innerHTML = state.scenarios.map(original => { const s = localizeScenario(original, language); return `<button class="scenario-button ${selectedScenario === s.id ? 'selected' : ''}" data-scenario="${s.id}">${h(s.title)}<small>${h(run.results[s.id]?.status ? t(run.results[s.id].status) : (run.currentScenario === s.id ? t('当前采集中') : t('未记录')))}</small></button>`; }).join('');
  }
  if (!force && detailScenario === selectedScenario && detailRun === run.id) return;
  const sc = localizeScenario(state.scenarios.find(s => s.id === selectedScenario) || state.scenarios[0], language);
  detailScenario = sc.id; detailRun = run.id;
  const result = run.results[sc.id];
  $('scenario-detail').className = 'scenario-detail';
  $('scenario-detail').innerHTML = tr`<h3>${h(sc.title)}</h3><p>${h(sc.target)}</p><ol>${sc.steps.map(x => `<li>${h(x)}</li>`).join('')}</ol><p class="tip">${h(sc.tip)}</p><div class="scenario-controls"><button class="button primary" id="enter-scenario">开始此场景</button>${sc.restart || sc.id === 'A1' ? t('<button class="button secondary" id="restart-app">冷启动 App</button>') : ''}</div><div class="scenario-result"><label class="field">人工验证结果<select id="result-status">${['未执行', '通过', '失败', '跳过'].map(v => `<option value="${v}" ${result?.status === v ? 'selected' : ''}>${t(v)}</option>`).join('')}</select></label><label class="field">本场景观察<textarea id="result-note" rows="2" placeholder="填写实际观察；没有执行的步骤请明确写出。">${h(result?.note || '')}</textarea></label><button class="button secondary" id="save-result">保存结果与备注</button></div>`;
  $('enter-scenario').onclick = () => task(async () => { await saveNotes(); state.active = await api('scenario', { id: sc.id }); renderActive(); notice(tr`已进入 ${sc.title}，请按步骤操作设备。`); });
  if ($('restart-app')) $('restart-app').onclick = () => task(async () => {
    if (!confirm(t('将强制停止并重新启动当前设备上的目标 App。不会清除数据。请先保存正在进行的阅读操作。是否继续？'))) return;
    state.active = await api('action', { action: 'restart' }); renderActive(); notice(t('已执行冷启动。请人工确认目标页面可操作后记录检查点。'));
  });
  $('save-result').onclick = () => task(async () => { state.active = await api('result', { scenario: sc.id, status: $('result-status').value, note: $('result-note').value, notes: $('notes').value }); renderActive(); notice(t('人工结果已保存；不代表工具自动验证通过。')); });
}
async function saveNotes() {
  const run = state.active;
  if (!run) return;
  const visible = detailRun === run.id && $('result-status') && $('result-note');
  const scenario = visible ? detailScenario : run.currentScenario;
  const result = run.results[scenario];
  state.active = await api('result', { scenario, status: visible ? $('result-status').value : result?.status || '未执行', note: visible ? $('result-note').value : result?.note || '', notes: $('notes').value });
}
function renderActive() {
  const run = state.active;
  $('live-panel').hidden = !run; document.querySelector('.setup-panel').classList.toggle('compact', Boolean(run));
  $('run-badge').textContent = run ? t('采集中 · ') + run.currentScenario : t('未开始采集'); $('run-badge').classList.toggle('live', Boolean(run)); syncDisabled();
  if (!run) return;
  renderWorkflow();
  if (detailRun !== run.id) { $('notes').value = run.notes || ''; selectedScenario = run.currentScenario; }
  renderDevice(run.device);
  const seconds = Math.floor((Date.now() - Date.parse(run.startedAt)) / 1000);
  $('elapsed').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('live-context').textContent = tr`${run.name} · ${run.role === 'baseline' ? t('基线') : t('修复后')} · 第 ${run.repetition} 轮 · ${run.device.model} · ${run.packageName}`;
  const last = run.samples.at(-1), main = last?.processes.find(p => p.main && p.metrics)?.metrics;
  const definitions = [['totalPssKb', t('主进程 Total PSS'), t('整个进程的 PSS 记账')], ['javaHeapAllocKb', 'Dalvik Heap Alloc', t('托管堆 Alloc；不同于 PSS')], ['nativePssKb', 'Native Heap PSS', t('Native Heap 行的 PSS')], ['graphicsPssKb', 'Graphics PSS', t('App Summary；不与 GL 重复相加')]];
  $('metrics').innerHTML = definitions.map(([key, title, note]) => `<div class="metric"><div class="metric-label">${title}</div><div class="metric-value">${mib(main?.[key])}<small>MiB</small></div><div class="metric-note">${note}</div></div>`).join('');
  renderChart(run);
  $('chart-meta').innerHTML = tr`<span>累计 ${run.totalSampleCount ?? run.samples.length} 次采样 · 请求间隔 ${run.intervalSeconds}s · 图中最多显示最近 1800 点</span><span>最近一次耗时 ${last?.durationMs ?? 0} ms</span>`;
  $('combined').textContent = tr`相关进程合计 ${mib(last?.combinedPssKb)} MiB`;
  $('processes').innerHTML = last?.processes?.length ? last.processes.map(p => `<tr><td class="process-name">${h(p.name)}<br><span class="muted">PID ${p.pid}${p.main ? t(' · 主进程') : t(' · 附属进程')}</span></td><td>${mib(p.metrics?.totalPssKb)} MiB</td><td>${mib(p.metrics?.javaHeapAllocKb)} MiB</td><td>${mib(p.metrics?.nativePssKb)} MiB</td><td class="${p.error ? 'error-text' : ''}">${h(p.error ? t(p.error) : t('已采集'))}</td></tr>`).join('') : `<tr><td colspan="5">${h(last?.error ? t(last.error) : t('等待采样'))}</td></tr>`;
  $('events').innerHTML = [...run.events].reverse().slice(0, 40).map(e => `<div class="event"><time>${h(new Date(e.time).toLocaleTimeString(language === 'en' ? 'en-GB' : 'zh-CN'))} · ${h(e.scenario)} · #${e.sampleId ?? '—'}</time><p>${h(e.kind === 'system' ? t(e.label) : e.label)}</p></div>`).join('');
  $('warnings').innerHTML = [...run.warnings.slice(-4), ...(last?.error ? [last.error] : []), ...(run.oomSignals.length ? [tr`发现 ${run.oomSignals.length} 条与已观察 PID 关联的疑似 OOM 日志，请检查原始日志。`] : [])].map(w => `<div class="warning">${h(t(w))}</div>`).join('');
  renderScenario(run);
}
function closeExportMenus() {
  for (const menu of document.querySelectorAll('.export-menu')) menu.hidden = true;
  for (const toggle of document.querySelectorAll('[data-export-menu]')) toggle.setAttribute('aria-expanded', 'false');
}
function exportControls(run) {
  if (['running', 'stopping'].includes(run.status)) return tr`<button class="button secondary" data-folder="${h(run.id)}">输出目录</button>`;
  const item = (format, label) => `<button type="button" role="menuitem" data-export="${h(run.id)}" data-format="${format}">${h(t(label))}</button>`;
  return tr`<div class="export-split"><button type="button" class="button primary export-default" data-export="${h(run.id)}" data-format="en-html">导出英文 HTML</button><button type="button" class="button primary export-toggle" data-export-menu="${h(run.id)}" aria-label="更多导出与操作" aria-haspopup="menu" aria-expanded="false" aria-controls="export-menu-${h(run.id)}">▾</button><div class="export-menu" role="menu" id="export-menu-${h(run.id)}" hidden>
    ${item('en-html', '英文 HTML')}${item('zh-html', '中文 HTML')}${item('en-md', '英文 Markdown')}${item('zh-md', '中文 Markdown')}${item('both-zip', '中英文报告包（ZIP）')}
    <div role="separator"></div>${item('csv', '内存采样（CSV）')}${item('json', '完整数据（JSON）')}
    <div role="separator"></div><button type="button" role="menuitem" data-folder="${h(run.id)}">打开输出目录</button><button type="button" role="menuitem" class="delete-menu-item" data-delete="${h(run.id)}">删除记录</button>
  </div></div>`;
}
async function downloadExport(id, format) {
  const formats = { 'en-html': ['en', 'html'], 'zh-html': ['zh', 'html'], 'en-md': ['en', 'md'], 'zh-md': ['zh', 'md'], 'both-zip': ['both', 'zip'] };
  let file;
  if (format === 'csv' || format === 'json') file = format === 'csv' ? 'samples.csv' : 'export.json';
  else {
    const [selectedLanguage, extension] = formats[format];
    const selectedBaseline = $('baseline').value;
    const result = await api('export', { id, baselineId: selectedBaseline && selectedBaseline !== id ? selectedBaseline : null, language: selectedLanguage });
    file = extension === 'zip' ? result.bundle : `${result.reports[0].prefix}.${extension}`;
  }
  const link = document.createElement('a');
  link.href = `/artifacts/${encodeURIComponent(id)}/${file}?download=1`;
  link.download = file;
  document.body.append(link); link.click(); link.remove();
  notice(tr`已准备导出：${file}`);
}
document.addEventListener('click', event => { if (!event.target.closest('.export-split')) closeExportMenus(); });
document.addEventListener('keydown', event => {
  const menu = event.target.closest('.export-menu');
  if (event.key === 'Escape') {
    const owner = event.target.closest('.export-split'); closeExportMenus(); owner?.querySelector('[data-export-menu]')?.focus();
  } else if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const items = [...menu.querySelectorAll('button')], index = items.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  }
});
async function loadHistory() {
  history = (await api('runs')).runs;
  const selected = $('baseline').value;
  $('baseline').innerHTML = t('<option value="">不对比，仅生成单轮报告</option>') + history.filter(r => r.role === 'baseline' && r.status === 'completed').map(r => tr`<option value="${h(r.id)}">${h(r.name)} · 第${r.repetition}轮 · ${h(r.device.model)} · ${h(new Date(r.startedAt).toLocaleString(language === 'en' ? 'en-GB' : 'zh-CN'))}</option>`).join('');
  $('baseline').value = [...$('baseline').options].some(option => option.value === selected) ? selected : '';
  $('history-list').innerHTML = history.length ? history.map(r => tr`<article class="history-row"><div><h3>${h(r.name)} <span class="badge">${r.role === 'baseline' ? t('基线') : t('修复后')} · 第${r.repetition}轮</span></h3><p>${h(new Date(r.startedAt).toLocaleString(language === 'en' ? 'en-GB' : 'zh-CN'))} · ${h(r.device.model)} · ${h(r.device.app.versionName)} · ${h(t(r.status))}</p><p class="history-metrics">${r.summary?.sampleCount ?? 0} samples / Heap Alloc peak ${mib(r.summary?.peakHeapAllocKb)} MiB / PSS peak ${mib(r.summary?.peakPssKb)} MiB</p><p>${h(notesForRun(r) || t('未填写测试备注'))}</p></div><div class="history-actions">${exportControls(r)}</div></article>`).join('') : t('<div class="empty-state">还没有轮次记录。<br>完成一次采集后，HTML、Markdown 和原始数据会保存在本机。</div>');
  for (const button of document.querySelectorAll('[data-export-menu]')) button.onclick = () => {
    const menu = document.getElementById(button.getAttribute('aria-controls')), open = menu.hidden;
    closeExportMenus(); menu.hidden = !open; button.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('button')?.focus();
  };
  for (const button of document.querySelectorAll('[data-export]')) button.onclick = () => {
    closeExportMenus();
    task(() => downloadExport(button.dataset.export, button.dataset.format));
  };
  for (const button of document.querySelectorAll('[data-delete]')) button.onclick = () => task(async () => {
    closeExportMenus();
    const run = history.find(item => item.id === button.dataset.delete);
    if (!run || !confirm(tr`确定永久删除「${run.name}」？\n将删除本轮记录、中英文报告、CSV/JSON、原始内存数据和日志，无法撤销。已另存的副本与其他轮次的对比报告会保留。`)) return;
    await api('delete-run', { id: run.id, confirmed: true });
    await loadHistory();
    notice(tr`已删除记录：${run.name}`);
  });
  for (const button of document.querySelectorAll('[data-folder]')) button.onclick = () => task(async () => { closeExportMenus(); const r = await api('open-folder', { id: button.dataset.folder }); notice(t('输出目录：') + r.path); });
}
function switchView(name) {
  currentView = name;
  for (const view of ['capture', 'history', 'guide']) $(view + '-view').hidden = view !== name;
  for (const button of document.querySelectorAll('[data-view]')) button.classList.toggle('selected', button.dataset.view === name);
  $('page-title').textContent = { capture: t('把内存变化，留成证据。'), history: t('让前后对比，有据可查。'), guide: t('明确测量口径，再判断改善。') }[name];
  if (name === 'history') task(loadHistory);
}
for (const button of document.querySelectorAll('[data-view]')) button.onclick = () => switchView(button.dataset.view);
$('refresh').onclick = () => task(refreshDevices); $('inspect').onclick = () => task(inspectDevice);
$('device').onchange = () => task(inspectDevice);
$('package').oninput = () => { inspected = null; syncDisabled(); };
$('session-form').onsubmit = event => { event.preventDefault(); task(async () => {
  const input = Object.fromEntries(['name', 'role', 'repetition', 'intervalSeconds'].map(key => [key, $(key).value]));
  state.active = await api('start', { ...input, notes: $('test-notes').value, serial: $('device').value, packageName: $('package').value.trim() });
  detailRun = ''; renderActive(); notice(t('采集已开始，尚未停止或启动 App。请按照右侧向导执行。'));
}); };
$('scenario-list').onclick = event => { const button = event.target.closest('[data-scenario]'); if (!button || loading) return; task(async () => { await saveNotes(); selectedScenario = button.dataset.scenario; renderScenario(state.active); }); };
$('checkpoint').onclick = () => task(async () => { await saveNotes(); state.active = await api('checkpoint', { label: $('checkpoint-label').value }); $('checkpoint-label').value = ''; renderActive(); notice(t('检查点已保存。')); });
$('stop').onclick = () => task(async () => {
  if (!confirm(t('结束当前轮次并生成报告？只停止采集，不会关闭设备上的 App。'))) return;
  await saveNotes();
  const result = await api('stop', { notes: $('notes').value }); state.active = null; renderActive();
  notice(t('报告已生成：') + result.outputPath); switchView('history'); await loadHistory();
});
$('refresh-history').onclick = () => task(loadHistory);
async function poll() {
  try {
    if (!loading) {
      const next = await api('status'); state = next;
      state.scenarios = state.active ? scenariosForRun(state.active) : genericScenarios;
      $('connection-dot').classList.add('ok'); $('connection-status').textContent = t('本地服务已连接');
      $('data-path').textContent = next.dataDir;
      if (next.adbError) notice(next.adbError, true);
      renderActive();
    }
  } catch (e) { $('connection-dot').classList.remove('ok'); $('connection-status').textContent = t('本地服务未连接'); }
  setTimeout(poll, 2000);
}
async function setLanguage(nextLanguage, persist = true) {
  const next = normalizeLanguage(nextLanguage);
  if (persist) await api('preferences', { language: next });
  const draft = $('result-status') ? { scenario: detailScenario, status: $('result-status').value, note: $('result-note').value } : null;
  const oldDefault = t('Android 内存验证');
  language = next;
  ({ t, tr } = translator(language));
  applyStaticLanguage(language);
  renderWorkflow();
  $('language').value = language;
  const emptyDevice = $('device').querySelector('option[value=""]');
  if (emptyDevice) emptyDevice.textContent = t('请选择设备');
  if (detectedDevices.length) $('adb-status').textContent = tr`${detectedDevices.filter(d => d.state === 'device').length} 台已授权 / ${detectedDevices.length} 台连接`;
  $('connection-status').textContent = t($('connection-dot').classList.contains('ok') ? '本地服务已连接' : '本地服务未连接');
  if ($('name').value === oldDefault) $('name').value = t('Android 内存验证');
  scenarioListKey = '';
  if (state.active) {
    renderActive(); renderScenario(state.active, true);
    if (draft && draft.scenario === detailScenario) { $('result-status').value = draft.status; $('result-note').value = draft.note; }
  } else if (inspected) renderDevice(inspected);
  const titles = { capture: '把内存变化，留成证据。', history: '让前后对比，有据可查。', guide: '明确测量口径，再判断改善。' };
  $('page-title').textContent = t(titles[currentView]);
  if (currentView === 'history') await loadHistory();
  // A completed notification may contain user paths; do not translate interpolated values.
  $('notification').hidden = true;
  window.webkit?.messageHandlers?.language?.postMessage(language);
  window.memoryLabNative?.setLanguage?.(language);
}

function renderWorkflow() {
  state.scenarios = state.active ? scenariosForRun(state.active) : genericScenarios;
}

$('language').onchange = () => task(async () => {
  const previous = language;
  try { await setLanguage($('language').value); }
  catch (error) { $('language').value = previous; throw error; }
});
const preferences = await api('preferences');
await setLanguage(preferences.language, false);
await poll();
await task(refreshDevices);
