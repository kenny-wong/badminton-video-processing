// Brings in every tournament a badminfo player has entered, upcoming and past:
// badminfo's player data lists them, and each one is imported like a pasted
// badminfo link (draws and match times from Badminton England). Tournaments
// already imported are skipped, or with `update` only those are read again for
// new times and results (except finished ones that already have every result). Imports also merge on the Badminton England id, so a
// tournament first imported from a BE link isn't doubled. importLatest does it
// for everyone on the Players list at once, from the last time it ran. Tested in
// tests/player-import.test.js. Shires League team matches come in the same way
// (lib/shires.js), each as an entry of its own.

import { getJson, pageUrl, playerApiUrl, playerProfile, summarizePlayer } from './badminfo.js';
import { fetchTournament, saveTournament } from './tournaments.js';
import { londonDate } from './uk-time.js';
import { favourites } from './favourites.js';
import { saveProfile } from './players.js';
import { beShires, fetchShires, shiresEntries } from './shires.js';
import { nowIso } from './db.js';

/** The settings row remembering when importLatest last ran (not a user setting: readSettings ignores it). */
export const LATEST_KEY = 'latestTournaments';
/** importLatest also looks this far before its last run, for tournaments badminfo listed late. */
export const LOOK_BACK_DAYS = 14;

export const SETTLED_DAYS = 3;

const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** What the app has: tournaments by badminfo id, league entries by their key (be_id). */
const inApp = (db) => new Set(db.prepare('SELECT CASE WHEN league IS NULL THEN badminfo_id ELSE be_id END AS key FROM tournaments').all().map((r) => r.key).filter(Boolean));

const stopped = () => Object.assign(new Error('Stopped'), { code: 'stopped' });

/**
 * Whether the app already has everything about a tournament: it has ended
 * (before `today`), and either every match has its result, or it has no
 * matches at all and the app last read it after it ended (a camp or training
 * day: there's nothing to come), or the app last read it at least
 * SETTLED_DAYS after it ended (a match still without a result by then was
 * never played, a walkover say, and never gets one). Until then one with any
 * result missing is read again, as results can come late.
 */
export function resultsComplete(db, badminfoId, today = londonDate(Date.now())) {
  const r = db.prepare(`SELECT t.end_date AS end, t.start_date AS start, t.imported_at AS read, COUNT(m.id) AS matches,
      SUM(CASE WHEN m.games <> '[]' OR m.winner IS NOT NULL THEN 1 ELSE 0 END) AS done
    FROM tournaments t LEFT JOIN matches m ON m.tournament_id = t.id AND m.game = 0
    WHERE t.badminfo_id = ? OR (t.league IS NOT NULL AND t.be_id = ?) GROUP BY t.id`).get(badminfoId, badminfoId);
  const last = r?.end ?? r?.start;
  if (!r || !last || last >= today) return false;
  const read = String(r.read ?? '').slice(0, 10);
  if (read && read >= addDays(last, SETTLED_DAYS)) return true;
  return r.matches > 0 ? r.done === r.matches : read > last;
}

/**
 * Imports the player's tournaments not in the app yet (or, with `update`, re-reads
 * the ones that are). Returns { player, imported: [{ id, name, matches }],
 * skipped: [{ name, reason }], complete, already } where `complete` counts the finished
 * ones not fetched again on an update (resultsComplete) and `already` the tournaments
 * left alone.
 */
export async function importPlayerTournaments(db, playerId, { update = false, job = null, signal = null, fetchJson = getJson, fetchOne = fetchTournament, fetchLeague = fetchShires, findLeague = beShires, today = londonDate(Date.now()) } = {}) {
  const got = await fetchJson(playerApiUrl(playerId), 60);
  const player = got.json ? summarizePlayer(got.json, playerId) : null;
  if (!player) throw Object.assign(new Error(got.error === 'notFound' ? 'badminfo has no player with that id' : 'badminfo couldn’t be reached: try again later'), { code: got.error ?? 'unavailable' });
  const have = inApp(db);
  const league = shiresEntries(got.json);
  // Updating only reads what's in the app again: nothing to look for.
  const more = update ? [] : (await findLeague([{ id: playerId, name: player.name, entries: league }], { log: (s) => job?.log(s) })).get(playerId) ?? [];
  const entered = [...player.tournaments, ...league, ...more];
  const mine = entered.filter((t) => have.has(t.id) === update);
  // Updating: a finished tournament with every result in already has nothing new to fetch.
  const complete = update ? mine.filter((t) => resultsComplete(db, t.id, today)) : [];
  const todo = mine.filter((t) => !complete.includes(t));
  const out = { player: player.name, imported: [], skipped: [], complete: complete.length, already: entered.length - mine.length };
  job?.log(`${player.name}: ${entered.length} tournaments on badminfo, ${todo.length} to ${update ? 'update' : 'import'}${complete.length ? `, ${complete.length} finished with every result in (not fetched again)` : ''}`);
  for (const [i, t] of todo.entries()) {
    if (signal?.aborted) throw stopped();
    if (job) {
      job.progress = i / todo.length;
      job.message = `${i + 1} of ${todo.length}: ${t.name}`;
    }
    try {
      const full = t.league ? await fetchLeague(t.id, { people: t.people }) : await fetchOne(pageUrl(t.id));
      out.imported.push({ id: saveTournament(db, full), name: full.name || t.name, matches: full.matches.length, start: t.start });
      job?.log(`${update ? 'Updated' : 'Imported'} ${t.name} (${full.matches.length} matches)`);
    } catch (err) {
      // e.g. a league with no Badminton England page, or BE not answering
      out.skipped.push({ name: t.name, start: t.start, reason: err.message });
      job?.log(`Skipped ${t.name}: ${err.message}`);
    }
  }
  return out;
}

/**
 * When the tournaments were last fetched: importLatest's last run, else the
 * newest import of any tournament (before the button existed). Returns
 * { at, since } (since = the date the last run started looking from) or null.
 */
export function lastFetch(db) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(LATEST_KEY);
  try {
    const v = row && JSON.parse(row.value);
    if (typeof v?.at === 'string') return { at: v.at, since: typeof v.since === 'string' ? v.since : null };
  } catch { /* fall back below */ }
  const at = db.prepare("SELECT MAX(imported_at) AS at FROM tournaments WHERE kind = 'imported'").get()?.at;
  return at ? { at, since: null } : null;
}

/**
 * Gets the latest tournaments of everyone on the Players list who has a badminfo
 * link, starred or not: tournaments not in the app yet that end on or after the
 * last fetch (less LOOK_BACK_DAYS; all of them the first time, when nothing was
 * fetched before), upcoming ones included, and results for the ones in the app
 * still unfinished (resultsComplete). A tournament several players entered is
 * read once. Older tournaments not in the app stay out: the player's own
 * Import their tournaments brings those in. Returns { players, since, imported,
 * updated, skipped, complete, failedPlayers }; imported and updated are
 * [{ id, name, matches, start, who }] in date order, `who` naming the listed
 * players who entered it.
 */
export async function importLatest(db, { job = null, signal = null, fetchJson = getJson, fetchOne = fetchTournament, fetchLeague = fetchShires, findLeague = beShires, today = londonDate(Date.now()) } = {}) {
  const players = favourites(db, { all: true }).filter((f) => f.id);
  if (!players.length) throw Object.assign(new Error('No one on the Players list has a badminfo link: add your players first'), { code: 'noPlayers' });
  const last = lastFetch(db);
  const since = last ? addDays(last.at.slice(0, 10), -LOOK_BACK_DAYS) : null;
  const have = inApp(db);
  const todo = new Map(); // badminfo id or league key -> { t, update, who }
  const finished = new Set(); // in the app with every result: nothing to fetch
  const failedPlayers = [];
  const read = []; // { p, player, league }: who badminfo answered for
  job?.log(`Looking for tournaments of ${players.length} players${since ? ` from ${since}` : ''}`);
  for (const [i, p] of players.entries()) {
    if (signal?.aborted) throw stopped();
    if (job) {
      job.progress = 0.15 * (i / players.length);
      job.message = `Reading ${p.name}’s tournaments on badminfo`;
    }
    const got = await fetchJson(playerApiUrl(p.id), 60);
    const player = got.json ? summarizePlayer(got.json, p.id) : null;
    if (!player) {
      failedPlayers.push({ name: p.name, reason: got.error === 'notFound' ? 'badminfo has no player with that id' : 'badminfo couldn’t be reached' });
      job?.log(`${p.name}: ${failedPlayers.at(-1).reason}`);
      continue;
    }
    const profile = playerProfile(got.json, p.id); // ratings for win chances, from the same answer
    if (profile) saveProfile(db, profile);
    read.push({ p, player, league: shiresEntries(got.json) });
  }
  if (failedPlayers.length === players.length) throw Object.assign(new Error('badminfo couldn’t be reached: try again later'), { code: 'unavailable' });

  // badminfo misses some league matches: BE is asked too, for seasons played in the past year.
  const current = read.map(({ p, player, league }) => ({ id: p.id, name: player.name, entries: league.filter((e) => league.some((x) => x.id.split(':')[0] === e.id.split(':')[0] && x.start >= addDays(today, -365))) }))
    .filter((x) => x.entries.length);
  if (current.length && job) {
    job.progress = 0.15;
    job.message = 'Looking for Shires League matches on Badminton England';
  }
  const more = await findLeague(current, { log: (s) => job?.log(s) });

  for (const { p, player, league } of read) {
    for (const t of [...player.tournaments, ...league, ...(more.get(p.id) ?? [])]) {
      const seen = todo.get(t.id);
      if (seen) {
        if (t.league) seen.t.people.push(...t.people);
        if (!seen.who.includes(p.name)) seen.who.push(p.name);
        continue;
      }
      if (have.has(t.id)) {
        if (finished.has(t.id)) continue;
        if (resultsComplete(db, t.id, today)) finished.add(t.id);
        else todo.set(t.id, { t, update: true, who: [p.name] });
        continue;
      }
      const date = t.end ?? t.start;
      // A starred player's league matches all come in: badminfo and BE can list one long after it was played.
      if (date && (!since || date >= since || (t.league && p.starred))) todo.set(t.id, { t, update: false, who: [p.name] });
    }
  }

  const list = [...todo.values()].sort((a, b) => (a.t.start ?? '').localeCompare(b.t.start ?? ''));
  const out = { players: players.length, since, imported: [], updated: [], skipped: [], complete: finished.size, failedPlayers };
  job?.log(`${list.filter((x) => !x.update).length} new, ${list.filter((x) => x.update).length} to update, ${finished.size} finished with every result in`);
  for (const [i, { t, update, who }] of list.entries()) {
    if (signal?.aborted) throw stopped();
    if (job) {
      job.progress = 0.2 + 0.8 * (i / list.length);
      job.message = `${i + 1} of ${list.length}: ${t.name}`;
    }
    try {
      const full = t.league ? await fetchLeague(t.id, { people: t.people }) : await fetchOne(pageUrl(t.id));
      (update ? out.updated : out.imported).push({ id: saveTournament(db, full), name: full.name || t.name, matches: full.matches.length, start: t.start, who });
      job?.log(`${update ? 'Updated' : 'Imported'} ${t.name} (${full.matches.length} matches)`);
    } catch (err) {
      out.skipped.push({ name: t.name, start: t.start, reason: err.message, who });
      job?.log(`Skipped ${t.name}: ${err.message}`);
    }
  }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(LATEST_KEY, JSON.stringify({ at: nowIso(), since }));
  return out;
}
