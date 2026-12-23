// GET /api/tournaments: every tournament with counts, its age groups and grades (for the filters), and its progress for the favourites (`stats`: mine, players[key], sets).
// POST /api/tournaments { link }: imports (or re-imports) one; { name } makes a custom tournament.
// POST /api/tournaments/latest: job getting the Players list's tournaments since the last fetch (GET's `latestFetch`).
// GET /api/tournaments/:id: its matches (each with its games' own rows, `units`, when
//   filmed game by game), their videos, suggested links (one video per match or game) and links that go against the recording times (`doubts`).
// POST /api/tournaments/:id/unlink-all: unlinks every video from its matches (each video carries its tagging).
// POST /api/tournaments/:id/refresh: re-reads its matches and results.
// DELETE /api/tournaments/:id: forgets it (video files are untouched).
// PUT /api/tournaments/:id/complete { complete }: marks it complete (no longer highlighted as unfinished), or not.
// POST /api/tournaments/:id/render-all: queues a render of every filmed match (or game) whose rallies all have a winner and that isn't rendered yet.
// Custom tournaments only:
// PUT /api/tournaments/:id { name?, start?, end?, venue?, format? }: changes its details.
// PUT /api/tournaments/:id/players { keys }: which listed players are in it.
// POST /api/tournaments/:id/matches { date, time, draw, round, court, teamA, teamB, games, format }: adds a match.
// PUT /api/tournaments/:id/matches/:mid { … }: changes one; DELETE removes it (its videos become unlinked).

import { fail, idParam, json, readJson, serverError } from '../lib/http.js';
import { fetchTournament, saveTournament } from '../lib/tournaments.js';
import { fetchShires } from '../lib/shires.js';
import { matchFromRow, nowIso, tournamentFromRow, videoFromRow } from '../lib/db.js';
import { readSettings } from '../lib/settings.js';
import { freeVideos, showDoubts, suggestLinks } from '../lib/tournament-videos.js';
import { checkLibrary } from '../lib/videos.js';
import { detachVideo } from '../lib/tagging.js';
import { checkResult, replayMatch } from '../public/shared/score.js';
import { matchFormat } from '../lib/pipeline.js';
import { beTournamentUrl } from '../lib/links.js';
import { refreshProfiles, tournamentPeople } from '../lib/players.js';
import { favouriteMatcher, favourites } from '../lib/favourites.js';
import { findTools } from '../lib/ffmpeg.js';
import { jobView, startJob } from '../lib/jobs.js';
import { importLatest, lastFetch } from '../lib/player-import.js';
import { startRender } from './matches.js';
import { stageOf } from '../lib/overview.js';
import { about } from './tournament-videos.js';
import { tournamentPlaylists } from './youtube.js';
import { existsSync } from 'node:fs';
import { progress, tournamentStats } from '../lib/tournament-stats.js';
import { agesOf, gradesOf } from '../public/shared/tournament-filters.js';
import { addMatch, createCustom, deleteMatch, rosterOf, setRoster, updateCustom, updateMatch } from '../lib/custom.js';

const STATUS = { badLink: 400, badInput: 400, notFound: 404, conflict: 409, unavailable: 502 };

export function onRequestGet({ app }) {
  const rows = app.db.prepare(`SELECT t.*,
      (SELECT COUNT(*) FROM matches m WHERE m.tournament_id = t.id AND m.game = 0) AS match_count,
      (SELECT COUNT(DISTINCT COALESCE(m.parent_id, m.id)) FROM videos v JOIN matches m ON m.id = v.match_id WHERE m.tournament_id = t.id) AS filmed,
      (SELECT COUNT(*) FROM matches m WHERE m.tournament_id = t.id AND m.output_path IS NOT NULL) AS rendered,
      (SELECT COUNT(*) FROM matches m WHERE m.tournament_id = t.id AND m.youtube_url IS NOT NULL) AS uploaded
    FROM tournaments t ORDER BY t.start_date DESC, t.id DESC`).all();
  const stats = tournamentStats(app.db, favourites(app.db));
  const draws = new Map();
  for (const d of app.db.prepare('SELECT DISTINCT tournament_id AS tid, draw FROM matches WHERE game = 0').all()) draws.set(d.tid, [...(draws.get(d.tid) ?? []), d.draw]);
  return json({ tournaments: rows.map((r) => ({
    ...tournamentFromRow(r), matches: r.match_count, filmed: r.filmed, rendered: r.rendered, uploaded: r.uploaded,
    ages: agesOf(r, draws.get(r.id)), grades: gradesOf(r),
    stats: stats[r.id] ?? { mine: progress([], r.match_count), players: {}, sets: [] },
  })), latestFetch: lastFetch(app.db) });
}

/** POST /api/tournaments/latest: the Players list's new tournaments since the last fetch, and results for unfinished ones (a job). */
export function latest({ app }) {
  const job = startJob('import', 'latest-tournaments', (j, signal) => importLatest(app.db, { job: j, signal }), { queue: 'import', label: 'Get latest tournaments' });
  return json(jobView(job), 202);
}

async function importLink(app, link, read = () => fetchTournament(link)) {
  try {
    const t = await read();
    const id = saveTournament(app.db, t);
    // The favourites' profiles (for win chances) are read in the background; the page doesn't wait.
    const entered = new Set((t.players ?? []).map((p) => p.id));
    const mine = favourites(app.db).map((f) => f.id).filter((pid) => entered.has(pid));
    refreshProfiles(app.db, mine).catch((err) => console.error('reading player profiles', err));
    return json({ id, matches: t.matches.length, players: t.players?.length ?? 0 }, 201);
  } catch (err) {
    if (err.code in STATUS) return fail(STATUS[err.code], err.code, err.message);
    return serverError(err, 'import tournament');
  }
}

export async function onRequestPost({ request, app }) {
  const body = await readJson(request);
  if (typeof body?.link !== 'string' && typeof body?.name === 'string') return custom(() => json({ id: createCustom(app.db, { name: body.name }) }, 201));
  if (typeof body?.link !== 'string') return fail(400, 'badLink', 'Paste a badminfo or Badminton England tournament link');
  return importLink(app, body.link);
}

export function refresh({ params, app }) {
  const id = idParam(params.id);
  const t = id && app.db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
  if (!t) return fail(404, 'notFound', 'No such tournament');
  if (t.kind === 'custom') return fail(400, 'custom', 'A custom tournament has nothing to update from: edit it on its page');
  if (t.league) return importLink(app, null, () => fetchShires(t.be_id)); // players already tied stay tied
  return importLink(app, t.badminfo_id ? `https://badminfo.com/Tournament/${t.badminfo_id}` : beTournamentUrl(t.be_id));
}

export function onRequestDelete({ params, app }) {
  const id = idParam(params.id);
  if (!id) return fail(404, 'notFound', 'No such tournament');
  app.db.prepare('DELETE FROM tournaments WHERE id = ?').run(id);
  return json({ ok: true });
}

/** Unlinks every video from this tournament's matches and games; each carries its match's tagging, as one unlinked by hand does. */
export function unlinkAll({ params, app }) {
  const id = idParam(params.id);
  if (!id || !app.db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(id)) return fail(404, 'notFound', 'No such tournament');
  const ids = app.db.prepare('SELECT v.id FROM videos v JOIN matches m ON m.id = v.match_id WHERE m.tournament_id = ?').all(id).map((r) => r.id);
  app.db.exec('BEGIN');
  try {
    for (const v of ids) detachVideo(app.db, v); // may be linked again by the next scan of its folder
    app.db.exec('COMMIT');
  } catch (err) {
    app.db.exec('ROLLBACK');
    throw err;
  }
  return json({ ok: true, unlinked: ids.length });
}

export async function setComplete({ request, params, app }) {
  const id = idParam(params.id);
  const complete = (await readJson(request))?.complete;
  if (typeof complete !== 'boolean') return fail(400, 'badInput', 'Send complete: true or false');
  const at = complete ? nowIso() : null;
  if (!id || !app.db.prepare('UPDATE tournaments SET completed_at = ? WHERE id = ?').run(at, id).changes) return fail(404, 'notFound', 'No such tournament');
  return json({ ok: true, completedAt: at });
}

export function renderAll({ params, app }) {
  const id = idParam(params.id);
  if (!id || !app.db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(id)) return fail(404, 'notFound', 'No such tournament');
  const settings = readSettings(app.db);
  const tools = findTools(settings.ffmpegFolder);
  if (!tools) return fail(503, 'noFfmpeg', 'FFmpeg wasn’t found. Install it (winget install Gyan.FFmpeg) or set its folder in Settings.');
  const rows = app.db.prepare(`SELECT m.* FROM matches m WHERE m.tournament_id = ? AND EXISTS (SELECT 1 FROM videos v WHERE v.match_id = m.id)
    ORDER BY m.match_date, m.match_time, m.game`).all(id).map(matchFromRow);
  const ready = rows.filter((m) => stageOf(m, Boolean(m.outputPath && existsSync(m.outputPath))) === 'render');
  const jobs = ready.map((m) => jobView(startRender(app, tools, settings, m)));
  return json({ queued: jobs.length, jobs }, jobs.length ? 202 : 200);
}

/**
 * One tournament with its matches, linked videos and suggestions for unlinked ones, plus
 * `playlistUrl`: the tournament's YouTube playlist, once an upload made one.
 */
export async function getOne({ params, app }) {
  await checkLibrary(app);
  const id = idParam(params.id);
  const tournament = tournamentFromRow(id && app.db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id));
  if (!tournament) return fail(404, 'notFound', 'No such tournament');
  const favs = favourites(app.db);
  const sides = favouriteMatcher(app.db, id, favs);
  const rows =app.db.prepare('SELECT * FROM matches WHERE tournament_id = ? ORDER BY match_date, match_time, draw, id, game').all(id).map(matchFromRow);
  const matches = rows.filter((m) => !m.game);
  const linked = app.db.prepare(`SELECT v.* FROM videos v JOIN matches m ON m.id = v.match_id WHERE m.tournament_id = ? ORDER BY v.part`).all(id).map(videoFromRow);
  const free = freeVideos(app.db, tournament);
  // What the page shows of a match or a game's row: videos, tagging progress, outputs.
  const status = (m) => {
    const { games } = replayMatch(m, matchFormat(m));
    const official = m.game ? m.games.slice(0, m.game) : m.games;
    return {
      ...m,
      rallies: undefined,
      videoIds: linked.filter((v) => v.matchId === m.id).map((v) => v.id),
      thumb: linked.some((v) => v.matchId === m.id) ? `/media/thumb/${m.id}` : null,
      favourites: m.rallies.filter((r) => r.fav).length,
      rallyCount: m.rallies.length,
      tagged: m.rallies.filter((r) => r.winner).length,
      serverSet: m.serverSet,
      tagGames: games,
      check: m.rallies.length ? checkResult(games, official) : null,
    };
  };
  const peopleOf = tournamentPeople(app.db, tournament);
  const shown = matches.map((m) => {
    const favsIn = { a: sides(m.teamA), b: sides(m.teamB) };
    return {
      ...status(m),
      people: peopleOf(m),
      favs: favsIn, // keys of the favourites on each side
      mine: Boolean(favsIn.a.length || favsIn.b.length),
      // One slot per game played (or with a row already); a slot without a row has no id yet.
      units: Array.from({ length: Math.max(m.games.length, ...rows.filter((g) => g.parentId === m.id).map((g) => g.game)) }, (_, k) => {
        const row = rows.find((g) => g.parentId === m.id && g.game === k + 1);
        return row ? status(row) : { id: null, game: k + 1, videoIds: [], rallyCount: 0 };
      }),
    };
  });
  const { suggestions, doubts } = suggestLinks(app.db, tournament, free);
  for (const s of suggestions) {
    const m = shown.find((x) => x.id === s.matchId);
    while (m.units.length < s.game) m.units.push({ id: null, game: m.units.length + 1, videoIds: [], rallyCount: 0 });
  }
  const here = new Set(shown.flatMap((m) => [...m.favs.a, ...m.favs.b]));
  return json({
    tournament, matches: shown, videos: [...linked, ...free], suggestions, doubts: showDoubts(app.db, doubts, about), favourites: favs.filter((f) => here.has(f.key)),
    roster: tournament.kind === 'custom' ? rosterOf(app.db, id) : null,
    playlistUrl: (await tournamentPlaylists(app))[id] ?? null,
  });
}

/** Runs a custom-tournament change, turning its errors into responses. */
function custom(change) {
  try {
    return change();
  } catch (err) {
    if (err.code in STATUS) return fail(STATUS[err.code], err.code, err.message);
    return serverError(err, 'custom tournament');
  }
}
const noCustom = () => fail(404, 'notFound', 'No such custom tournament (or match)');

export async function update({ request, params, app }) {
  const body = (await readJson(request)) ?? {};
  return custom(() => (updateCustom(app.db, idParam(params.id), body) ? json({ ok: true }) : noCustom()));
}

export async function setPlayers({ request, params, app }) {
  const keys = (await readJson(request))?.keys;
  if (!Array.isArray(keys)) return fail(400, 'badInput', 'Send the players’ keys');
  return custom(() => {
    const roster = setRoster(app.db, idParam(params.id), keys.map(Number).filter(Number.isInteger));
    return roster ? json({ roster }) : noCustom();
  });
}

export async function addMatchRoute({ request, params, app }) {
  const body = (await readJson(request)) ?? {};
  return custom(() => {
    const id = addMatch(app.db, idParam(params.id), body);
    return id ? json({ id }, 201) : noCustom();
  });
}

export async function updateMatchRoute({ request, params, app }) {
  const body = (await readJson(request)) ?? {};
  return custom(() => (updateMatch(app.db, idParam(params.id), idParam(params.mid), body) ? json({ ok: true }) : noCustom()));
}

export function deleteMatchRoute({ params, app }) {
  return custom(() => (deleteMatch(app.db, idParam(params.id), idParam(params.mid)) ? json({ ok: true }) : noCustom()));
}
