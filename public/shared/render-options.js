// What a rendered video was made with, in words. The render notes it on the
// match (lib/pipeline.js); the editor shows it beside the chosen file.
// No DOM code here; tested in tests/render-options.test.js.

import { CORNERS, LAYOUTS } from './board.js';

/**
 * @param {object|null} o { highlights, cut, pre, post, scoreboard: { layout, corner }|null, titleCard, endCard, cardStats,
 *   replays, cornerView, removeVoices, logo, music, width, height, fps, maxRate, hdrLook }
 * @returns {{ used: string[], off: string[] }|null} what went in and what didn't; null for a render made before this was noted.
 */
export function renderSummary(o) {
  if (!o) return null;
  const used = [];
  const off = [];
  const part = (on, text, name) => (on ? used.push(text) : off.push(name));
  const padding = `${o.pre} s before, ${o.post} s after`;
  if (o.highlights) used.push(`★ rallies only (${padding})`);
  else part(o.cut, `Cut to the rallies (${padding})`, 'cutting');
  const board = o.scoreboard;
  part(board, board && `Scoreboard: ${(LAYOUTS[board.layout] ?? board.layout).replace(/ \(.*\)$/, '')}, ${(CORNERS[board.corner] ?? board.corner).toLowerCase()}`, 'scoreboard');
  part(o.titleCard, 'Title card', 'title card');
  part(o.endCard, o.cardStats ? 'End card with the longest rally and best run' : 'End card', 'end card');
  part(o.replays, 'Slow-motion replays of ★ rallies', 'replays');
  part(o.cornerView, 'Corner view', 'corner view');
  part(o.removeVoices, 'Voices removed', 'voice removal');
  part(o.logo, 'Logo', 'logo');
  part(o.music, `Music: ${o.music}`, 'music');
  used.push(`${o.width}×${o.height}, ${Math.round(o.fps)} fps${o.maxRate ? `, at most ${o.maxRate} Mbit/s` : ''}`);
  if (o.hdrLook) used.push(`HDR look: ${o.hdrLook}`);
  return { used, off };
}
