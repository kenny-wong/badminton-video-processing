import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openDb } from '../lib/db.js';
import { importLatest, importPlayerTournaments, lastFetch, LATEST_KEY, resultsComplete } from '../lib/player-import.js';
import { saveTournament } from '../lib/tournaments.js';
import { parseMatches } from '../lib/schedule.js';
import { PAGE } from './fixtures/be-pages.js';

const PLAYER = '00000000-0000-0000-0000-0000000000aa';
const T1 = '11111111-1111-1111-1111-111111111111';
const T2 = '22222222-2222-2222-2222-222222222222';
const T3 = '33333333-3333-3333-3333-333333333333';
const BE = { [T1]: 'b997c3c5-38fb-4caf-a402-009664189ad6', [T2]: 'c997c3c5-38fb-4caf-a402-009664189ad6' };

// badminfo's player JSON, cut down: one upcoming tournament and two past ones (T3 has no BE page).
const playerJson = {
  name: 'Amy Lee',
  upcomingTournaments: [{ id: T2, name: 'Example Autumn Gold', startDate: '2026-11-21T00:00:00', endDate: '2026-11-22T00:00:00' }],
  competitionsWithRubbers: [
    { tournament: { id: T1, name: 'Example Junior Gold', startDate: '2026-10-24T00:00:00', endDate: '2026-10-24T00:00:00' }, rubbers: [] },
    { tournament: { id: T3, name: 'County League Night', startDate: '2026-09-01T00:00:00' }, rubbers: [] },
    { league: { name: 'A league' }, rubbers: [] },
  ],
};

function fakes() {
  const fetched = [];
  return {
    fetched,
    fetchJson: async (url) => (url.endsWith(PLAYER) ? { json: playerJson } : { error: 'notFound' }),
    fetchOne: async (link) => {
      const id = link.split('/').pop();
      fetched.push(id);
      if (!BE[id]) throw new Error('badminfo has no Badminton England link for this tournament');
      return id === T1
        ? { beId: BE[id], badminfoId: id, name: 'Example Junior Gold', start: '2026-10-24', end: '2026-10-24', matches: parseMatches(PAGE, '20261024') }
        : { beId: BE[id], badminfoId: id, name: 'Example Autumn Gold', start: '2026-11-21', end: '2026-11-22', matches: [] }; // upcoming: no draws yet
    },
  };
}

// The tests' "today" is fixed, so they say when the app last read each tournament: on its first day.
const readOnTheDay = (db) => db.prepare("UPDATE tournaments SET imported_at = start_date || 'T08:00:00Z'").run();

test('a player’s badminfo tournaments are imported once: ones already in the app are skipped, failures reported', async () => {
  const db = openDb();
  const f = fakes();
  // T1 was imported before, from its Badminton England link (no badminfo id yet).
  saveTournament(db, { beId: BE[T1], badminfoId: null, name: 'Example Junior Gold', start: '2026-10-24', end: '2026-10-24', matches: parseMatches(PAGE, '20261024') });

  const first = await importPlayerTournaments(db, PLAYER, f);
  assert.equal(first.player, 'Amy Lee');
  assert.deepEqual(first.imported.map((t) => t.name), ['Example Junior Gold', 'Example Autumn Gold']);
  assert.deepEqual(first.skipped.map((t) => t.name), ['County League Night']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tournaments').get().n, 2, 'the BE-imported one merged, not doubled');
  assert.equal(db.prepare('SELECT badminfo_id FROM tournaments WHERE be_id = ?').get(BE[T1]).badminfo_id, T1);

  f.fetched.length = 0;
  const again = await importPlayerTournaments(db, PLAYER, f);
  assert.deepEqual(f.fetched, [T3], 'only the one not imported is tried again');
  assert.deepEqual([again.imported.length, again.already], [0, 2]);

  f.fetched.length = 0;
  readOnTheDay(db);
  const update = await importPlayerTournaments(db, PLAYER, { ...f, update: true, today: '2026-11-02' });
  assert.deepEqual(f.fetched.sort(), [T1, T2].sort(), 'update reads only the imported ones');
  assert.deepEqual([update.imported.length, update.already], [2, 1]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tournaments').get().n, 2);
});

test('an unknown player is an error, not an empty import', async () => {
  await assert.rejects(importPlayerTournaments(openDb(), '00000000-0000-0000-0000-0000000000bb', fakes()), /no player/);
});

test('updating leaves out a finished tournament that has every result already', async () => {
  const db = openDb();
  const f = fakes();
  await importPlayerTournaments(db, PLAYER, f);
  readOnTheDay(db);
  const t1 = db.prepare('SELECT id FROM tournaments WHERE badminfo_id = ?').get(T1).id;
  assert.equal(resultsComplete(db, T1), false, 'some of its matches have no result yet');
  // Every match of T1 gets a result: nothing more to fetch for it.
  db.prepare("UPDATE matches SET games = '[[21,10],[21,12]]', winner = 1 WHERE tournament_id = ?").run(t1);
  assert.equal(resultsComplete(db, T1, '2026-11-02'), true);
  assert.equal(resultsComplete(db, T1, '2026-10-24'), false, 'not while it is still on');
  f.fetched.length = 0;
  const update = await importPlayerTournaments(db, PLAYER, { ...f, update: true, today: '2026-11-02' });
  assert.deepEqual(f.fetched, [T2], 'only the tournament with results missing is fetched');
  assert.deepEqual([update.imported.length, update.complete, update.already], [1, 1, 1]);
});

test('an event with no matches at all, read after it ended, isn’t read again; one with results missing is until 3 days after it ended', async () => {
  const db = openDb();
  await importPlayerTournaments(db, PLAYER, fakes());
  db.prepare("UPDATE tournaments SET imported_at = '2026-10-25T08:00:00Z' WHERE badminfo_id = ?").run(T1);
  assert.equal(resultsComplete(db, T1, '2026-11-02'), false, 'some matches still have no result');
  // Read again 3 days after it ended: a match still without a result was never played (a walkover).
  db.prepare("UPDATE tournaments SET imported_at = '2026-10-27T08:00:00Z' WHERE badminfo_id = ?").run(T1);
  assert.equal(resultsComplete(db, T1, '2026-11-02'), true);
  db.prepare("UPDATE tournaments SET imported_at = '2026-10-25T08:00:00Z' WHERE badminfo_id = ?").run(T1);
  db.prepare('DELETE FROM matches WHERE tournament_id = (SELECT id FROM tournaments WHERE badminfo_id = ?)').run(T1); // a camp: no matches
  assert.equal(resultsComplete(db, T1, '2026-11-02'), true);
  db.prepare("UPDATE tournaments SET imported_at = '2026-10-24T08:00:00Z' WHERE badminfo_id = ?").run(T1); // read on the day: draws may still come
  assert.equal(resultsComplete(db, T1, '2026-11-02'), false);
});

// ---- importLatest: everyone on the Players list at once ----

const P2 = '00000000-0000-0000-0000-0000000000b2';
const P3 = '00000000-0000-0000-0000-0000000000b3';
const T4 = '44444444-4444-4444-4444-444444444444';
const T5 = '55555555-5555-5555-5555-555555555555';
const OLD = '66666666-6666-6666-6666-666666666666';
const tour = (id, name, start, end = start) => ({ tournament: { id, name, startDate: `${start}T00:00:00`, endDate: `${end}T00:00:00` }, rubbers: [] });
const DATES = { [T1]: ['2026-10-24'], [T2]: ['2026-11-21', '2026-11-22'], [T4]: ['2026-11-08'], [T5]: ['2026-10-20'], [OLD]: ['2026-08-01'] };

function latestFakes() {
  const fetched = [];
  const players = {
    [PLAYER]: { name: 'Amy Lee', upcomingTournaments: [{ id: T2, name: 'Example Autumn Gold', startDate: '2026-11-21T00:00:00', endDate: '2026-11-22T00:00:00' }],
      competitionsWithRubbers: [tour(T1, 'Example Junior Gold', '2026-10-24'), tour(T4, 'Example November Silver', '2026-11-08'), tour(OLD, 'Example Summer Bronze', '2026-08-01')] },
    [P2]: { name: 'Ben Ng', competitionsWithRubbers: [tour(T4, 'Example November Silver', '2026-11-08'), tour(T5, 'Example October Bronze', '2026-10-20')] },
  };
  return {
    fetched,
    fetchJson: async (url) => {
      const id = url.split('/').pop();
      return players[id] ? { json: players[id] } : { error: 'unavailable' };
    },
    fetchOne: async (link) => {
      const id = link.split('/').pop();
      fetched.push(id);
      const [start, end = start] = DATES[id];
      return { beId: `be-${id}`, badminfoId: id, name: `Tournament ${id.slice(0, 1)}`, start, end, matches: id === T1 ? parseMatches(PAGE, '20261024') : [] };
    },
  };
}

function listed(db) {
  const add = db.prepare('INSERT INTO favourites (name, player_id, starred, position) VALUES (?, ?, ?, ?)');
  add.run('Amy Lee', PLAYER, 1, 0);
  add.run('Ben Ng', P2, 0, 1); // on the list, not starred: still looked up
  add.run('Cara Fox', P3, 0, 2); // badminfo won't answer for her
  add.run('Dan Name Only', null, 0, 3); // no badminfo link: nothing to ask
}

test('getting the latest tournaments: new ones since the last fetch for everyone listed, each read once, unfinished ones updated', async () => {
  const db = openDb();
  listed(db);
  const f = latestFakes();
  // Already in the app, last read on 1 Nov: T1 finished with every result, T2 still to come.
  for (const id of [T1, T2]) saveTournament(db, await f.fetchOne(pageUrlOf(id)));
  db.prepare("UPDATE matches SET games = '[[21,10],[21,12]]', winner = 1").run();
  db.prepare("UPDATE tournaments SET imported_at = '2026-11-01T08:00:00Z'").run();
  f.fetched.length = 0;
  assert.deepEqual(lastFetch(db), { at: '2026-11-01T08:00:00Z', since: null }, 'before the first run: the newest import');

  const r = await importLatest(db, { ...f, today: '2026-11-15' });
  assert.equal(r.since, '2026-10-18', 'two weeks before the last fetch');
  assert.deepEqual(f.fetched, [T5, T4, T2], 'in date order; T1 finished, the August one before the last fetch');
  assert.deepEqual(r.imported.map((t) => [t.start, t.who]), [['2026-10-20', ['Ben Ng']], ['2026-11-08', ['Amy Lee', 'Ben Ng']]]);
  assert.deepEqual(r.updated.map((t) => t.start), ['2026-11-21']);
  assert.equal(r.complete, 1);
  assert.deepEqual(r.failedPlayers.map((p) => p.name), ['Cara Fox']);
  assert.equal(r.players, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tournaments').get().n, 4);

  const saved = lastFetch(db);
  assert.equal(saved.since, '2026-10-18');
  assert.ok(saved.at > '2026-11-01', 'the run is remembered');
  assert.ok(db.prepare('SELECT 1 FROM settings WHERE key = ?').get(LATEST_KEY));
});

test('the first fetch ever takes every tournament; no listed badminfo players or no answer at all is an error', async () => {
  const db = openDb();
  listed(db);
  const f = latestFakes();
  const r = await importLatest(db, { ...f, today: '2026-11-15' });
  assert.equal(r.since, null);
  assert.equal(r.imported.length, 5, 'the August one too: nothing was fetched before');

  await assert.rejects(importLatest(openDb(), f), /Players list/);
  const quiet = openDb();
  quiet.prepare("INSERT INTO favourites (name, player_id, starred) VALUES ('Cara Fox', ?, 1)").run(P3);
  await assert.rejects(importLatest(quiet, f), /couldn’t be reached/);
});

function pageUrlOf(id) {
  return `https://badminfo.com/Tournament/${id}`;
}
