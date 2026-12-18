export const genericScenarios = [
  { id: 'G1', title: '启动与空闲', target: '启动阶段峰值与空闲后的变化', steps: ['先开始采集，按需点击「冷启动 App」，或手动打开目标 App。', '到达可操作的首屏后记录「启动完成」检查点。', '保持页面空闲约 30 秒，再记录检查点；前后版本使用相同等待时间。', '记录是否卡顿、崩溃或出现异常界面。'], tip: '冷启动会强制停止并重新启动目标 App，不清除数据。启动完成由人工确认。', restart: true },
  { id: 'G2', title: '核心业务操作', target: '重复操作前后的内存变化', steps: ['选择要验证的业务路径，在开始前记录检查点。', '按固定步骤与次数执行操作，例如打开/关闭详情、滚动列表、播放/停止媒体。', '结束后记录检查点，并填写路径、次数和实际结果。', '重复执行时保持相同数据、操作顺序和停留时间。'], tip: '场景不假设具体 App 的页面。请用检查点和观察描述实际业务步骤。' },
  { id: 'G3', title: '前后台与恢复', target: '生命周期切换与状态恢复', steps: ['在目标页面记录切后台前检查点。', '手动按 Home 键进入后台，等待约 30 秒后返回 App。', '记录恢复后检查点，检查页面、登录状态和业务数据。', '按相同次数重复；实际等待时间及异常写入观察。'], tip: '本工具不自动切换前后台，也不保证后台进程一定被系统回收。' },
  { id: 'G4', title: '持续使用与重复进入', target: '持续增长趋势与退出后的回落', steps: ['明确本轮操作路径和目标时长，记录开始检查点。', '反复进入和退出相同业务页面，或持续使用目标功能。', '每隔相同时间记录检查点，并记录已执行次数。', '结束后回到初始页面，等待相同时间后记录最终检查点。'], tip: '内存没有立即回落不能单独证明泄漏，需要结合 GC、缓存策略和对象持有链分析。' },
];

export const profiles = { generic: genericScenarios };
// Runs saved without a profile (earliest versions) are shown with the generic scenarios.
export const profileForRun = run => run?.profile || 'generic';
export const scenariosForRun = run => run?.scenarioDefinitions || profiles[profileForRun(run)] || genericScenarios;

// Preserve previously entered metadata when showing a legacy run as one notes field.
export const notesForRun = run => [run.notes, run.dataset, ...(run.conditions || []).map(item => `${item.key} = ${item.value}`)].filter(Boolean).join('\n');
