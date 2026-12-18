import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, lstat, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../src/session.mjs';
import { startServer } from '../src/server.mjs';

const first = '2026-11-20T05-00-00-000Z-11111111';
const second = '2026-11-20T05-00-00-000Z-22222222';
async function fixture(root, id = first) {
  const dir = path.join(root, id);
  await mkdir(path.join(dir, 'raw'), { recursive: true });
  await writeFile(path.join(dir, 'run.json'), JSON.stringify({ id, status: 'completed', startedAt: '2026-11-20T05:00:00Z' }));
  for (const name of ['report.zh.html', 'report.en.html', 'samples.csv', 'export.json', 'raw/logcat.txt']) await writeFile(path.join(dir, name), 'test evidence');
  return dir;
}
async function temporary(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'memory-lab-delete-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('deletes only the selected run and its nested evidence', async t => {
  const root = await temporary(t), manager = new SessionManager(root);
  const dir = await fixture(root); await fixture(root, second);
  await writeFile(path.join(root, 'preferences.json'), '{"language":"en"}');
  assert.deepEqual(await manager.deleteRun(first), { id: first, deleted: true });
  await assert.rejects(lstat(dir), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(root, second, 'raw/logcat.txt'), 'utf8'), 'test evidence');
  assert.equal(await readFile(path.join(root, 'preferences.json'), 'utf8'), '{"language":"en"}');
  assert.deepEqual((await manager.list()).map(run => run.id), [second]);
});

test('protects an active run while allowing deletion of another history entry', async t => {
  const root = await temporary(t), manager = new SessionManager(root);
  const dir = await fixture(root); await fixture(root, second);
  manager.active = { id: first };
  await assert.rejects(manager.deleteRun(first), /正在采集/);
  assert((await lstat(dir)).isDirectory());
  await manager.deleteRun(second);
  assert.equal(manager.active.id, first);
});

test('rejects invalid paths, symlink directories and mismatched metadata', async t => {
  const root = await temporary(t), manager = new SessionManager(path.join(root, 'runs'));
  await mkdir(manager.root);
  const outside = path.join(root, 'outside'); await mkdir(outside); await writeFile(path.join(outside, 'keep.txt'), 'keep');
  for (const id of ['../outside', '', undefined, '/tmp', first + '/..']) await assert.rejects(manager.deleteRun(id), /无效轮次/);
  await symlink(outside, manager.dir(first));
  await assert.rejects(manager.deleteRun(first), /目录无效/);
  assert.equal(await readFile(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
  await fixture(manager.root, second);
  await writeFile(path.join(manager.dir(second), 'run.json'), JSON.stringify({ id: first }));
  await assert.rejects(manager.deleteRun(second), /记录不匹配/);
  assert((await lstat(manager.dir(second))).isDirectory());
});

test('HTTP deletion requires confirmation, blocks active deletion and removes artifact access', async t => {
  const root = await temporary(t); await fixture(root); await fixture(root, second);
  const service = await startServer({ port: 0, dataDir: root });
  t.after(async () => { service.manager.active = null; await service.close(); });
  const post = input => fetch(service.url + '/api/delete-run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  assert.equal((await post({ id: first })).status, 400);
  service.manager.active = { id: first };
  assert.equal((await post({ id: first, confirmed: true })).status, 400);
  service.manager.active = null;
  const response = await post({ id: first, confirmed: true });
  assert.equal(response.status, 200); assert.equal((await response.json()).deleted, true);
  assert.equal((await fetch(`${service.url}/artifacts/${first}/report.zh.html`)).status, 404);
  assert.equal((await post({ id: first, confirmed: true })).status, 404);
  const history = await (await fetch(service.url + '/api/runs')).json();
  assert.deepEqual(history.runs.map(run => run.id), [second]);
});
