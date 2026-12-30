// A smaller copy of a finished video for WhatsApp: H.264 and AAC in an MP4,
// under the 180 MB WhatsApp for Windows says it takes, at as high a resolution
// as that allows. The one copy can be attached as a video (it plays in the chat,
// though WhatsApp may shrink it) or as a Document (it arrives as it is).
// The plan is pure (tests/whatsapp.test.js); makeCopy runs FFmpeg.

import { existsSync, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { probe, run } from './ffmpeg.js';
import { describe } from './media.js';
import { downloadName, safeName } from './naming.js';
import { outputFps } from './render.js';

export const LIMIT = 180e6;
const TARGET = 172e6; // room for the MP4's own tables and an encoder running a little over
const STEPS = [[1080, 1500], [720, 500], [480, 250], [360, 100]]; // the picture's shorter side, and the least video kbit/s for it
const AUDIO = 128;
const MOST = 6000; // video kbit/s: a short clip needs no more

const even = (x) => Math.max(2, Math.round(x / 2) * 2);

/**
 * How to encode `source` ({ duration, width, height, fps }):
 * { width, height, fps, audio, kbps }, never bigger than the source. Throws when it can't fit.
 */
export function whatsappPlan({ duration, width, height, fps }) {
  const seconds = Math.max(1, duration || 0);
  const kbps = Math.min(MOST, Math.floor((TARGET * 8) / seconds / 1000) - AUDIO);
  const step = STEPS.find(([, least]) => kbps >= least);
  if (!step) throw new Error('This video is too long to fit in 180 MB.');
  const k = Math.min(1, step[0] / Math.min(width, height));
  return { width: even(width * k), height: even(height * k), fps: Math.min(30, outputFps(fps)), audio: AUDIO, kbps };
}

/** FFmpeg's arguments for `pass` 1 or 2 (`log` names the pass files). */
export function whatsappArgs({ src, out, plan, hasAudio = true, pass, log = 'pass' }) {
  const video = ['-map', '0:v:0', '-vf', `scale=${plan.width}:${plan.height}:flags=lanczos,fps=${plan.fps}`,
    '-c:v', 'libx264', '-preset', 'medium', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-b:v', `${plan.kbps}k`, '-maxrate', `${Math.round(plan.kbps * 1.5)}k`, '-bufsize', `${plan.kbps * 3}k`,
    '-pass', String(pass), '-passlogfile', log];
  if (pass === 1) return ['-y', '-i', src, ...video, '-an', '-f', 'null', '-'];
  const audio = hasAudio ? ['-map', '0:a:0?', '-c:a', 'aac', '-b:a', `${plan.audio}k`, '-ac', '2'] : ['-an'];
  // No chapters or tags: only the picture and the sound go.
  return ['-y', '-i', src, ...video, ...audio, '-map_chapters', '-1', '-map_metadata', '-1', '-movflags', '+faststart', out];
}

/** Where a finished file's WhatsApp copy is kept: in the match's work folder, so asking again is instant. */
export const copyPath = (settings, matchId, key) => join(settings.outputFolder, '.work', `match-${matchId}`, 'whatsapp',
  `${safeName(key.replace(/\.mp4$/i, ''), 80)} - ${LIMIT / 1e6}MB.mp4`);

/** True when the copy is there and was made after the file it copies (a new render makes it old). */
export const copyIsFresh = (copy, src) => existsSync(copy) && existsSync(src) && statSync(copy).mtimeMs >= statSync(src).mtimeMs;

/** The name a copy is downloaded under. */
export const copyName = (title, options) => downloadName(title, options).replace(/\.mp4$/, ' (WhatsApp).mp4');

/** Makes the copy of `src` at `out` (kept when already made). Returns { size, width, height }. */
export async function makeCopy(tools, src, out, { signal, job }) {
  const info = describe(await probe(tools, src), basename(src), Date.now());
  const plan = whatsappPlan(info);
  const done = () => ({ size: statSync(out).size, width: plan.width, height: plan.height });
  if (copyIsFresh(out, src)) return done();
  const dir = dirname(out);
  await mkdir(dir, { recursive: true });
  const partial = out.replace(/\.mp4$/, '.partial.mp4');
  const log = `${basename(out, '.mp4')}.pass`; // a bare name: FFmpeg runs in the folder
  const encode = (pass, from, share) => run(tools, whatsappArgs({ src, out: partial, plan, hasAudio: info.hasAudio, pass, log }), {
    cwd: dir, signal, onProgress: (s) => { job.progress = from + share * Math.min(1, s / info.duration); },
  });
  try {
    job.message = `Making a ${Math.min(plan.width, plan.height)}p copy (first pass)`;
    await encode(1, 0, 0.3);
    job.message = 'Making the copy';
    await encode(2, 0.3, 0.7);
    // Rarely over: once more, a little smaller.
    if (statSync(partial).size > LIMIT * 0.98) {
      plan.kbps = Math.floor(plan.kbps * 0.92);
      job.message = 'A little too big: making it again';
      await encode(2, 0.3, 0.7);
    }
    await rename(partial, out);
  } finally {
    for (const file of [partial, join(dir, `${log}-0.log`), join(dir, `${log}-0.log.mbtree`)]) await rm(file, { force: true });
  }
  return done();
}
