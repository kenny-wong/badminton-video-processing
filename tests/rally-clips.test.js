import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openDb } from '../lib/db.js';
import { saveTournament } from '../lib/tournaments.js';
import { parseMatches } from '../lib/schedule.js';
import { gameRow } from '../lib/tagging.js';
import { loadMatch } from '../lib/pipeline.js';
import { readSettings } from '../lib/settings.js';
import { clipFile, clipFolder } from '../lib/naming.js';
import { clipInFolder, renderedFiles } from '../lib/rendered.js';
import { favouriteRallies, renderFavouriteClips } from '../lib/clip.js';
import { PAGE } from './fixtures/be-pages.js';

function setUp() {
  const db = openDb();
  const tid = saveTournament(db, { beId: 'b997c3c5-38fb-4caf-a402-009664189ad6', badminfoId: null, name: 'Example', start: '2026-10-24', end: '2026-10-24', matches: parseMatches(PAGE, '20261024') });
  const id = db.prepare('SELECT id FROM matches WHERE tournament_id = ? ORDER BY id LIMIT 1').get(tid).id;
  return { db, id };
}

const addGame = (db, id, game, rallies, { missing = 0 } = {}) => {
  const unit = gameRow(db, id, game);
  db.prepare('UPDATE matches SET rallies = ? WHERE id = ?').run(JSON.stringify(rallies), unit);
  db.prepare("INSERT INTO videos (path, size, modified_at, match_id, missing) VALUES (?, 1, 'x', ?, ?)").run(`C:/v/${unit}.mp4`, unit, missing);
  return unit;
};

const rally = (start, fav) => ({ start, end: start + 5, winner: 'a', ...(fav ? { fav: true } : {}) });

test('a match’s clips share one folder, the game and rally in the file name', () => {
  const { db, id } = setUp();
  const whole = loadMatch(db, id);
  const game2 = loadMatch(db, gameRow(db, id, 2));
  assert.deepEqual(clipFolder(game2), clipFolder(whole));
  assert.equal(clipFolder(whole)[2], 'Clips');
  assert.ok(!clipFolder(game2)[3].includes('Game'));
  assert.equal(clipFile(0, 5), 'Rally 05.mp4');
  assert.equal(clipFile(2, 12, true), 'Game 2 - Rally 12 (upright).mp4');
  assert.deepEqual(clipInFolder('Game 2 - Rally 12 (upright).mp4', 2), { rally: 12, upright: true });
  assert.deepEqual(clipInFolder('Rally 05.mp4', 0), { rally: 5, upright: false });
  assert.equal(clipInFolder('Game 2 - Rally 05.mp4', 1), null);
  assert.equal(clipInFolder('Game 2 - Rally 05.mp4', 0), null);
  assert.equal(clipInFolder('Rally 05.txt', 0), null);
});

test('each game lists its own clips from the match folder', () => {
  const { db, id } = setUp();
  const out = mkdtempSync(join(tmpdir(), 'rally-clips-'));
  const settings = { ...readSettings(db), outputFolder: out };
  const one = gameRow(db, id, 1);
  const folder = join(out, ...clipFolder(loadMatch(db, id)));
  mkdirSync(folder, { recursive: true });
  for (const f of ['Game 1 - Rally 03.mp4', 'Game 2 - Rally 04.mp4']) writeFileSync(join(folder, f), 'c');
  const files = renderedFiles(loadMatch(db, one), settings);
  assert.deepEqual(files.map((f) => [f.key, f.label]), [['clip:Game 1 - Rally 03.mp4', 'Rally 3 clip']]);
});

test('all ★ rallies: every game of the match, from any of its games, leaving out videos that are gone', async () => {
  const { db, id } = setUp();
  const g1 = addGame(db, id, 1, [rally(0), rally(10, true), rally(20, true)]);
  const g2 = addGame(db, id, 2, [rally(0, true)]);
  addGame(db, id, 3, [rally(0, true)], { missing: 1 });
  const want = [[g1, 1, true], [g1, 2, true], [g2, 0, true]];
  assert.deepEqual(favouriteRallies(db, g2).slice(0, 3).map((r) => [r.id, r.index, r.ready]), want);
  assert.deepEqual(favouriteRallies(db, id), favouriteRallies(db, g1));
  assert.equal(favouriteRallies(db, g1).at(-1).ready, false);

  const made = [];
  const job = { progress: 0, message: '', log() {} };
  const result = await renderFavouriteClips(db, null, {}, g1, {
    upright: false, job,
    clip: async (_db, _tools, _settings, unit, opts) => {
      opts.job.progress = 0.5;
      opts.job.message = 'Cutting';
      made.push([unit, opts.index, opts.upright]);
      return { path: `clip${made.length}.mp4` };
    },
  });
  assert.deepEqual(made, [[g1, 1, false], [g1, 2, false], [g2, 0, false]]);
  assert.deepEqual(result, { clips: 3, games: 2, skipped: 1, path: 'clip1.mp4' });
  assert.equal(job.message, 'Clip 3 of 3: Cutting');
});

test('all ★ rallies with none marked, or stopped', async () => {
  const { db, id } = setUp();
  addGame(db, id, 1, [rally(0)]);
  const job = { progress: 0, message: '', log() {} };
  await assert.rejects(renderFavouriteClips(db, null, {}, id, { job }), /No ★ rallies/);
  addGame(db, id, 2, [rally(0, true)]);
  await assert.rejects(renderFavouriteClips(db, null, {}, id, { job, signal: AbortSignal.abort() }), { code: 'stopped' });
});
