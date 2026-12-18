import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adbCandidates } from '../src/adb.mjs';

test('Windows 候选路径使用 adb.exe 和反斜杠，ADB_PATH 优先', () => {
  const list = adbCandidates({
    platform: 'win32', home: 'C:\\Users\\qa',
    env: { ADB_PATH: 'D:\\tools\\adb.exe', ANDROID_HOME: 'D:\\sdk', LOCALAPPDATA: 'C:\\Users\\qa\\AppData\\Local' },
  });
  assert.equal(list[0], 'D:\\tools\\adb.exe');
  assert.ok(list.includes('D:\\sdk\\platform-tools\\adb.exe'));
  assert.ok(list.includes('C:\\Users\\qa\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe'));
  assert.ok(list.every(item => item.endsWith('.exe') && !item.includes('/')));
});

test('Windows 未设置 LOCALAPPDATA 时仍回退到用户目录下的默认 SDK，且不重复', () => {
  const list = adbCandidates({ platform: 'win32', home: 'C:\\Users\\qa', env: { LOCALAPPDATA: 'C:\\Users\\qa\\AppData\\Local' } });
  assert.deepEqual(list, ['C:\\Users\\qa\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe']);
});

test('macOS 保留 Android Studio 与 Homebrew 路径', () => {
  const list = adbCandidates({ platform: 'darwin', home: '/Users/qa', env: {} });
  assert.deepEqual(list, ['/Users/qa/Library/Android/sdk/platform-tools/adb', '/Users/qa/Android/Sdk/platform-tools/adb', '/opt/homebrew/bin/adb', '/usr/local/bin/adb']);
});

test('Linux 不包含 macOS 专属路径', () => {
  const list = adbCandidates({ platform: 'linux', home: '/home/qa', env: { ANDROID_SDK_ROOT: '/opt/sdk' } });
  assert.equal(list[0], '/opt/sdk/platform-tools/adb');
  assert.ok(!list.some(item => item.includes('Library')));
});
