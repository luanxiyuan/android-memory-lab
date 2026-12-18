import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.mjs';

test('exports independent languages, downloadable HTML, bilingual archive and comparisons', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'memory-lab-export-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const currentId = '2026-11-20T05-00-00-000Z-33333333', baselineId = '2026-11-20T05-00-00-000Z-44444444';
  for (const id of [currentId, baselineId]) {
    const run = { id, name: 'Engineering export fixture', role: id === baselineId ? 'baseline' : 'patched', status: 'completed',
      language: 'zh', startedAt: '2026-11-20T05:00:00Z', endedAt: '2026-11-20T05:00:10Z', repetition: 1, intervalSeconds: 5,
      packageName: 'test.example', device: { serial: 'test', sdk: '33', app: { versionName: '1', versionCode: '1' } },
      warnings: [], results: {}, events: [], notes: '原文 notes <b>literal</b>', schemaVersion: 4 };
    await mkdir(path.join(root, id));
    await writeFile(path.join(root, id, 'run.json'), JSON.stringify(run));
    await writeFile(path.join(root, id, 'samples.ndjson'), '');
  }
  const service = await startServer({ port: 0, dataDir: root });
  t.after(() => service.close());
  const generate = async (language, baselineId = null) => {
    const response = await fetch(service.url + '/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: currentId, language, baselineId }) });
    assert.equal(response.status, 200); return response.json();
  };
  const artifacts = service.url + `/artifacts/${currentId}/`;
  const en = await generate('en'); assert.deepEqual(en.reports, [{ language: 'en', prefix: 'report.en' }]);
  const preview = await fetch(artifacts + 'report.en.html'); assert.equal(preview.headers.get('content-disposition'), null);
  const download = await fetch(artifacts + 'report.en.html?download=1');
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="report.en.html"');
  const body = await download.text(); assert(body.includes('lang="en"')); assert(body.includes('原文 notes &lt;b&gt;literal&lt;/b&gt;'));
  await generate('zh'); const chinese = await readFile(path.join(root, currentId, 'report.zh.html'), 'utf8');
  await generate('en'); assert.equal(await readFile(path.join(root, currentId, 'report.zh.html'), 'utf8'), chinese);
  const both = await generate('both'); assert.equal(both.bundle, 'report.bilingual.zip'); assert.equal(both.reports.length, 2);
  const archive = await fetch(artifacts + both.bundle + '?download=1');
  assert.equal(archive.status, 200); assert.equal(archive.headers.get('content-type'), 'application/zip');
  assert.equal(archive.headers.get('content-disposition'), 'attachment; filename="report.bilingual.zip"');
  const zip = Buffer.from(await archive.arrayBuffer()); assert.equal(zip.readUInt32LE(), 0x04034b50);
  for (const name of ['report.en.html', 'report.zh.html', 'report.en.md', 'report.zh.md']) assert(zip.includes(Buffer.from(name)));
  const comparison = await generate('both', baselineId); assert.equal(comparison.bundle, 'comparison.bilingual.zip');
  assert((await (await fetch(artifacts + 'comparison.en.html?download=1')).text()).includes('Baseline comparison'));
  for (const file of ['samples.csv', 'export.json']) assert.equal((await fetch(artifacts + file + '?download=1')).status, 200);
  assert.equal((await fetch(artifacts + 'report.other.zip')).status, 404);
});
