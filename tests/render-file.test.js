import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { flushToDisk, keptRender } from '../lib/render-file.js';
import { matchFromRow } from '../lib/db.js';

function folders(t) {
  const output = mkdtempSync(join(tmpdir(), 'bv-render-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const dir = join(output, '2026', '2026-10-24 Example Junior Gold');
  mkdirSync(dir, { recursive: true });
  return { output, file: join(dir, '0900 XD U15 - Lee v Ho.mp4') };
}

test('a render counts while its file is there', (t) => {
  const { file } = folders(t);
  writeFileSync(file, 'video');
  assert.equal(keptRender(file), file);
  assert.equal(keptRender(null), null);
});

test('a lost or empty file is not rendered, even when its tournament folder went with it', (t) => {
  const { output, file } = folders(t);
  assert.equal(keptRender(file), null);
  writeFileSync(file, '');
  assert.equal(keptRender(file), null);
  rmSync(dirname(file), { recursive: true });
  assert.equal(keptRender(file), null);
});

test('with no year folder to be seen the render is kept', (t) => {
  const { output, file } = folders(t);
  rmSync(join(output, '2026'), { recursive: true }); // as an unplugged drive, perhaps with an empty output folder left on its letter
  assert.equal(keptRender(file), file);
});

test('a render on a drive that has another letter now is found, and a lost one is still told apart', (t) => {
  const { output } = folders(t); // stands for the drive as it is now
  const made = 'Q:\\Edited\\2026\\T\\match.mp4'; // the letter it had when rendered
  assert.equal(keptRender(made, [output]), made, 'nothing of it to be seen');
  mkdirSync(join(output, 'Edited', '2026', 'T'), { recursive: true });
  assert.equal(keptRender(made, [output]), null, 'its year folder is there, the file is not');
  const now = join(output, 'Edited', '2026', 'T', 'match.mp4');
  writeFileSync(now, 'video');
  assert.equal(keptRender(made, [output]), now);
});

test('a match row forgets a lost render and highlights, and has them again when the file is back', (t) => {
  const { file } = folders(t);
  const row = { output_path: file, highlights_path: file, rendered_at: '2026-10-24T10:00:00Z' };
  assert.deepEqual([matchFromRow(row).outputPath, matchFromRow(row).highlightsPath], [null, null]);
  writeFileSync(file, 'video');
  assert.deepEqual([matchFromRow(row).outputPath, matchFromRow(row).highlightsPath], [file, file]);
});

test('flushing leaves the file as it was', async (t) => {
  const { file } = folders(t);
  writeFileSync(file, 'video');
  await flushToDisk(file);
  assert.equal(readFileSync(file, 'utf8'), 'video');
});
