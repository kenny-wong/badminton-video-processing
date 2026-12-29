import assert from 'node:assert/strict';
import { test } from 'node:test';

import { consentCookie, parseMatches, scheduleDays } from '../lib/schedule.js';

import { namePlaceholders } from '../lib/badminfo.js';
import { PAGE } from './fixtures/be-pages.js';

test('parseMatches reads the time, draw, court, duration, players and games of each match', () => {
  const m = parseMatches(PAGE, '20261024');
  assert.equal(m.length, 3);
  assert.deepEqual(m[0], {
    date: '2026-10-24', time: '09:00', draw: 'XD U15 - Group A', round: 'Round 1', court: 'Example School - 3',
    duration: 12, teams: [['Amy Lee', 'Ben Ng'], ['Cat Ho', 'Dan Wu']], games: [[21, 13]], winner: 1,
  });
  assert.deepEqual([m[1].time, m[1].teams, m[1].games, m[1].winner, m[1].duration], ['09:00', [['Eli Ma'], ["Fin O'Neil"]], [[19, 21], [21, 15], [12, 21]], 2, 25]);
  // Not played yet: a time and court, no games, no duration.
  assert.deepEqual([m[2].time, m[2].draw, m[2].games, m[2].winner, m[2].duration, m[2].court], ['14:45', 'XD U15', [], null, null, 'Example School - 1']);
  assert.deepEqual(parseMatches('<html>nothing</html>', '20261024'), []);
});

test('scheduleDays lists each day of a short event, and skips long ones', () => {
  assert.deepEqual(scheduleDays('2026-10-24'), ['20261024']);
  assert.deepEqual(scheduleDays('2026-10-31', '2026-11-02'), ['20261031', '20261101', '20261102']);
  assert.equal(scheduleDays('2026-10-25', '2027-04-18'), null); // a season-long series
  assert.equal(scheduleDays('2026-10-25', '2026-10-24'), null);
  assert.equal(scheduleDays('soon'), null);
  assert.equal(scheduleDays(null), null);
});

function stubFetch(t, handler) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { calls.push({ url: String(url), init }); return handler(String(url), init); });
  return calls;
}

test('consentCookie accepts only the necessary cookies and keeps the consent cookie', async (t) => {
  const calls = stubFetch(t, () => new Response(null, { status: 302, headers: [['Set-Cookie', 'ASP.NET_SessionId=abc; path=/'], ['Set-Cookie', 'st=l=2057&c=1; expires=Sat, 30-Oct-2027 16:15:57 GMT; path=/; secure']] }));
  assert.equal(await consentCookie(), 'st=l=2057&c=1');
  assert.match(calls[0].url, /\/cookiewall\/Save$/);
  assert.equal(calls[0].init.method, 'POST');
  assert.doesNotMatch(calls[0].init.body, /CookiePurposes/); // no optional purposes
});

// A knockout match as BE shows it before it has put names in the places: a side is its player links or just its place.
const knockout = (round, rows, games) => `<div class="match match--list">
<div class="match__header-title-item"><span class="nav-link__value">XD U15</span></div>
<div class="match__header-title-item"><span class="nav-link__value">${round}</span></div>
<div class="match__body"><div class="match__row-wrapper">${rows.map((side, i) => `<div class="match__row ${i ? '' : 'has-won'}">${(Array.isArray(side) ? side : [side]).map((n) => `<div class="match__row-title-value">
<span class="match__row-title-value-content">
<span class="nav-link">${Array.isArray(side) ? '' : `<span class="nav-link__value">${n}</span></span>`}${Array.isArray(side) ? `<a data-player-id="1" class="nav-link"><span class="nav-link__value">${n}</span></a></span>` : ''}
</span></div>`).join('')}</div>`).join('')}</div>
<div class="match__result">${games.map((g) => `<ul class="points"><li class="points__cell">${g[0]}</li><li class="points__cell">${g[1]}</li></ul>`).join('')}
<a><span class="nav-link__value">H2H</span></a></div></div></div>`;

test('a knockout side shown by its place is named from badminfo, only when one match there fits', () => {
  const html = knockout('Semi final', ['Group C #1', 'Group B #1'], [[21, 18]]) + knockout('Final', ['Group A #1', ['Cat Ho', 'Dan Wu']], [[21, 15]]);
  const parsed = parseMatches(html, '20261024');
  assert.deepEqual(parsed.map((m) => [m.teams, m.slots]), [
    [[[], []], ['Group C #1', 'Group B #1']],
    [[[], ['Cat Ho', 'Dan Wu']], ['Group A #1', null]],
  ]);
  const players = ['Amy Lee', 'Ben Ng', 'Cat Ho', 'Dan Wu', 'Eli Ma', 'Fay Oh'].map((playerEntryName, index) => ({ index, playerEntryName }));
  const rubber = (a, b, text1, text2, games) => ({ team1PlayerIndexes: a, team2PlayerIndexes: b, team1Text: text1, team2Text: text2, games: games.map(([x, y]) => ({ team1Score: x, team2Score: y })) });
  const rubbers = [rubber([2, 3], [4, 5], 'Group C #1', 'Group B #1', [[21, 18]]), rubber([0, 1], [3, 2], 'Group A #1', null, [[21, 15]])];
  const json = { beTournament: { players, events: [{ name: 'XD U15', draws: [{ name: 'XD U15', type: 'Elimination', rubbers }] }] } };
  const named = namePlaceholders(parsed, json);
  assert.deepEqual(named.map((m) => m.teams), [[['Cat Ho', 'Dan Wu'], ['Eli Ma', 'Fay Oh']], [['Amy Lee', 'Ben Ng'], ['Cat Ho', 'Dan Wu']]]);
  assert.ok(named.every((m) => !('slots' in m)));
  // No badminfo (a Badminton England link), two that fit, or one whose places aren't filled yet: left out.
  assert.deepEqual(namePlaceholders(parsed, null), []);
  rubbers.push(rubbers[1]);
  rubbers[0].team2PlayerIndexes = [];
  assert.deepEqual(namePlaceholders(parsed, json), []);
});
