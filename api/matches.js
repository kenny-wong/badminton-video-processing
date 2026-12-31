// GET /api/matches/:id: the match, its videos, tagging and the playable source.
// PUT /api/matches/:id { rallies?, format?, firstServer?, startScore?, matchStart?, matchEnd?, youtubeUrl?, boardStyle?, inset?, comment?, autoTagged? }:
//   saves tagging, the score the video starts at, where the match starts and
//   ends in the video, the YouTube link once uploaded ('' or null clears), and the match's
//   own scoreboard preset and corner (null uses Settings). autoTagged true marks the
//   tagging as done automatically (to review), false marks it reviewed.
// PUT /api/matches/:id/favourite { favourite }: stars the match, or the game when :id is a game's row.
// PUT /api/matches/:id/videos { videoIds }: links this video ([] unlinks; a match or game takes one
//   video, so two games filmed separately go to the game rows below). A match
//   left with no video is cleared and its tagging goes with the video, arriving on the
//   next match it is linked to (if that match has none of its own).
// PUT /api/matches/:id/games/:game/videos { videoIds }: the same for one game of the match,
//   giving that game its own row (own tagging, render and YouTube link) on first use.
// POST /api/matches/:id/track: tracks the shuttle (a job). GET /api/matches/:id/track: the sightings.
// POST /api/matches/:id/detections: finds and follows the people in the video (YOLO, a job). GET: what was found
//   (404 until then); PUT { swap: { a, b } }: which way round each doubles pair's names go.
// PUT /api/matches/:id/score { games }: corrects the match's result (a game's row corrects its match); null goes back to Badminton England's.
// POST /api/matches/:id/take-tagging { from, replace? }: brings tagging stranded on a match with no video.
// POST /api/matches/:id/render { cut, overlay, highlights, titleCard?, endCard?, replays?, cornerView? }: starts a job.
// POST /api/matches/:id/reveal { highlights? }: shows the finished video (or highlights) in Explorer.
// GET /api/matches/:id/levels: the sound level along the video (404 until worked out); POST starts working it out (a job).
// POST /api/matches/:id/clip { rally (0-based) | favourites: true, upright }: queues a clip of one rally, or of every ★ rally
// of the match, upright 9:16 following the shuttle or as filmed.
// POST /api/reveal { path }: shows a finished file (inside the output folder) in Explorer.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, normalize, sep } from 'node:path';
import { fail, idParam, json, readJson } from '../lib/http.js';
import { nowIso } from '../lib/db.js';
import { hdrPlayback, readSettings } from '../lib/settings.js';
import { findTools } from '../lib/ffmpeg.js';
import { renderedFile } from '../lib/rendered.js';
import { copyPath, makeCopy, oldCopyPaths } from '../lib/whatsapp.js';
import { findJob, jobView, startJob } from '../lib/jobs.js';
import { describeOutput, loadMatch, matchFormat, renderMatch, sourceFor } from '../lib/pipeline.js';
import { cleanFormat, cleanRallies, cleanStart } from '../public/shared/score.js';
import { cleanCorners } from '../public/shared/court.js';
import { cleanInset } from '../public/shared/inset.js';
import { readTrack, tracker, trackMatch, trackPoints } from '../lib/track.js';
import { findPeople, peopleFinder, readPeople, saveSwap } from '../lib/people.js';
import { cachedLevels, matchLevels } from '../lib/levels.js';
import { notSetUp, toolsFolder } from '../lib/analysis.js';
import { voiceRemover } from '../lib/voices.js';
import { favouriteRallies, renderClip, renderFavouriteClips } from '../lib/clip.js';
import { youtubeId, youtubeUrl } from '../lib/links.js';
import { followEnds, gameRow, hasTagging, linkVideo, moveTagging, rallyCount, strandedTagging, unlinkByHand, wholeToGameOne } from '../lib/tagging.js';
import { teamName } from '../public/shared/names.js';
import { cleanComment } from '../lib/naming.js';
import { favouriteMatcher, favourites } from '../lib/favourites.js';
import { cleanBoardOverride } from '../public/shared/board.js';
import { matchPeople } from '../lib/players.js';
import { fixScore } from '../lib/score-fix.js';
import { matchBoard, matchCountries } from '../lib/nations.js';
import { checkLibrary } from '../lib/videos.js';

export { gameRow }; // kept here too for what imports it from the API

function load(app, params) {
  const id = idParam(params.id);
  return id ? loadMatch(app.db, id) : null;
}

export async function onRequestGet({ params, app }) {
  await checkLibrary(app); // an external drive may have come back, perhaps under another letter
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const settings = readSettings(app.db);
  const { match } = loaded;
  const sides = favouriteMatcher(app.db, loaded.tournament.id, favourites(app.db));
  const source = sourceFor(loaded);
  const described = { people: matchPeople(app.db, loaded), options: settings.description };
  const jobs = Object.fromEntries(['render', 'track', 'people'].map((k) => [k, jobView(findJob(`${k}:${match.id}`))]));
  return json({
    ...loaded,
    source: { ...source, path: undefined, where: loaded.videos[0]?.path ?? null, url: source.ready ? `/media/match/${match.id}` : null },
    format: matchFormat(match),
    tracking: { ready: tracker(toolsFolder(settings)).ready, tracked: Boolean(match.trackPath && existsSync(match.trackPath)), trackedAt: match.trackedAt },
    findPlayers: { ready: peopleFinder(toolsFolder(settings)).ready },
    // ★ is kept on the whole match, also when this is one game of it.
    starredMatch: match.parentId ? app.db.prepare('SELECT favourite FROM matches WHERE id = ?').get(match.parentId)?.favourite === 1 : match.favourite,
    formatChosen: Boolean(match.format),
    mine: { a: sides(match.teamA).length > 0, b: sides(match.teamB).length > 0 },
    nameStyle: settings.nameStyle,
    rallyGap: settings.rallyGap,
    board: matchBoard(app.db, settings.board, match, loaded.tournament),
    // The flags its players' nations give (the editor's "From the Players list"), whatever this match chose.
    playerCountries: matchCountries(app.db, match, loaded.tournament),
    cards: settings.cards,
    replays: settings.output.replays,
    // An HDR original is shown through this filter, so it looks as the render will (Settings, HDR phone videos).
    hdrPlayback: source.hdr ? hdrPlayback(settings.output) : null,
    voices: { remove: settings.output.removeVoices, ready: voiceRemover(toolsFolder(settings)).ready },
    output: { ...describeOutput(loaded, null, described), exists: Boolean(match.outputPath && existsSync(match.outputPath)) },
    highlights: { ...describeOutput(loaded, null, { ...described, highlights: true }), exists: Boolean(match.highlightsPath && existsSync(match.highlightsPath)) },
    units: unitsOf(app.db, match),
    stranded: strandedTagging(app.db, match.tournamentId, match.id).map((r) => ({
      id: r.id, date: r.match_date, time: r.match_time, draw: r.draw, round: r.round_label ?? r.round, teamA: JSON.parse(r.team_a), teamB: JSON.parse(r.team_b), rallies: rallyCount(r),
    })),
    jobs,
  });
}

/** The whole match and its games' own rows (game 0 first), each saying whether a video is linked. */
function unitsOf(db, match) {
  const parent = match.parentId ?? match.id;
  return db.prepare(`SELECT m.id, m.game, EXISTS (SELECT 1 FROM videos v WHERE v.match_id = m.id) AS linked
      FROM matches m WHERE m.id = ? OR m.parent_id = ? ORDER BY m.game`).all(parent, parent)
    .map((r) => ({ id: r.id, game: r.game, linked: Boolean(r.linked) }));
}

/** A time in seconds into the video, null to clear, or undefined when not valid. */
const seconds = (v) => (v === null ? null : Number.isFinite(v) && v >= 0 && v < 86400 ? Math.round(v * 100) / 100 : undefined);

export async function onRequestPut({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const body = await readJson(request);
  if (!body) return fail(400, 'badInput', 'Expected JSON');
  const { match } = loaded;
  const rallies = body.rallies !== undefined ? cleanRallies(body.rallies) : match.rallies;
  const format = body.format === null ? null : body.format !== undefined ? cleanFormat(body.format) : match.format;
  const firstServer = body.firstServer === 'b' ? 'b' : body.firstServer === 'a' ? 'a' : match.firstServer;
  // Sending A or B is choosing who served first; until then the video counts as not tagged.
  const serverSet = body.firstServer === 'a' || body.firstServer === 'b' ? true : match.serverSet;
  let startScore = match.startScore;
  if (body.startScore !== undefined) {
    const wanted = match.game && body.startScore ? { games: match.games.slice(0, match.game - 1), points: body.startScore.points } : body.startScore;
    startScore = wanted === null ? null : cleanStart(wanted, format ?? matchFormat(match));
    if (body.startScore !== null && !startScore && ((!match.game && body.startScore?.games?.length) || body.startScore?.points?.some?.(Boolean))) {
      return fail(400, 'badScore', 'That starting score isn’t possible in this format');
    }
  }
  let matchStart = match.matchStart;
  let matchEnd = match.matchEnd;
  for (const [key, v] of [['matchStart', body.matchStart], ['matchEnd', body.matchEnd]]) {
    if (v === undefined) continue;
    const t = seconds(v);
    if (t === undefined) return fail(400, 'badInput', `${key} must be seconds into the video`);
    if (key === 'matchStart') matchStart = t;
    else matchEnd = t;
  }
  if (matchStart !== null && matchEnd !== null && matchEnd <= matchStart) return fail(400, 'badInput', 'The match must end after it starts');
  let corners = match.corners;
  if (body.corners !== undefined) {
    corners = body.corners === null ? null : cleanCorners(body.corners);
    if (body.corners !== null && !corners) return fail(400, 'badInput', 'Those four corners can’t be a court');
  }
  const nearAtStart = body.nearAtStart === 'a' || body.nearAtStart === 'b' ? body.nearAtStart : body.nearAtStart === null ? null : match.nearAtStart;
  const boardStyle = body.boardStyle !== undefined ? cleanBoardOverride(body.boardStyle) : match.boardStyle;
  let inset = match.inset;
  if (body.inset !== undefined) {
    inset = body.inset === null ? null : cleanInset(body.inset);
    if (body.inset !== null && !inset) return fail(400, 'badInput', 'That isn’t an area of the picture');
  }
  let link = match.youtubeUrl;
  let uploadedAt = match.uploadedAt;
  if (body.youtubeUrl !== undefined) {
    if (body.youtubeUrl === null || body.youtubeUrl === '') {
      link = null;
      uploadedAt = null;
    } else {
      const vid = youtubeId(body.youtubeUrl);
      if (!vid) return fail(400, 'badLink', 'That isn’t a YouTube video link');
      if (youtubeUrl(vid) !== link) uploadedAt = nowIso();
      link = youtubeUrl(vid);
    }
  }
  app.db.prepare(`UPDATE matches SET rallies = ?, format = ?, first_server = ?, server_set = ?, start_score = ?, match_start = ?, match_end = ?,
      youtube_url = ?, uploaded_at = ?, court_corners = ?, near_at_start = ?, board_style = ?, inset = ?, updated_at = ? WHERE id = ?`)
    .run(JSON.stringify(rallies), format ? JSON.stringify(format) : null, firstServer, serverSet ? 1 : null, startScore ? JSON.stringify(startScore) : null,
      matchStart, matchEnd, link, uploadedAt, corners ? JSON.stringify(corners) : null, nearAtStart, boardStyle ? JSON.stringify(boardStyle) : null, inset ? JSON.stringify(inset) : null, nowIso(), match.id);
  // The match's other game videos change ends with it.
  if (nearAtStart && nearAtStart !== match.nearAtStart) followEnds(app.db, { ...match, format, startScore, nearAtStart });
  // The comment (at the end of its videos' YouTube descriptions) on its own: only when sent.
  const comment = typeof body.comment === 'string' ? cleanComment(body.comment) : match.comment;
  if (typeof body.comment === 'string') app.db.prepare('UPDATE matches SET comment = ?, updated_at = ? WHERE id = ?').run(comment || null, nowIso(), match.id);
  // Tagged automatically (true: to review) or reviewed (false): only when sent, so the editor's saves keep it.
  let { autoTagged } = match;
  if (typeof body.autoTagged === 'boolean') {
    autoTagged = body.autoTagged ? nowIso() : null;
    app.db.prepare('UPDATE matches SET auto_tagged = ? WHERE id = ?').run(autoTagged, match.id);
  }
  return json({ ok: true, comment, autoTagged, rallies: rallies.length, startScore, matchStart, matchEnd, youtubeUrl: link, uploadedAt, corners, nearAtStart, boardStyle, inset,
    board: matchBoard(app.db, readSettings(app.db).board, { ...match, boardStyle }, loaded.tournament) });
}

export async function setFavourite({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const body = await readJson(request);
  if (typeof body?.favourite !== 'boolean') return fail(400, 'badInput', 'Send favourite: true or false');
  const { id } = loaded.match;
  app.db.prepare('UPDATE matches SET favourite = ? WHERE id = ?').run(body.favourite ? 1 : null, id);
  return json({ ok: true, id, favourite: body.favourite });
}

export async function setScore({ request, params, app }) {
  const body = await readJson(request);
  if (!body || (body.games !== null && !Array.isArray(body.games))) return fail(400, 'badInput', 'Send games: the corrected result, or null');
  try {
    const r = fixScore(app.db, idParam(params.id), body.games);
    return r ? json({ ok: true, ...r }) : fail(404, 'notFound', 'No such match');
  } catch (err) {
    if (err.code === 'badInput') return fail(400, err.code, err.message);
    throw err;
  }
}

export async function linkVideos({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const body = await readJson(request);
  const ids = Array.isArray(body?.videoIds) ? [...new Set(body.videoIds.filter((x) => Number.isInteger(x) && x > 0))] : null;
  if (!ids) return fail(400, 'badInput', 'Expected a list of video ids');
  if (ids.length > 1) return fail(400, 'oneVideo', 'A match or game takes one video. For games filmed separately, link each video to its game.');
  const { match, videos } = loaded;
  const { db } = app;
  // A match of one game takes its video as Game 1 (oneGameToGameOne moves one linked before).
  if (!match.game && match.games.length === 1 && !videos.length) {
    return linkVideos({ request: new Request(request.url, { method: 'PUT', body: JSON.stringify(body) }), params: { id: String(gameRow(db, match.id, 1)) }, app });
  }
  let tagging = null;
  db.exec('BEGIN');
  try {
    // A video taken off a match by hand stays off it: scanning doesn't link it by itself again.
    for (const v of videos) if (!ids.includes(v.id)) unlinkByHand(db, v.id);
    if (ids.length) tagging = linkVideo(db, match.id, ids[0]);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return json({ ok: true, tagging });
}

export async function linkGameVideos({ request, params, app }) {
  const parent = load(app, params);
  const game = idParam(params.game);
  if (!parent || parent.match.game || !game || game > 5) return fail(404, 'notFound', 'No such match or game');
  // A video on the whole match, and now another for a later game: the first one was Game 1's.
  let movedToGame1 = false;
  if (game >= 2 && parent.videos.length) {
    const [other, ...more] = (await readJson(request.clone()))?.videoIds ?? [];
    if (!more.length && !parent.videos.some((v) => v.id === other) && app.db.prepare('SELECT 1 FROM videos WHERE id = ?').get(other ?? 0)) {
      const why = wholeToGameOne(app.db, parent.match.id);
      if (why) return fail(409, 'wholeVideo', why);
      movedToGame1 = true;
    }
  }
  const id = gameRow(app.db, parent.match.id, game);
  const res = await linkVideos({ request, params: { id: String(id) }, app });
  return movedToGame1 && res.ok ? json({ ...(await res.json()), movedToGame1 }) : res;
}

export function track({ params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const { settings, tools: t } = tools(app);
  if (!t) return noFfmpeg();
  if (!tracker(toolsFolder(settings)).ready) return fail(503, 'noTracker', notSetUp('Shuttle tracking'));
  const id = loaded.match.id;
  const job = startJob('track', `track:${id}`, (j, signal) => trackMatch(app.db, t, settings, id, { signal, job: j }), { queue: 'gpu', label: `Track the shuttle: ${matchLabel(loaded.match)}` });
  return json(jobView(job), 202);
}

export function findPlayers({ params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const { settings, tools: t } = tools(app);
  if (!t) return noFfmpeg();
  if (!peopleFinder(toolsFolder(settings)).ready) return fail(503, 'noFinder', notSetUp('Finding players'));
  const id = loaded.match.id;
  const job = startJob('people', `people:${id}`, (j, signal) => findPeople(app.db, t, settings, id, { signal, job: j }), { queue: 'gpu', label: `Find players: ${matchLabel(loaded.match)}` });
  return json(jobView(job), 202);
}

export async function detections({ params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const data = await readPeople(readSettings(app.db), loaded);
  return data ? json(data) : fail(404, 'notFound', 'The players haven’t been looked for in this video yet');
}

export async function setSwap({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const swap = await saveSwap(readSettings(app.db), loaded, (await readJson(request))?.swap);
  return swap ? json({ ok: true, swap }) : fail(404, 'notFound', 'The players haven’t been looked for in this video yet');
}

export async function trackData({ params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const data = await readTrack(loaded.match.trackPath);
  if (!data) return fail(404, 'notTracked', 'The shuttle hasn’t been tracked for this match yet');
  const r = (n) => Math.round(n * 1000) / 1000;
  return json({ points: trackPoints(data).map((p) => [r(p.t), r(p.x), r(p.y)]) });
}

export async function takeTagging({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const body = await readJson(request);
  const from = Number.isInteger(body?.from) ? body.from : null;
  const source = from && app.db.prepare('SELECT * FROM matches WHERE id = ? AND tournament_id = ?').get(from, loaded.match.tournamentId);
  if (!source || !hasTagging(source)) return fail(404, 'notFound', 'That match has no tagging to bring');
  const target = app.db.prepare('SELECT * FROM matches WHERE id = ?').get(loaded.match.id);
  if (hasTagging(target) && body.replace !== true) return fail(409, 'hasTagging', 'This match already has tagging');
  moveTagging(app.db, source.id, loaded.match.id, { replace: true });
  return json({ ok: true, rallies: rallyCount(source) });
}

function tools(app) {
  const settings = readSettings(app.db);
  const found = findTools(settings.ffmpegFolder);
  return { settings, tools: found };
}

const noFfmpeg = () => fail(503, 'noFfmpeg', 'FFmpeg wasn’t found. Install it (winget install Gyan.FFmpeg) or set its folder in Settings.');

export async function levels({ params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const found = await cachedLevels(app.db, readSettings(app.db), loaded.match.id);
  return found ? json(found) : fail(404, 'notReady', 'The sound levels haven’t been worked out yet');
}

export function startLevels({ params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const { settings, tools: t } = tools(app);
  if (!t) return noFfmpeg();
  const id = loaded.match.id;
  const job = startJob('levels', `levels:${id}`, (j, signal) => matchLevels(app.db, t, settings, id, { signal, job: j }), { label: `Sound levels: ${matchLabel(loaded.match)}` });
  return json(jobView(job), 202);
}

export async function clip({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const { settings, tools: t } = tools(app);
  if (!t) return noFfmpeg();
  const body = (await readJson(request)) ?? {};
  const upright = body.upright !== false;
  const removeVoices = typeof body.removeVoices === 'boolean' ? body.removeVoices : settings.output.removeVoices;
  const id = loaded.match.id;
  if (body.favourites === true) {
    if (!favouriteRallies(app.db, id).length) return fail(400, 'noFavourites', 'Mark some favourite rallies first (☆ or H)');
    const all = startJob('clip', `clips:${loaded.match.parentId ?? id}:${upright ? 'u' : 'w'}`, (j, signal) => renderFavouriteClips(app.db, t, settings, id, { upright, removeVoices, cornerView: body.cornerView !== false, signal, job: j }),
      { queue: 'gpu', label: `★ rally clips${upright ? ' (upright)' : ''}: ${teamName(loaded.match.teamA)} v ${teamName(loaded.match.teamB)}` });
    return json(jobView(all), 202);
  }
  const index = Number.isInteger(body.rally) ? body.rally : -1;
  if (!loaded.match.rallies[index]) return fail(400, 'badInput', 'Choose a rally first');
  const job = startJob('clip', `clip:${id}:${index}:${upright ? 'u' : 'w'}`, (j, signal) => renderClip(app.db, t, settings, id, { index, upright, removeVoices, cornerView: body.cornerView !== false, signal, job: j }),
    { queue: 'gpu', label: `Clip of rally ${index + 1}${upright ? ' (upright)' : ''}: ${matchLabel(loaded.match)}` });
  return json(jobView(job), 202);
}

/** POST /api/matches/:id/whatsapp { key }: a job making a WhatsApp copy of a finished file (lib/whatsapp.js). */
export async function whatsapp({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const { settings, tools: t } = tools(app);
  if (!t) return noFfmpeg();
  const { key } = (await readJson(request)) ?? {};
  const file = typeof key === 'string' && renderedFile(loaded, settings, key);
  if (!file) return fail(404, 'notFound', 'That video isn’t there any more');
  const id = loaded.match.id;
  const out = copyPath(settings, id, file.key);
  // A clip, or a video made without a title card, starts on the court; the others start black, fading in.
  const cover = file.kind !== 'clip' && file.options?.titleCard !== false;
  const job = startJob('whatsapp', `whatsapp:${id}:${file.key}`, async (j, signal) => {
    const made = await makeCopy(t, file.path, out, { signal, job: j, cover });
    for (const old of oldCopyPaths(settings, id, file.key)) await rm(old, { force: true });
    return { ...made, path: out, url: `/media/rendered/${id}?key=${encodeURIComponent(file.key)}&wa=1` };
  }, { queue: 'files', label: `WhatsApp copy: ${matchLabel(loaded.match)}` });
  return json(jobView(job), 202);
}

export async function revealPath({ request, app }) {
  const body = (await readJson(request)) ?? {};
  const { outputFolder, downloadFolder } = readSettings(app.db);
  const root = normalize(outputFolder).toLowerCase();
  const downloads = downloadFolder ? join(normalize(downloadFolder), sep).toLowerCase() : null;
  const path = typeof body.path === 'string' ? normalize(body.path) : '';
  const inLibrary = path && app.db.prepare('SELECT 1 FROM videos WHERE path = ? COLLATE NOCASE').get(path);
  if (!path || !(path.toLowerCase().startsWith(root) || (downloads && path.toLowerCase().startsWith(downloads)) || inLibrary) || !existsSync(path)) return fail(404, 'notFound', 'That file isn’t in the output folder or the video library any more');
  if (process.platform === 'win32') spawn('explorer.exe', [selectArg(path)], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  return json({ ok: true, path });
}

export async function render({ request, params, app }) {
  const loaded = load(app, params);
  if (!loaded) return fail(404, 'notFound', 'No such match');
  const { settings, tools: t } = tools(app);
  if (!t) return noFfmpeg();
  const body = (await readJson(request)) ?? {};
  const job = startRender(app, t, settings, loaded.match, body);
  return json(jobView(job), 202);
}

/** "Lee v Ho, game 2" for the jobs page. */
export const matchLabel = (m) => `${teamName(m.teamA)} v ${teamName(m.teamB)}${m.game ? `, game ${m.game}` : ''}`;

/** Queues a render of a match (or game) with the options from the page, or Settings' where not given. */
export function startRender(app, t, settings, match, body = {}) {
  const id = match.id;
  const what = body.highlights === true ? 'Highlights' : 'Render';
  // j.thenUpload is set by Render & upload, on a new render or one already waiting or running.
  return startJob('render', `render:${id}`, async (j, signal) => {
    const result = await renderMatch(app.db, t, settings, id, {
      cut: body.cut !== false, overlay: body.overlay !== false, highlights: body.highlights === true,
      titleCard: typeof body.titleCard === 'boolean' ? body.titleCard : settings.cards.title, endCard: typeof body.endCard === 'boolean' ? body.endCard : settings.cards.end,
      replays: typeof body.replays === 'boolean' ? body.replays : settings.output.replays,
      removeVoices: typeof body.removeVoices === 'boolean' ? body.removeVoices : settings.output.removeVoices, cornerView: body.cornerView !== false, signal, job: j,
    });
    j.thenUpload?.(j);
    return result;
  }, { queue: 'gpu', label: `${what}: ${matchLabel(match)}` });
}

/**
 * Explorer's argument to open a folder with a file selected: /select,"D:\a b\c.mp4".
 * It must reach Explorer exactly like this (passed verbatim): Node's usual quoting
 * of the whole argument, needed for paths with spaces, makes Explorer open its
 * default folder instead.
 */
export const selectArg = (path) => `/select,"${normalize(path)}"`;

export async function reveal({ request, params, app }) {
  const loaded = load(app, params);
  const body = (await readJson(request)) ?? {};
  const path = body.highlights === true ? loaded?.match.highlightsPath : loaded?.match.outputPath;
  if (!path || !existsSync(path)) return fail(404, 'notFound', 'The finished video isn’t there any more');
  if (process.platform === 'win32') spawn('explorer.exe', [selectArg(path)], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  return json({ ok: true, path });
}
