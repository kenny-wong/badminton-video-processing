import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadTarget } from '../lib/downloads.js';
import { cleanSettings } from '../lib/settings.js';

test('where a download goes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bv-down-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const set = { downloadFolder: join(dir, 'new'), downloadAsk: false };

  assert.deepEqual(downloadTarget({ downloadFolder: '', downloadAsk: false }, 'a.mp4'), { ask: true, path: null });
  assert.deepEqual(downloadTarget(set, 'a.mp4'), { ask: false, path: join(dir, 'new', 'a.mp4') });
  assert.ok(statSync(join(dir, 'new')).isDirectory());

  // nothing is overwritten: neither a file there nor one still being written
  writeFileSync(join(dir, 'new', 'a.mp4'), 'x');
  const taken = new Set([join(dir, 'new', 'a (2).mp4').toLowerCase()]);
  assert.equal(downloadTarget(set, 'a.mp4', taken).path, join(dir, 'new', 'a (3).mp4'));

  assert.deepEqual(downloadTarget({ ...set, downloadAsk: true }, 'a.mp4'), { ask: true, path: join(dir, 'new', 'a.mp4') });
  // a folder that can't be made (here: under a file) asks instead
  assert.deepEqual(downloadTarget({ downloadFolder: join(dir, 'new', 'a.mp4', 'x') }, 'b.mp4'), { ask: true, path: null });
});

test('download settings', () => {
  const saved = cleanSettings({ downloadFolder: '  D:\\Saved  ', downloadAsk: true });
  assert.equal(saved.downloadFolder, 'D:\\Saved');
  assert.equal(saved.downloadAsk, true);
  assert.equal(cleanSettings({}, saved).downloadFolder, 'D:\\Saved');
  assert.equal(cleanSettings({ downloadFolder: '' }, saved).downloadFolder, '');
});
