import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createApp } from '../server.js';
import { matchFromRow, openDb } from '../lib/db.js';
import { saveTournament } from '../lib/tournaments.js';
import { parseMatches } from '../lib/schedule.js';
import { PAGE } from './fixtures/be-pages.js';

async function withServer(fn, opts = {}) {
  const app = { db: openDb(), port: 0 };
  const server = createApp(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  app.port = server.address().port;
  const base = `http://127.0.0.1:${app.port}`;
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(base + path, { method, headers: { Origin: base }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    const tid = saveTournament(app.db, { beId: 'b997c3c5-38fb-4caf-a402-009664189ad6', badminfoId: null, name: 'Example', start: '2026-10-24', end: '2026-10-24', matches: parseMatches(PAGE, '20261024') });
    const ids = app.db.prepare('SELECT id FROM matches WHERE tournament_id = ? ORDER BY id').all(tid).map((r) => r.id);
    // Two games, so these tests can link a video to the whole match (a match of one game takes it as Game 1).
    if (opts.twoGames !== false) app.db.prepare(`UPDATE matches SET games = '[[21,13],[21,17]]' WHERE id = ?`).run(ids[0]);
    app.db.prepare(`INSERT INTO videos (path, size, modified_at, recorded_at, duration) VALUES ('C:/v/a.mp4', 1, 'x', '2026-10-24T08:20:00Z', 900), ('C:/v/b.mp4', 1, 'x', '2026-10-24T13:50:00Z', 900)`).run();
    await fn({ db: app.db, call, matches: ids, tid });
  } finally {
    server.close();
  }
}

const RALLIES = [{ start: 3, end: 9, winner: 'a', fav: true }, { start: 15, end: 22, winner: 'b' }];
const get = (db, id) => matchFromRow(db.prepare('SELECT * FROM matches WHERE id = ?').get(id));

test('unlinking clears the match, and the tagging follows the video to its next match', async () => {
  await withServer(async ({ db, call, matches: [wrong, right] }) => {
    await call(`/api/matches/${wrong}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${wrong}`, 'PUT', { rallies: RALLIES, startScore: { games: [], points: [2, 1] }, matchStart: 1, firstServer: 'b', youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ' });

    assert.equal((await call(`/api/matches/${wrong}/videos`, 'PUT', { videoIds: [] })).body.tagging, null);
    const cleared = get(db, wrong);
    assert.deepEqual([cleared.rallies, cleared.startScore, cleared.matchStart, cleared.youtubeUrl, cleared.firstServer], [[], null, null, null, 'a']);
    const t = await call('/api/tournaments/1');
    assert.equal(t.body.matches.find((m) => m.id === wrong).rallyCount, 0);

    const linked = await call(`/api/matches/${right}/videos`, 'PUT', { videoIds: [1] });
    assert.deepEqual(linked.body.tagging, { moved: true, rallies: 2 });
    const moved = get(db, right);
    assert.deepEqual(moved.rallies, RALLIES);
    assert.deepEqual([moved.startScore, moved.matchStart, moved.firstServer], [{ games: [], points: [2, 1] }, 1, 'b']);
    assert.equal(db.prepare('SELECT carried_tagging FROM videos WHERE id = 1').get().carried_tagging, null);
  });
});

test('linking a video straight from another match brings its tagging too', async () => {
  await withServer(async ({ db, call, matches: [first, second] }) => {
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES });
    const r = await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [1] });
    assert.deepEqual(r.body.tagging, { moved: true, rallies: 2 });
    assert.deepEqual([get(db, first).rallies.length, get(db, second).rallies.length], [0, 2]);
  });
});

test('team countries save with the scoreboard and follow the video with its tagging', async () => {
  await withServer(async ({ call, matches: [first, second] }) => {
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    const boardStyle = { preset: 'international', countries: ['DEN', 'ENG'] };
    const saved = await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES, boardStyle });
    assert.deepEqual(saved.body.boardStyle, boardStyle);
    assert.deepEqual(saved.body.board.countries, ['DEN', 'ENG']);
    const loaded = await call(`/api/matches/${first}`);
    assert.deepEqual(loaded.body.match.boardStyle, boardStyle);
    await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [1] });
    const moved = await call(`/api/matches/${second}`);
    assert.deepEqual(moved.body.match.boardStyle, boardStyle);
    assert.deepEqual(moved.body.board.countries, ['DEN', 'ENG']);
    assert.equal((await call(`/api/matches/${first}`)).body.match.boardStyle, null);
  });
});

test('the corner view is saved on its own, refused when it isn’t an area, and follows the video', async () => {
  await withServer(async ({ db, call, matches: [first, second] }) => {
    const inset = { x: 0.5, y: 0.25, w: 0.2, h: 0.2, size: 40, left: 0.1, top: 0.6 };
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES });
    const saved = await call(`/api/matches/${first}`, 'PUT', { inset });
    assert.deepEqual(saved.body.inset, inset);
    assert.equal(get(db, first).rallies.length, 2, 'the tagging stays');
    assert.equal((await call(`/api/matches/${first}`, 'PUT', { inset: { ...inset, x: 0.9 } })).status, 400);
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES }); // the editor's autosave leaves it alone
    assert.deepEqual(get(db, first).inset, inset);
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [] });
    assert.equal(get(db, first).inset, null);
    await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [1] });
    assert.deepEqual(get(db, second).inset, inset);
    await call(`/api/matches/${second}`, 'PUT', { inset: null });
    assert.equal(get(db, second).inset, null);
  });
});

test('a corner view and court marked before any rally follow the video too, and nothing else of the match does', async () => {
  await withServer(async ({ db, call, matches: [first, second] }) => {
    const inset = { x: 0.5, y: 0.25, w: 0.2, h: 0.2, size: 40, left: 0.1, top: 0.6 };
    const corners = [[0.1, 0.9], [0.9, 0.9], [0.7, 0.4], [0.3, 0.4]];
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${first}`, 'PUT', { inset, corners, firstServer: 'b' });
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [] });
    assert.equal(get(db, first).inset, null);
    const r = await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [1] });
    assert.equal(r.body.tagging, null, 'no tagging to speak of');
    assert.deepEqual([get(db, second).inset, get(db, second).corners, get(db, second).firstServer], [inset, corners, 'a']);
    assert.equal(db.prepare('SELECT carried_tagging FROM videos WHERE id = 1').get().carried_tagging, null);
    // A match with its own corner view keeps it.
    await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [] });
    await call(`/api/matches/${first}`, 'PUT', { inset: { ...inset, x: 0.2 } });
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    assert.deepEqual([get(db, first).inset.x, get(db, first).corners], [0.2, corners]);
  });
});

test('a match with its own tagging keeps it; the video holds on to the other', async () => {
  await withServer(async ({ db, call, matches: [first, second] }) => {
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES });
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [] });
    // Tagging left on a match with no video (from before tagging followed videos).
    db.prepare('UPDATE matches SET rallies = ? WHERE id = ?').run(JSON.stringify([{ start: 1, end: 2, winner: 'a' }]), second);
    const r = await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [1] });
    assert.deepEqual(r.body.tagging, { moved: false, rallies: 2 });
    assert.equal(get(db, second).rallies.length, 1);
    assert.match(db.prepare('SELECT carried_tagging FROM videos WHERE id = 1').get().carried_tagging, /"rallies"/);
  });
});

test('a match or game takes one video; linking another replaces it, which carries its tagging away', async () => {
  await withServer(async ({ db, call, matches: [first] }) => {
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES });
    const two = await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1, 2] });
    assert.equal(two.status, 400);
    assert.equal(two.body.error, 'oneVideo');
    const r = await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [2] });
    assert.equal(r.status, 200);
    assert.deepEqual(db.prepare('SELECT id FROM videos WHERE match_id = ?').all(first).map((v) => v.id), [2]);
    assert.equal(get(db, first).rallies.length, 0);
    assert.match(db.prepare('SELECT carried_tagging FROM videos WHERE id = 1').get().carried_tagging, /"rallies"/);
  });
});

test('unlink all clears a tournament’s links; each video takes its tagging', async () => {
  await withServer(async ({ db, call, matches: [first, second] }) => {
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES });
    await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [2] });
    const tid = db.prepare('SELECT tournament_id FROM matches WHERE id = ?').get(first).tournament_id;
    const r = await call(`/api/tournaments/${tid}/unlink-all`, 'POST');
    assert.deepEqual(r.body, { ok: true, unlinked: 2 });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM videos WHERE match_id IS NOT NULL').get().n, 0);
    assert.match(db.prepare('SELECT carried_tagging FROM videos WHERE id = 1').get().carried_tagging, /"rallies"/);
    assert.equal((await call('/api/tournaments/999/unlink-all', 'POST')).status, 404);
  });
});

test('tagging stranded on a match with no video can be brought over', async () => {
  await withServer(async ({ db, call, matches: [old, target, other] }) => {
    // Tagging left behind before tagging followed videos.
    db.prepare('UPDATE matches SET rallies = ? WHERE id = ?').run(JSON.stringify(RALLIES), old);
    await call(`/api/matches/${target}/videos`, 'PUT', { videoIds: [1] });
    const m = await call(`/api/matches/${target}`);
    assert.deepEqual(m.body.stranded.map((s) => [s.id, s.rallies]), [[old, 2]]);
    assert.equal((await call(`/api/matches/${target}/take-tagging`, 'POST', { from: other })).status, 404); // nothing there
    assert.equal((await call(`/api/matches/${target}/take-tagging`, 'POST', { from: old })).status, 200);
    assert.deepEqual([get(db, old).rallies.length, get(db, target).rallies.length], [0, 2]);
    // A match that has tagging asks before replacing it.
    db.prepare('UPDATE matches SET rallies = ? WHERE id = ?').run(JSON.stringify(RALLIES.slice(0, 1)), old);
    assert.equal((await call(`/api/matches/${target}/take-tagging`, 'POST', { from: old })).status, 409);
    assert.equal((await call(`/api/matches/${target}/take-tagging`, 'POST', { from: old, replace: true })).status, 200);
    assert.equal(get(db, target).rallies.length, 1);
  });
});

test('a comment is saved on its own, tagging untouched, and cleared with an empty one', async () => {
  await withServer(async ({ db, call, matches: [first] }) => {
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES });
    const r = await call(`/api/matches/${first}`, 'PUT', { comment: '  Hannah’s best game.\r\n' });
    assert.equal(r.body.comment, 'Hannah’s best game.');
    assert.equal(db.prepare('SELECT comment FROM matches WHERE id = ?').get(first).comment, 'Hannah’s best game.');
    assert.equal(get(db, first).rallies.length, 2);
    await call(`/api/matches/${first}`, 'PUT', { comment: '' });
    assert.equal(db.prepare('SELECT comment FROM matches WHERE id = ?').get(first).comment, null);
  });
});

test('a match and each of its games have their own star', async () => {
  await withServer(async ({ db, call, matches: [first] }) => {
    const r = await call(`/api/matches/${first}/favourite`, 'PUT', { favourite: true });
    assert.deepEqual(r.body, { ok: true, id: first, favourite: true });
    assert.equal(db.prepare('SELECT favourite FROM matches WHERE id = ?').get(first).favourite, 1);
    // A game's row, made when a video is linked to it, is starred on its own.
    await call(`/api/matches/${first}/games/1/videos`, 'PUT', { videoIds: [1] });
    const game = db.prepare('SELECT id FROM matches WHERE parent_id = ? AND game = 1').get(first).id;
    const star = (id) => db.prepare('SELECT favourite FROM matches WHERE id = ?').get(id).favourite;
    const on = await call(`/api/matches/${game}/favourite`, 'PUT', { favourite: true });
    assert.equal(on.body.id, game);
    await call(`/api/matches/${first}/favourite`, 'PUT', { favourite: false });
    assert.deepEqual([star(first), star(game)], [null, 1]);
    // The editor of the game still shows the match's own star, and the tournament page the game's.
    assert.equal((await call(`/api/matches/${game}`)).body.starredMatch, false);
    const tid = db.prepare('SELECT tournament_id FROM matches WHERE id = ?').get(game).tournament_id;
    const listed = (await call(`/api/tournaments/${tid}`)).body.matches.find((m) => m.id === first);
    assert.deepEqual([listed.favourite, listed.units[0].favourite], [false, true]);
    await call(`/api/matches/${game}/favourite`, 'PUT', { favourite: false });
    assert.equal(star(game), null);
    assert.equal((await call(`/api/matches/${first}/favourite`, 'PUT', { favourite: 'yes' })).status, 400);
  });
});

test('the Players list order is saved by PUT /api/favourites/order', async () => {
  await withServer(async ({ db, call }) => {
    const add = db.prepare('INSERT INTO favourites (name, starred) VALUES (?, 1)');
    const [a, b] = ['Zoe Ng', 'Bea Ho'].map((n) => Number(add.run(n).lastInsertRowid));
    assert.deepEqual((await call('/api/favourites/order', 'PUT', { keys: [a, b] })).body, { ok: true, moved: 2 });
    assert.deepEqual((await call('/api/favourites')).body.favourites.map((f) => f.name), ['Zoe Ng', 'Bea Ho']);
    for (const keys of [null, ['x'], [a, a]]) assert.equal((await call('/api/favourites/order', 'PUT', { keys })).status, 400);
  });
});

test('automatic tagging is marked until reviewed, survives the editor’s saves and follows the video', async () => {
  await withServer(async ({ db, call, matches: [first, second], tid }) => {
    await call(`/api/matches/${first}/videos`, 'PUT', { videoIds: [1] });
    const saved = await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES, firstServer: 'a', autoTagged: true });
    assert.match(saved.body.autoTagged, /^\d{4}-\d\d-\d\dT/);
    // The editor's own saves don't send it, so it stays; the tournament page sees it.
    await call(`/api/matches/${first}`, 'PUT', { rallies: RALLIES.slice(0, 1) });
    assert.equal(get(db, first).autoTagged, saved.body.autoTagged);
    assert.equal((await call(`/api/tournaments/${tid}`)).body.matches.find((m) => m.id === first).autoTagged, saved.body.autoTagged);
    // It goes with the tagging when the video moves to another match.
    await call(`/api/matches/${second}/videos`, 'PUT', { videoIds: [1] });
    assert.deepEqual([get(db, first).autoTagged, get(db, second).autoTagged], [null, saved.body.autoTagged]);
    // Reviewed: gone; marked again: back.
    assert.equal((await call(`/api/matches/${second}`, 'PUT', { autoTagged: false })).body.autoTagged, null);
    assert.equal(get(db, second).autoTagged, null);
    assert.ok((await call(`/api/matches/${second}`, 'PUT', { autoTagged: true })).body.autoTagged);
    assert.equal((await call(`/api/matches/${second}`, 'PUT', { autoTagged: 'yes' })).status, 200); // not a boolean: left alone
    assert.ok(get(db, second).autoTagged);
  });
});

test('a match of one game takes its video as Game 1: linking, suggestions, and a video linked before moved over', async () => {
  const { oneGameToGameOne } = await import('../lib/tagging.js');
  await withServer(async ({ db, call, matches: [oneGame, threeGames] }) => {
    const gameOne = () => db.prepare('SELECT * FROM matches WHERE parent_id = ? AND game = 1').get(oneGame);
    const video = (id) => db.prepare('SELECT match_id FROM videos WHERE id = ?').get(id).match_id;
    // The 09:20 video is suggested for Game 1 of the 09:00 match, not the whole match.
    const t = await call('/api/tournaments/1');
    const s = t.body.suggestions.find((x) => x.matchId === oneGame);
    assert.equal(s.game, 1);
    assert.equal(t.body.matches.find((m) => m.id === oneGame).units.length, 1);

    // Linked through the match's own address, it goes on Game 1.
    assert.equal((await call(`/api/matches/${oneGame}/videos`, 'PUT', { videoIds: [1] })).status, 200);
    assert.equal(video(1), gameOne().id);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM videos WHERE match_id = ?').get(oneGame).n, 0);
    // A match of more games still takes one video for the whole match.
    await call(`/api/matches/${threeGames}/videos`, 'PUT', { videoIds: [2] });
    assert.equal(video(2), threeGames);

    // A video linked to the whole match before (or before its result came in) moves to Game 1 with its work.
    await call(`/api/matches/${gameOne().id}/videos`, 'PUT', { videoIds: [] });
    db.prepare('DELETE FROM matches WHERE parent_id = ?').run(oneGame);
    db.prepare('UPDATE videos SET match_id = ? WHERE id = 1').run(oneGame);
    db.prepare(`UPDATE matches SET rallies = ?, server_set = 1, output_path = 'C:/no-such-output/2026/Example/x.mp4', youtube_url = 'https://youtu.be/dQw4w9WgXcQ', comment = 'Good one', favourite = 1 WHERE id = ?`)
      .run(JSON.stringify(RALLIES), oneGame);
    assert.equal(oneGameToGameOne(db), 1);
    const g = matchFromRow(gameOne());
    assert.equal(video(1), g.id);
    assert.deepEqual([g.rallies, g.serverSet, g.outputPath, g.youtubeUrl, g.comment], [RALLIES, true, 'C:/no-such-output/2026/Example/x.mp4','https://youtu.be/dQw4w9WgXcQ', 'Good one']);
    const m = get(db, oneGame);
    assert.deepEqual([m.rallies, m.outputPath, m.youtubeUrl, m.comment, m.favourite], [[], null, null, '', true]); // the match keeps its star
    assert.equal(oneGameToGameOne(db), 0); // nothing more to move; the three-game match's video stays
    assert.equal(video(2), threeGames);
  }, { twoGames: false });
});

test('splitting a whole match’s video links part n to game n and takes the original off the match', async () => {
  const { linkSplitParts } = await import('../lib/tagging.js');
  await withServer(async ({ db, call, matches: [oneGame, threeGames, noResult] }) => {
    db.prepare(`INSERT INTO videos (path, size, modified_at, duration) VALUES ('C:/v/p1.mp4', 1, 'x', 400), ('C:/v/p2.mp4', 1, 'x', 400), ('C:/v/p3.mp4', 1, 'x', 400), ('C:/v/p4.mp4', 1, 'x', 400)`).run();
    const corners = [[0.1, 0.9], [0.9, 0.9], [0.8, 0.2], [0.2, 0.2]];
    await call(`/api/matches/${threeGames}/videos`, 'PUT', { videoIds: [1] });
    await call(`/api/matches/${threeGames}`, 'PUT', { corners });

    const r = linkSplitParts(db, 1, [3, 4]);
    assert.equal(r.note, null);
    assert.deepEqual(r.linked.games.map((g) => [g.game, g.videoId]), [[1, 3], [2, 4]]);
    const video = (id) => db.prepare('SELECT match_id, no_auto FROM videos WHERE id = ?').get(id);
    assert.deepEqual({ ...video(1) }, { match_id: null, no_auto: 1 }); // off the match, and scans leave it off
    for (const g of r.linked.games) {
      assert.equal(video(g.videoId).match_id, g.id);
      const row = db.prepare('SELECT parent_id, game, court_corners FROM matches WHERE id = ?').get(g.id);
      assert.deepEqual([row.parent_id, row.game, JSON.parse(row.court_corners)], [threeGames, g.game, corners]);
    }

    // Left alone: more parts than games, a tagged match, a game's own video, a single part.
    db.prepare(`INSERT INTO videos (path, size, modified_at, duration) VALUES ('C:/v/p5.mp4', 1, 'x', 400), ('C:/v/p6.mp4', 1, 'x', 400), ('C:/v/p7.mp4', 1, 'x', 400)`).run();
    await call(`/api/matches/${oneGame}/videos`, 'PUT', { videoIds: [5] });
    assert.match(linkSplitParts(db, 5, [6, 7, 2]).note, /3 parts but the match had 2 games/);
    assert.equal(video(5).match_id, oneGame);
    await call(`/api/matches/${noResult}/videos`, 'PUT', { videoIds: [2] });
    await call(`/api/matches/${noResult}`, 'PUT', { rallies: RALLIES });
    assert.match(linkSplitParts(db, 2, [5, 6]).note, /tagged/);
    assert.equal(linkSplitParts(db, 3, [5, 6]).linked, null); // part 3 is game 1's video, not a whole match's
    assert.deepEqual(linkSplitParts(db, 2, [5]), { linked: null, note: null });
  });
});
