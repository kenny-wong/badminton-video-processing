// Tagging (rallies, starting score, match start and end, serve, format) is
// saved on the match, but belongs to the video it was tagged on. When a
// match's last video is unlinked, the match is cleared back to untouched (no
// tagging, render or YouTube status) and its tagging is kept with the video,
// to be applied to whichever match that video is linked to next. A video with
// no rallies yet takes what was set up on its picture (corner view, court, track). Tagging
// stranded on a match with no video (from before this) can be brought over by hand.

import { matchFromRow, nowIso } from './db.js';
import { matchFormat } from './pipeline.js';
import { defaultServer, endOf, replayMatch, resultServer, startFor } from '../public/shared/score.js';

const TAG_COLUMNS = ['rallies', 'start_score', 'match_start', 'match_end', 'first_server', 'server_set', 'format', 'court_corners', 'near_at_start', 'track_path', 'tracked_at', 'board_style', 'inset', 'auto_tagged'];
const PICTURE_COLUMNS = ['court_corners', 'track_path', 'tracked_at', 'inset']; // true of the video whatever match it shows

/** True when the matches row has any tagging worth keeping. */
export const hasTagging = (row) => Boolean(row && ((row.rallies && row.rallies !== '[]') || row.start_score || row.match_start !== null || row.match_end !== null));

/** How many rallies a matches row (or carried tagging) holds. */
export const rallyCount = (row) => {
  try {
    return JSON.parse(row?.rallies ?? '[]').length;
  } catch {
    return 0;
  }
};

const pick = (row) => Object.fromEntries(TAG_COLUMNS.map((c) => [c, row[c] ?? null]));

/** What an untagged match holds about its video's picture, or null. */
function pictureSetup(row) {
  const set = PICTURE_COLUMNS.filter((c) => row?.[c] != null);
  return set.length ? Object.fromEntries(set.map((c) => [c, row[c]])) : null;
}

/** Writes tagging (an object of TAG_COLUMNS) onto a match. */
function writeTagging(db, matchId, tags) {
  db.prepare(`UPDATE matches SET ${TAG_COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...TAG_COLUMNS.map((c) => (c === 'first_server' ? tags[c] ?? 'a' : tags[c] ?? null)), nowIso(), matchId);
}

const gamesOf = (row) => {
  try {
    return JSON.parse(row?.games ?? '[]');
  } catch {
    return [];
  }
};

/**
 * Game rows not tagged yet (game 2 and 3) start with the winner of the game
 * before serving (defaultServer), from the result as it is now: after an
 * import or an edit brings the result in or changes it.
 */
export function settleServers(db, { tournamentId = null, parentId = null }) {
  const rows = db.prepare(`SELECT id, game, games FROM matches WHERE game >= 2 AND rallies = '[]' AND ${tournamentId ? 'tournament_id' : 'parent_id'} = ?`)
    .all(tournamentId ?? parentId);
  const set = db.prepare('UPDATE matches SET first_server = ?, server_set = ? WHERE id = ?');
  for (const r of rows) {
    const known = resultServer(r.game, gamesOf(r));
    if (known) set.run(known, 1, r.id);
  }
}

/**
 * Players change ends after every game, so once one game's video says who is
 * at the near end when it starts, the match's other game videos (the same
 * camera) follow: the other team in the next game, the same in the one after
 * (also when a video starts mid-game, past a deciding game's change of ends).
 * `match` is that game's row as saved, with its nearAtStart.
 */
export function followEnds(db, match) {
  if (!match.game || !match.parentId || !match.nearAtStart) return;
  const rules = matchFormat(match);
  const from = startFor(match);
  const set = db.prepare('UPDATE matches SET near_at_start = ? WHERE id = ?');
  for (const row of db.prepare('SELECT * FROM matches WHERE parent_id = ? AND game >= 1 AND id <> ?').all(match.parentId, match.id)) {
    const other = matchFromRow(row);
    const near = endOf('a', startFor(other), from, match.nearAtStart, rules) === 'near' ? 'a' : 'b';
    if (near !== other.nearAtStart) set.run(near, other.id);
  }
}

/** A new game row takes its near end from another game of the match that has one. */
export function endsFromOtherGames(db, gameId) {
  const row = db.prepare(`SELECT o.* FROM matches g JOIN matches o ON o.parent_id = g.parent_id AND o.id <> g.id
    WHERE g.id = ? AND o.game >= 1 AND o.near_at_start IS NOT NULL ORDER BY o.updated_at DESC LIMIT 1`).get(gameId);
  if (row) followEnds(db, matchFromRow(row));
}

/** Clears a match back to untouched: no tagging, joined file, render or YouTube link. */
function clearMatch(db, matchId) {
  const row = db.prepare('SELECT game, games FROM matches WHERE id = ?').get(matchId);
  db.prepare(`UPDATE matches SET rallies = '[]', start_score = NULL, match_start = NULL, match_end = NULL, format = NULL, first_server = ?, server_set = ?,
      court_corners = NULL, near_at_start = NULL, track_path = NULL, tracked_at = NULL, board_style = NULL, inset = NULL, auto_tagged = NULL,
      source_path = NULL, output_path = NULL, rendered_at = NULL, highlights_path = NULL, highlights_at = NULL, render_options = NULL, highlights_options = NULL,
      youtube_url = NULL, uploaded_at = NULL, updated_at = ? WHERE id = ?`).run(defaultServer(row?.game ?? 0, gamesOf(row)), resultServer(row?.game ?? 0, gamesOf(row)) ? 1 : null, nowIso(), matchId);
}

/**
 * Unlinks a video. If that leaves its match with no video, the match's tagging
 * goes with the video (`carried_tagging`) and the match is cleared.
 * @returns {number|null} the match it was linked to.
 */
export function detachVideo(db, videoId) {
  const v = db.prepare('SELECT match_id FROM videos WHERE id = ?').get(videoId);
  if (!v?.match_id) return null;
  db.prepare('UPDATE videos SET match_id = NULL, part = 1 WHERE id = ?').run(videoId);
  const left = db.prepare('SELECT COUNT(*) AS n FROM videos WHERE match_id = ?').get(v.match_id).n;
  if (left === 0) {
    const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(v.match_id);
    const carried = hasTagging(row) ? pick(row) : pictureSetup(row);
    // Tagging a video already carries (the match had its own) isn't lost to a picture set up since.
    if (carried && (hasTagging(row) || !db.prepare('SELECT carried_tagging FROM videos WHERE id = ?').get(videoId).carried_tagging)) db.prepare('UPDATE videos SET carried_tagging = ? WHERE id = ?').run(JSON.stringify(carried), videoId);
    clearMatch(db, v.match_id);
  }
  return v.match_id;
}

/**
 * After videos are linked to a match: applies the tagging one of them carries,
 * when the match has none of its own.
 * @returns {{ moved: boolean, rallies: number }|null} null when none carried any.
 */
export function applyCarried(db, matchId, videoIds) {
  for (const id of videoIds) {
    const v = db.prepare('SELECT carried_tagging FROM videos WHERE id = ?').get(id);
    if (!v?.carried_tagging) continue;
    const tags = JSON.parse(v.carried_tagging);
    if (tags.rallies === undefined) { // only its picture's setup: fills what the match hasn't got
      const set = PICTURE_COLUMNS.filter((c) => tags[c] != null);
      if (set.length) db.prepare(`UPDATE matches SET ${set.map((c) => `${c} = COALESCE(${c}, ?)`).join(', ')}, updated_at = ? WHERE id = ?`).run(...set.map((c) => tags[c]), nowIso(), matchId);
      db.prepare('UPDATE videos SET carried_tagging = NULL WHERE id = ?').run(id);
      continue;
    }
    if (hasTagging(db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId))) return { moved: false, rallies: rallyCount(tags) };
    writeTagging(db, matchId, tags);
    db.prepare('UPDATE videos SET carried_tagging = NULL WHERE id = ?').run(id);
    return { moved: true, rallies: rallyCount(tags) };
  }
  return null;
}

/** Unlinks a video someone took off its match: scanning a folder won't link it by itself again. */
export function unlinkByHand(db, videoId) {
  const from = detachVideo(db, videoId);
  if (from) db.prepare('UPDATE videos SET no_auto = 1 WHERE id = ?').run(videoId);
  return from;
}

/**
 * Links a video to a match (or a game's row): off its old match first, then
 * any tagging it carries is applied.
 * @returns applyCarried's answer.
 */
export function linkVideo(db, matchId, videoId) {
  const row = db.prepare('SELECT match_id FROM videos WHERE id = ?').get(videoId);
  if (row?.match_id && row.match_id !== matchId) detachVideo(db, videoId);
  db.prepare('UPDATE videos SET match_id = ?, part = 1, no_auto = NULL WHERE id = ?').run(matchId, videoId);
  return applyCarried(db, matchId, [videoId]);
}

/** The row for one game of a match, made from the match the first time. */
export function gameRow(db, parentId, game) {
  const existing = db.prepare('SELECT id FROM matches WHERE parent_id = ? AND game = ?').get(parentId, game);
  if (existing) return existing.id;
  const games = JSON.parse(db.prepare('SELECT games FROM matches WHERE id = ?').get(parentId)?.games ?? '[]');
  db.prepare(`INSERT INTO matches (tournament_id, parent_id, game, match_date, match_time, starts_at, draw, round, round_label, court, duration, team_a, team_b, games, winner, be_games, be_winner, format, first_server, server_set)
    SELECT tournament_id, id, ?, match_date, match_time, starts_at, draw, round, round_label, court, duration, team_a, team_b, games, winner, be_games, be_winner, format, ?, ? FROM matches WHERE id = ? AND game = 0`)
    .run(game, defaultServer(game, games), resultServer(game, games) ? 1 : null, parentId);
  const id = db.prepare('SELECT id FROM matches WHERE parent_id = ? AND game = ?').get(parentId, game)?.id ?? null;
  if (id) endsFromOtherGames(db, id);
  return id;
}

// What a video's match holds that belongs to the video: its tagging, files, YouTube link and comment.
const UNIT_COLUMNS = [...TAG_COLUMNS, 'source_path', 'output_path', 'rendered_at', 'highlights_path', 'highlights_at', 'render_options', 'highlights_options', 'youtube_url', 'uploaded_at', 'comment'];

/** True for a whole match of one game played: its video goes to Game 1, never to the match. */
export const oneGame = (row) => Boolean(row && !row.game && gamesOf(row).length === 1);

/**
 * A match of one game takes its video as Game 1, the same as a match of more games filmed game by game.
 * Moves a video linked to such a whole match (from before this, or linked before its result came in) onto
 * the Game 1 row with everything done on it (tagging, render, YouTube link, comment); the match keeps its
 * star. Left alone when Game 1 already has a video or tagging of its own.
 * @returns {number} how many matches moved.
 */
export function oneGameToGameOne(db, { tournamentId = null, parentId = null } = {}) {
  const where = parentId ? 'm.id = ?' : tournamentId ? 'm.tournament_id = ?' : '1';
  const rows = db.prepare(`SELECT m.* FROM matches m WHERE ${where} AND m.game = 0 AND json_valid(m.games) AND json_array_length(m.games) = 1
      AND EXISTS (SELECT 1 FROM videos v WHERE v.match_id = m.id)`).all(...[parentId ?? tournamentId].filter((x) => x !== null));
  let moved = 0;
  for (const m of rows) {
    const game1 = db.prepare('SELECT * FROM matches WHERE parent_id = ? AND game = 1').get(m.id);
    if (game1 && (hasTagging(game1) || db.prepare('SELECT 1 FROM videos WHERE match_id = ?').get(game1.id))) continue;
    if (db.prepare('SELECT 1 FROM matches g JOIN videos v ON v.match_id = g.id WHERE g.parent_id = ?').get(m.id)) continue;
    moveToGameOne(db, m);
    moved++;
  }
  return moved;
}

/** Moves a whole match's video, with everything done on it, onto its Game 1 row; the match keeps its star. */
function moveToGameOne(db, m) {
  db.exec('BEGIN');
  try {
    const id = gameRow(db, m.id, 1);
    db.prepare(`UPDATE matches SET ${UNIT_COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...UNIT_COLUMNS.map((c) => (c === 'first_server' ? m[c] ?? 'a' : m[c] ?? null)), nowIso(), id);
    db.prepare('UPDATE videos SET match_id = ? WHERE match_id = ?').run(id, m.id);
    clearMatch(db, m.id);
    db.prepare('UPDATE matches SET comment = NULL WHERE id = ?').run(m.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * A later game's video is being linked to a match whose video is on the whole match: that video was
 * Game 1 only, so it moves to Game 1.
 * @returns {string|null} why it can't, or null once moved.
 */
export function wholeToGameOne(db, matchId) {
  const m = db.prepare('SELECT * FROM matches WHERE id = ? AND game = 0').get(matchId);
  const match = matchFromRow(m);
  if (match.startScore?.games?.length || replayMatch(match, matchFormat(match)).steps.some((s) => s.counted && s.before.games.length)) {
    return 'The match’s video is tagged past Game 1, so it holds more than one game and stays linked to the whole match.';
  }
  const game1 = db.prepare('SELECT * FROM matches WHERE parent_id = ? AND game = 1').get(matchId);
  if (game1 && (hasTagging(game1) || db.prepare('SELECT 1 FROM videos WHERE match_id = ?').get(game1.id))) {
    return 'Game 1 already has its own video or tagging, so the match’s video can’t move there. Unlink it first.';
  }
  moveToGameOne(db, m);
  return null;
}

/**
 * After a video linked to a whole match is split: part 1 goes to game 1, part 2 to game 2 (and so on), and the
 * original comes off the match (as by hand, so a scan doesn't link it back), free to go to the Recycle Bin.
 * The marked court and corner view go to each game, being the same camera; a shuttle track doesn't (its times
 * are the original's). Nothing happens when the match is tagged, rendered or on YouTube as one video (that
 * would be lost), when a game already has a video, or when there are more parts than games played.
 * @param {number} videoId the original
 * @param {number[]} partIds the new videos, in order
 * @returns {{ linked: { matchId, tournamentId, games: { game, id, videoId }[] } | null, note: string | null }}
 */
export function linkSplitParts(db, videoId, partIds) {
  const none = (note = null) => ({ linked: null, note });
  const v = db.prepare('SELECT match_id FROM videos WHERE id = ?').get(videoId);
  const match = v?.match_id ? db.prepare('SELECT * FROM matches WHERE id = ?').get(v.match_id) : null;
  if (!match || match.game !== 0 || partIds.length < 2) return none();
  const played = JSON.parse(match.games ?? '[]').length;
  const keep = 'The parts weren’t linked to the games, and the original stays linked to the match';
  if (played && partIds.length > played) return none(`${keep}: there are ${partIds.length} parts but the match had ${played} games.`);
  if (hasTagging(match)) return none(`${keep}: the whole match is tagged in that video. Link the parts by hand once you’re ready to tag each game.`);
  if (match.output_path || match.youtube_url) return none(`${keep}: the whole match is ${match.youtube_url ? 'on YouTube' : 'rendered'} from that video.`);
  const filmed = db.prepare('SELECT m.game FROM matches m JOIN videos x ON x.match_id = m.id WHERE m.parent_id = ? ORDER BY m.game').all(match.id).map((r) => r.game);
  if (filmed.length) return none(`${keep}: game ${filmed.join(' and ')} already ${filmed.length === 1 ? 'has a video' : 'have videos'}.`);
  const picture = Object.entries({ court_corners: match.court_corners, inset: match.inset }).filter(([, x]) => x != null);
  const games = [];
  db.exec('BEGIN');
  try {
    unlinkByHand(db, videoId);
    partIds.forEach((partId, i) => {
      const id = gameRow(db, match.id, i + 1);
      linkVideo(db, id, partId);
      if (picture.length) db.prepare(`UPDATE matches SET ${picture.map(([c]) => `${c} = COALESCE(${c}, ?)`).join(', ')} WHERE id = ?`).run(...picture.map(([, x]) => x), id);
      games.push({ game: i + 1, id, videoId: partId });
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { linked: { matchId: match.id, tournamentId: match.tournament_id, games }, note: null };
}

/** Moves tagging stranded on one match onto another (replacing its own only with `replace`). */
export function moveTagging(db, fromId, toId, { replace = false } = {}) {
  if (fromId === toId) return false;
  const from = db.prepare('SELECT * FROM matches WHERE id = ?').get(fromId);
  const to = db.prepare('SELECT * FROM matches WHERE id = ?').get(toId);
  if (!hasTagging(from) || !to || (hasTagging(to) && !replace)) return false;
  writeTagging(db, toId, pick(from));
  clearMatch(db, fromId);
  return true;
}

/** Matches in a tournament holding tagging but no video: where tagging can be brought from. */
export function strandedTagging(db, tournamentId, exceptId) {
  return db.prepare(`SELECT * FROM matches m WHERE tournament_id = ? AND id <> ?
      AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.match_id = m.id)
      AND (rallies <> '[]' OR start_score IS NOT NULL OR match_start IS NOT NULL OR match_end IS NOT NULL)
    ORDER BY match_date, match_time`).all(tournamentId, exceptId).filter(hasTagging);
}
