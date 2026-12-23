import assert from 'node:assert/strict';
import { test } from 'node:test';

import { agesOf, filterLabel, filterOptions, gradesOf, optionCounts, passesFilters, progressOf, readChoices } from '../public/shared/tournament-filters.js';

test('age groups come from the name, in every way it is written', () => {
  const ages = (name, draws) => agesOf({ name }, draws);
  assert.deepEqual(ages('Riverside U15 Bronze 2026'), ['u15']);
  assert.deepEqual(ages('Riverside u13 bronze July'), ['u13']);
  assert.deepEqual(ages('Riverside U15B'), ['u15']);
  assert.deepEqual(ages('Coastal U13, U15, U17 Bronze 2023'), ['u13', 'u15', 'u17']);
  assert.deepEqual(ages('U14-U16 Development Day'), ['u14', 'u16']);
  assert.deepEqual(ages("Selection Event for U11's Friendly Match"), ['u11']);
  assert.deepEqual(ages('Under 19 National Championships 2012'), ['u19']);
  assert.deepEqual(ages('County Senior Silver 2026'), ['senior']);
  assert.deepEqual(ages('City Open 2012'), ['other']);
});

test('a name without an age takes it from the draws; a league match is its own group', () => {
  assert.deepEqual(agesOf({ name: 'County Junior Restricted 2025' }, ['U13 GS - Group A', 'U13 OS', 'GD U15']), ['u13', 'u15']);
  assert.deepEqual(agesOf({ name: 'City Open' }, ['MS', 'WD']), ['other']);
  assert.deepEqual(agesOf({ name: 'Riverside U15 Bronze' }, ['GS U17']), ['u15']); // the name wins
  assert.deepEqual(agesOf({ name: 'Shires League U17 Home v Away', league: 'shires' }, ['U17 GD2']), ['shires']);
});

test('grades', () => {
  const grades = (name) => gradesOf({ name });
  assert.deepEqual(grades('U13 GOLD Riverside'), ['gold']);
  assert.deepEqual(grades('City Open 2011 (Silver)'), ['silver']);
  assert.deepEqual(grades('Riverside U15B'), ['bronze']);
  assert.deepEqual(grades('U17G Riverside 2013'), ['gold']);
  assert.deepEqual(grades('Riverside U11 Bronze & U15 Silver'), ['bronze', 'silver']);
  assert.deepEqual(grades('Senior Tier 4 October'), ['tier-4']);
  assert.deepEqual(grades('County U12 & U16 Restricted Championship'), ['restricted']);
  assert.deepEqual(grades('U15 English National Championships 2026'), ['nationals']);
  assert.deepEqual(grades('U15 Nationals 2011'), ['nationals']);
  assert.deepEqual(grades('Welsh International Open'), ['other']);
  assert.deepEqual(grades('U13 Collab Day June'), ['camps']);
  assert.deepEqual(grades('Golders Green Open'), ['other']); // not "gold"
});

const T = [
  { ages: ['u15'], grades: ['bronze'], players: [1] },
  { ages: ['u15'], grades: ['silver'], players: [1, 2] },
  { ages: ['u11', 'u17'], grades: ['bronze'], players: [2] },
  { ages: ['shires'], grades: ['other'], players: [] },
  { ages: ['senior'], grades: ['tier-4'], players: [3] },
];
const none = { ages: [], grades: [], players: [] };

test('options in order, with their words', () => {
  const o = filterOptions([{ ages: ['other'], grades: ['camps'] }, ...T]);
  assert.deepEqual(o.ages.map(filterLabel), ['U11', 'U15', 'U17', 'Senior', 'Shires League', 'Others']);
  assert.deepEqual(o.grades.map(filterLabel), ['Bronze', 'Silver', 'Tier 4', 'Camps', 'Others']);
});

test('choices in a row add up, rows narrow each other', () => {
  const shown = (c) => T.flatMap((t, i) => (passesFilters(t, { ...none, ...c }) ? [i] : []));
  assert.deepEqual(shown({}), [0, 1, 2, 3, 4]);
  assert.deepEqual(shown({ ages: ['u15', 'u17'] }), [0, 1, 2]);
  assert.deepEqual(shown({ ages: ['u15', 'shires'] }), [0, 1, 3]);
  assert.deepEqual(shown({ ages: ['u15', 'u17'], grades: ['bronze'] }), [0, 2]);
  assert.deepEqual(shown({ players: [2, 3] }), [1, 2, 4]);
  assert.deepEqual(shown({ ages: ['u15'], grades: ['silver'], players: [2] }), [1]);
});

test('a row’s counts follow the other rows, not its own choice', () => {
  const chosen = { ages: ['u15'], grades: ['silver'], players: [] };
  assert.deepEqual([...optionCounts(T, chosen, 'grades')], [['bronze', 1], ['silver', 1]]);
  assert.deepEqual([...optionCounts(T, chosen, 'ages')], [['u15', 1]]);
  assert.deepEqual([...optionCounts(T, chosen, 'players')], [[1, 1], [2, 1]]);
});

test('saved choices: gone ones are dropped, and the single choice from before is carried over', () => {
  const now = { ages: ['u13', 'u15'], grades: ['gold'], players: [1, 2] };
  assert.deepEqual(readChoices({ ages: ['u15', 'u9'], grades: ['gold'], players: [2, 9], grouped: false }, now), { ages: ['u15'], grades: ['gold'], players: [2], grouped: false });
  assert.deepEqual(readChoices({ ages: 'x' }, now), { ages: [], grades: [], players: [], grouped: true });
  assert.deepEqual(readChoices(null, now), { ages: [], grades: [], players: [], grouped: true });
  assert.deepEqual(readChoices(null, now, 'group').grouped, true);
  assert.deepEqual(readChoices(null, now, 'all'), { ages: [], grades: [], players: [], grouped: false });
  assert.deepEqual(readChoices(null, now, 'favs'), { ages: [], grades: [], players: [1, 2], grouped: false });
  assert.deepEqual(readChoices(null, now, '2'), { ages: [], grades: [], players: [2], grouped: false });
});

test('several players’ progress counts a match they both played once', () => {
  const sets = [{ keys: [1], counts: { total: 9, matches: 2, games: 5 } }, { keys: [1, 2], counts: { total: 9, matches: 1, games: 3 } }, { keys: [3], counts: { total: 9, matches: 4, games: 8 } }];
  const zero = { total: 9, matches: 0, games: 0 };
  assert.deepEqual(progressOf(sets, [1, 2], zero), { total: 9, matches: 3, games: 8 });
  assert.deepEqual(progressOf(sets, [2], zero), { total: 9, matches: 1, games: 3 });
  assert.deepEqual(progressOf(undefined, [2], zero), zero);
});
