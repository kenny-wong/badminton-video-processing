// The Shires League: entries from a player's badminfo data, BE's team match
// page, and importing both (made-up names).

import test from 'node:test';
import assert from 'node:assert/strict';

import { beShires, fetchShires, parsePlayerPage, parseTeamMatch, playerNumbers, shiresEntries } from '../lib/shires.js';
import { parseTournamentLink } from '../lib/links.js';
import { openDb } from '../lib/db.js';
import { importLatest, importPlayerTournaments } from '../lib/player-import.js';
import { addFavourite } from '../lib/favourites.js';
import { suggestLinks } from '../lib/tournament-videos.js';
import { beUrl } from '../public/shared/league.js';
import { matchFormat } from '../public/shared/score.js';

const LEAGUE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const AMY = '11111111-1111-4111-8111-111111111111';
const CAT = '22222222-2222-4222-8222-222222222222';
const KEY = `${LEAGUE}:441`;

const player = (name, n) => `<a href="player.aspx?id=X&player=${n}">${name} (G)</a>`;
const side = (names, won) => `<table>${names.map((n, i) => `<tr><td align="right">${won ? `<strong>${player(n, i)}</strong>` : player(n, i)}</td></tr>`).join('')}</table>`;
const rubber = (event, home, away, score, winner) => `<tr><td>${event}</td><td align="right">${side(home, winner === 1)}</td><td align="center">-</td><td>${side(away, winner === 2)}</td><td><span class="score">${score.map((s) => `<span>${s}</span>`).join(' ')}</span></td></tr>`;
const PAGE = `<h3>Get link</h3><h3><a href="/sport/team.aspx?team=1">U16>17 Avon</a> - <a href="/sport/team.aspx?team=2">U16>17 Surrey1</a>: <span class="score"><span>1-2</span></span></h3>
<table><tr><th>Time:</th><td>Sun 20/12/2026 <span class="time">13:00</span></td></tr><tr><th>Draw:</th><td><a href="draw.aspx?draw=8">Shires u17 Box 1</a></td></tr></table>
<table><caption>Match overview</caption><tbody>
${rubber('GS1', ['Bea Low'], ['Amy Lee'], ['21-20', '19-21', '15-21'], 2)}
${rubber('GD2', ['Bea Low', 'Dee Fox'], ['Amy Lee', 'Cat Ho'], ['8-21', '7-21'], 2)}
${rubber('BS1', ['Eli Day'], ['Gus Orr'], ['21-10', '21-9'], 1)}
<tr><td>BS2</td><td align="right"></td><td align="center">-</td><td></td><td></td></tr>
</tbody></table><table><caption>Statistics</caption></table>`;

const PLAYER = {
  id: AMY,
  name: 'Amy Lee',
  competitionsWithRubbers: [{
    tournament: null,
    league: { name: 'Shires League 2026-27', beId: LEAGUE },
    leagueMatch: { date: '2026-12-20T00:00:00', matchIndex: '441', teamName: 'U16>17 Surrey1', opposingTeamName: 'U16>17 Avon', shiresLeagueSeasonDateLabel: '26/27', shiresLeagueEventName: 'Shires u17' },
    rubbers: [{ team1Players: [{ id: AMY, name: 'Amy Lee' }, { id: CAT, name: 'Cat Ho' }], team2Players: [{ name: 'Bea Low' }] }],
  }, { tournament: null, league: { name: 'Senior County', beId: LEAGUE }, leagueMatch: { date: '2026-11-01', matchIndex: '2' } }],
};

const read = (key, options) => fetchShires(key, { ...options, consent: async () => 'st=1', page: async () => PAGE });
const fetchJson = async () => ({ json: PLAYER });
const findLeague = async () => new Map();

const playerRow = (match, home, away, date) => `<tr><td>Sun ${date} <span class="time">10:00</span></td><td>GS1</td><td><a href="../draw.aspx?id=X&draw=8">Shires u17 Box 1</a></td><td><a class="teamname" href="../teammatch.aspx?id=X&match=${match}">${home}</a><br />${player('Amy Lee', 9)}</td><td>-</td><td><a class="teamname" href="../teammatch.aspx?id=X&match=${match}">${away}</a></td></tr>`;
const PLAYER_PAGE = `<table><caption>Match overview</caption><tbody>${playerRow(441, 'U16>17 Avon', 'U16>17 Surrey1', '20/12/2026')}${playerRow(451, 'U16>17 Surrey1', 'U16>U17 Somerset', '06/12/2026')}${playerRow(451, 'U16>17 Surrey1', 'U16>U17 Somerset', '06/12/2026')}</tbody></table>`;
const pages = async (path) => (path.includes('/league/player') ? PLAYER_PAGE : PAGE.replace('player=0">Amy Lee', 'player=917">Amy Lee'));

test('a player’s data lists their Shires team matches, and only those', () => {
  assert.deepEqual(shiresEntries(PLAYER), [{
    id: KEY, league: 'shires', name: 'Shires League U17 Surrey 1 v Avon', start: '2026-12-20', end: '2026-12-20',
    people: [{ id: AMY, name: 'Amy Lee' }, { id: CAT, name: 'Cat Ho' }],
  }]);
});

test('a team match page gives every rubber with both sides', () => {
  const m = parseTeamMatch(PAGE);
  assert.deepEqual([m.home, m.away, m.date, m.time, m.age, m.box], ['Avon', 'Surrey 1', '2026-12-20', '13:00', 'U17', 'Box 1']);
  assert.deepEqual(m.matches.map((r) => [r.draw, r.winner]), [['U17 GS1', 2], ['U17 GD2', 2], ['U17 BS1', 1]]);
  assert.deepEqual(m.matches[1].teams, [['Bea Low', 'Dee Fox'], ['Amy Lee', 'Cat Ho']]);
  assert.deepEqual(m.matches[0].games, [[21, 20], [19, 21], [15, 21]]);
  assert.equal(parseTeamMatch('<p>nothing</p>'), null);
  const swapped = parseTeamMatch(PAGE.replace('<td>Sun 20/12/2026 <span class="time">13:00</span>', '<td><img src="x.gif" title="Home and Away switched" /> Sun 15/03/2026'));
  assert.deepEqual([swapped.date, swapped.time, swapped.matches.length], ['2026-03-15', '', 3]);
});

test('importing a player brings the team match in once, tagged as Shires, with their ids tied', async () => {
  const db = openDb(':memory:');
  const out = await importPlayerTournaments(db, AMY, { fetchJson, fetchLeague: read, findLeague });
  assert.deepEqual(out.imported.map((t) => [t.name, t.matches]), [['Shires League U17 Avon v Surrey 1', 3]]);
  const t = db.prepare('SELECT * FROM tournaments').get();
  assert.deepEqual([t.league, t.be_id, t.badminfo_id, t.start_date], ['shires', KEY, null, '2026-12-20']);
  assert.equal(db.prepare('SELECT player_id FROM tournament_players WHERE name = ?').get('Amy Lee').player_id, AMY);
  assert.equal(beUrl({ beId: t.be_id, league: t.league }), `https://be.tournamentsoftware.com/sport/teammatch.aspx?id=${LEAGUE.toUpperCase()}&match=441`);
  const again = await importPlayerTournaments(db, AMY, { fetchJson, fetchLeague: read, findLeague });
  assert.deepEqual([again.imported.length, again.already], [0, 1]);
  const update = await importPlayerTournaments(db, AMY, { update: true, fetchJson, fetchLeague: read, findLeague, today: '2027-01-10' });
  assert.deepEqual([update.imported.length, update.complete], [0, 1]);
});

test('Get latest brings in a starred player’s older Shires matches until the app has one', async () => {
  const db = openDb(':memory:');
  addFavourite(db, { id: AMY, name: 'Amy Lee' });
  db.prepare("INSERT INTO settings (key, value) VALUES ('latestTournaments', ?)").run(JSON.stringify({ at: '2027-03-01T00:00:00Z', since: null }));
  db.prepare('UPDATE favourites SET starred = 0').run();
  const unstarred = await importLatest(db, { fetchJson, fetchLeague: read, findLeague, today: '2027-03-02' });
  assert.equal(unstarred.imported.length, 0);
  db.prepare('UPDATE favourites SET starred = 1').run();
  db.prepare("UPDATE settings SET value = ? WHERE key = 'latestTournaments'").run(JSON.stringify({ at: '2027-03-01T00:00:00Z', since: null }));
  const out = await importLatest(db, { fetchJson, fetchLeague: read, findLeague, today: '2027-03-02' });
  assert.deepEqual(out.imported.map((t) => [t.name, t.who]), [['Shires League U17 Avon v Surrey 1', ['Amy Lee']]]);
});

test('videos of a Shires match are not suggested by time, and 21-20 ends a game', async () => {
  const db = openDb(':memory:');
  await importPlayerTournaments(db, AMY, { fetchJson, fetchLeague: read, findLeague });
  addFavourite(db, { id: AMY, name: 'Amy Lee' });
  const { id } = db.prepare('SELECT id FROM tournaments').get();
  const video = { id: 1, recordedAt: '2026-12-20T13:05:00Z', duration: 600, recordedSource: 'filename' };
  const got = suggestLinks(db, { id, league: 'shires' }, [video]);
  assert.deepEqual([got.suggestions, got.doubts, got.askWhose], [[], [], false]);
  assert.equal(matchFormat({ games: [[21, 20], [19, 21], [15, 21]], winner: 'b' }).setting, false);
  assert.equal(matchFormat({ games: [[22, 20], [21, 19]], winner: 'a' }).setting, true);
});

test('BE’s player page adds the team matches badminfo misses', async () => {
  assert.equal(playerNumbers(`<a href="player.aspx?id=X&player=917">Amy  Lee (G)</a>`).get('amy lee'), '917');
  assert.deepEqual(parsePlayerPage(PLAYER_PAGE).map((m) => [m.match, m.date, m.home, m.away, m.age]), [['441', '2026-12-20', 'Avon', 'Surrey 1', 'U17'], ['451', '2026-12-06', 'Surrey 1', 'Somerset', 'U17']]);
  const more = await beShires([{ id: AMY, name: 'Amy Lee', entries: shiresEntries(PLAYER) }], { consent: async () => 'st=1', page: pages });
  assert.deepEqual(more.get(AMY), [{ id: `${LEAGUE}:451`, league: 'shires', name: 'Shires League U17 Surrey 1 v Somerset', start: '2026-12-06', end: '2026-12-06', people: [{ id: AMY, name: 'Amy Lee' }] }]);
  const down = await beShires([{ id: AMY, name: 'Amy Lee', entries: shiresEntries(PLAYER) }], { consent: async () => 'st=1', page: async () => { throw new Error('HTTP 500'); } });
  assert.equal(down.size, 0);
});

test('a pasted team match link is read as one, and another league’s is refused', async () => {
  assert.deepEqual(parseTournamentLink(`https://be.tournamentsoftware.com/sport/teammatch.aspx?id=${LEAGUE.toUpperCase()}&match=451`), { kind: 'shires', id: `${LEAGUE}:451` });
  assert.equal(parseTournamentLink(`https://be.tournamentsoftware.com/sport/teammatch.aspx?id=${LEAGUE}`), null);
  const title = (name) => ({ check: true, consent: async () => 'st=1', page: async () => `<title>BADMINTON England - ${name} - Matches</title>${PAGE}` });
  assert.equal((await fetchShires(KEY, title('2627 shires league'))).matches.length, 3);
  await assert.rejects(fetchShires(KEY, title('Senior County Championships')), { code: 'badLink' });
});
