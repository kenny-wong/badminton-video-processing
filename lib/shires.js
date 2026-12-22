// The Shires League. badminfo doesn't list its team matches as tournaments, but
// a player's data has the rubbers they played, naming the league and BE's match
// number. It misses some, so BE's league page of the player, which lists all
// their rubbers, is read too. Each team match is then read from BE's own page:
// its date, start time, draw and every rubber with players and score. No DOM
// code here; the parsers are unit tested in tests/shires.test.js.

import { consentCookie, decode, fetchPage } from './schedule.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{1,6})$/i;

/** "U16>17 Surrey1" -> "Surrey 1": the county without BE's age prefix. */
export const countyTeam = (raw) => decode(String(raw ?? ''))
  .replace(/^U\s*\d+\s*(?:>\s*U?\s*\d+)?\s*/i, '')
  .replace(/^([A-Za-z .'&-]+?)\s*(\d)$/, '$1 $2');

const ageOf = (...texts) => {
  for (const t of texts) {
    const m = /\bu\s*(\d{2})\b/i.exec(t ?? '');
    if (m) return `U${m[1]}`;
  }
  return '';
};

const entryName = (age, home, away) => ['Shires League', age, `${home} v ${away}`].filter(Boolean).join(' ');

/**
 * The Shires team matches in a badminfo player's data, one each: { id (the
 * entry's key), league: 'shires', name, start, end, people: [{ id, name }] }
 * where `people` are everyone in the player's rubbers there.
 */
export function shiresEntries(json) {
  const out = new Map();
  for (const c of Array.isArray(json?.competitionsWithRubbers) ? json.competitionsWithRubbers : []) {
    const m = c?.leagueMatch;
    if (c?.tournament || !m?.shiresLeagueSeasonDateLabel || !GUID.test(c.league?.beId ?? '')) continue;
    const id = `${c.league.beId.toLowerCase()}:${m.matchIndex}`;
    const date = /^\d{4}-\d{2}-\d{2}/.exec(m.date ?? '')?.[0] ?? null;
    if (!KEY.test(id) || !date) continue;
    const age = ageOf(m.shiresLeagueEventName, m.shiresLeagueDrawName, m.teamName);
    const entry = out.get(id) ?? { id, league: 'shires', name: entryName(age, countyTeam(m.teamName), countyTeam(m.opposingTeamName)), start: date, end: date, people: [] };
    out.set(id, entry);
    for (const r of Array.isArray(c.rubbers) ? c.rubbers : []) {
      for (const p of [...(r?.team1Players ?? []), ...(r?.team2Players ?? [])]) {
        if (GUID.test(p?.id ?? '') && typeof p.name === 'string') entry.people.push({ id: p.id.toLowerCase(), name: p.name.trim().replace(/\s+/g, ' ') });
      }
    }
  }
  return [...out.values()];
}

const sameName = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** The players linked on a BE page and their numbers in that league: name (lower case) -> number. */
export function playerNumbers(html) {
  return new Map([...html.matchAll(/<a [^>]*href="(?:\.\.\/|\/sport\/)?player\.aspx\?id=[^"]*?player=(\d+)">([^<]*)<\/a>/g)]
    .map((m) => [sameName(decode(m[2]).replace(/\s*\([A-Z0-9-]{1,2}\)$/, '')), m[1]]));
}

/** BE's league page of a player: the team matches they played, one each: { match, date, home, away, age }. */
export function parsePlayerPage(html) {
  const from = html.indexOf('Match overview');
  if (from < 0) return [];
  const out = new Map();
  for (const row of html.slice(from, html.indexOf('</table>', from)).split(/<tr[\s>]/)) {
    const teams = [...row.matchAll(/<a class="teamname" href="[^"]*?match=(\d+)">([\s\S]*?)<\/a>/g)];
    const day = /(\d\d)\/(\d\d)\/(\d{4})/.exec(row);
    if (teams.length !== 2 || !day || out.has(teams[0][1])) continue;
    const draw = decode(/draw\.aspx\?[^"]*">([^<]*)</.exec(row)?.[1] ?? '');
    out.set(teams[0][1], { match: teams[0][1], date: `${day[3]}-${day[2]}-${day[1]}`, home: countyTeam(teams[0][2]), away: countyTeam(teams[1][2]), age: ageOf(draw) });
  }
  return [...out.values()];
}

const PAGES_TRIED = 3; // team match pages read to find a player's number in a league

/**
 * The team matches BE has for players that badminfo doesn't. `players` are
 * { id, name, entries } with their badminfo entries (shiresEntries): each
 * league in them is searched, the player's number there coming from one of
 * those matches' pages. A page that can't be read is left out, not an error.
 * @returns {Promise<Map<string, object[]>>} badminfo id -> more entries.
 */
export async function beShires(players, { consent = consentCookie, page = fetchPage, log = () => {} } = {}) {
  let cookie;
  const pages = new Map(); // path -> html
  const read = async (path) => {
    if (!pages.has(path)) pages.set(path, await page(path, (cookie ??= await consent())));
    return pages.get(path);
  };
  const out = new Map();
  for (const p of players) {
    const leagues = new Map(); // league id -> the match numbers badminfo has, newest first
    for (const e of [...p.entries].sort((a, b) => b.start.localeCompare(a.start))) {
      const [league, number] = e.id.split(':');
      leagues.set(league, [...(leagues.get(league) ?? []), number]);
    }
    for (const [league, known] of leagues) {
      const id = league.toUpperCase();
      try {
        let number;
        for (const match of known.slice(0, PAGES_TRIED)) {
          number = playerNumbers(await read(`/sport/teammatch.aspx?id=${id}&match=${match}`)).get(sameName(p.name));
          if (number) break;
        }
        if (!number) {
          log(`${p.name}: not found by name on Badminton England’s league pages`);
          continue;
        }
        for (const m of parsePlayerPage(await read(`/sport/league/player?id=${id}&player=${number}`))) {
          if (known.includes(m.match)) continue;
          if (!out.has(p.id)) out.set(p.id, []);
          out.get(p.id).push({ id: `${league}:${m.match}`, league: 'shires', name: entryName(m.age, m.home, m.away), start: m.date, end: m.date, people: [{ id: p.id, name: p.name }] });
        }
      } catch (err) {
        log(`${p.name}: Badminton England’s league pages couldn’t be read (${err.message})`);
      }
    }
  }
  return out;
}

/**
 * BE's page of one team match: { home, away, date, time ('' unknown), age, box,
 * matches } where `matches` are the rubbers with both sides known, as
 * saveTournament takes them (draw "U17 GD2", round "Box 1"; winner 1 the home
 * side). Null when the page isn't a team match.
 */
export function parseTeamMatch(html) {
  // The heading with the two teams; the page's share box has a heading of its own before it.
  const heading = /<h3>\s*(<a [^>]*team\.aspx[\s\S]*?)<\/h3>/.exec(html)?.[1] ?? '';
  const teams = [...heading.matchAll(/<a [^>]*>([\s\S]*?)<\/a>/g)].map((m) => countyTeam(m[1]));
  // An icon can come before the date ("Home and Away switched").
  const when = /<th>Time:<\/th>\s*<td>(?:<img[^>]*>|[^<])*?(\d\d)\/(\d\d)\/(\d{4})\s*(?:<span class="time">\s*(\d\d:\d\d))?/.exec(html);
  if (teams.length !== 2 || !when) return null;
  const date = `${when[3]}-${when[2]}-${when[1]}`;
  const time = when[4] ?? '';
  const draw = decode(/<th>Draw:<\/th>\s*<td>\s*<a [^>]*>([^<]*)<\/a>/.exec(html)?.[1] ?? '');
  const age = ageOf(draw, ...[...html.matchAll(/>(U\d\d>\d\d [^<]*)</g)].slice(0, 1).map((m) => m[1]));
  const box = draw.replace(/^(?:shires\s+)?u\s*\d+\s*(?:[-–]\s*)?/i, '') || draw;
  const table = html.slice(Math.max(0, html.indexOf('Match overview')));
  const marks = [...table.matchAll(/<td>\s*([A-Z]{2}\d{0,2})\s*<\/td>\s*<td align="right">/g)];
  const matches = [];
  marks.forEach((mark, i) => {
    const block = table.slice(mark.index + mark[0].length, marks[i + 1]?.index ?? table.length);
    const [left, right] = block.split(/<td align="center">\s*-\s*<\/td>/);
    if (right === undefined) return;
    // The grade after a name ("Amy Lee (G)") is dropped, so names match badminfo's.
    const names = (side) => [...side.matchAll(/<a href="player\.aspx[^"]*">([^<]*)<\/a>/g)].map((m) => decode(m[1]).replace(/\s*\([A-Z0-9-]{1,2}\)$/, ''));
    const sides = [names(left), names(right)];
    if (!sides[0].length || !sides[1].length) return;
    const won = (side) => side.includes('<strong>');
    const score = /<span class="score">((?:\s*<span>[^<]*<\/span>)*)\s*<\/span>/.exec(right)?.[1] ?? '';
    matches.push({
      date, time, draw: [age, mark[1]].filter(Boolean).join(' '), round: box, court: '', duration: null,
      teams: sides,
      games: [...score.matchAll(/(\d+)-(\d+)/g)].map((g) => [Number(g[1]), Number(g[2])]),
      winner: won(left) ? 1 : won(right.split('<span class="score">')[0]) ? 2 : null,
    });
  });
  return { home: teams[0], away: teams[1], date, time, age, box, matches };
}

const NO_GRADES = { singles: '', doubles: '', mixed: '' };
const NO_RATINGS = { singles: null, doubles: null, mixed: null };

/**
 * One team match read from BE, ready for saveTournament. `people` are badminfo
 * players known to be in it (shiresEntries), tied to the names on BE's page.
 * With `check` (a link someone pasted) another league's match is refused.
 * Throws Error with `code` 'badLink' | 'notFound' | 'unavailable'.
 */
export async function fetchShires(key, { people = [], check = false, consent = consentCookie, page = fetchPage } = {}) {
  const [, leagueId, number] = KEY.exec(key) ?? [];
  if (!number) throw Object.assign(new Error('Not a Shires League match'), { code: 'badLink' });
  let html;
  try {
    html = await page(`/sport/teammatch.aspx?id=${leagueId.toUpperCase()}&match=${number}`, await consent());
  } catch (err) {
    throw Object.assign(new Error(`Badminton England's pages couldn't be read (${err.message})`), { code: 'unavailable' });
  }
  if (check && !/<title>[^<]*shires/i.test(html)) throw Object.assign(new Error('Only Shires League team matches can be imported from a link'), { code: 'badLink' });
  const m = parseTeamMatch(html);
  if (!m?.matches.length) throw Object.assign(new Error('Badminton England lists no rubbers for this Shires League match'), { code: 'notFound' });
  const ids = new Map(people.map((p) => [p.name.toLowerCase(), p.id]));
  const names = new Set(m.matches.flatMap((r) => r.teams.flat()));
  return {
    badminfoId: null, beId: key.toLowerCase(), league: 'shires', name: entryName(m.age, m.home, m.away), start: m.date, end: m.date, matches: m.matches,
    players: [...names].filter((n) => ids.has(n.toLowerCase())).map((n) => ({ id: ids.get(n.toLowerCase()), name: n, grades: NO_GRADES, ratings: NO_RATINGS, ratingsDate: null })),
  };
}
