// A smaller copy of a finished video for WhatsApp: H.264 and AAC in an MP4.
// Sent as a video it plays in the chat: WhatsApp keeps at most 720p, and takes
// up to 64 MB everywhere (more only on some connections). Sent as a Document it
// arrives as it is, so that copy keeps the full resolution (up to 2 GB).
// The plan is pure (tests/whatsapp.test.js); makeCopy runs FFmpeg.

import { existsSync, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { probe, run } from './ffmpeg.js';
import { describe } from './media.js';
import { downloadName, safeName } from './naming.js';
import { outputFps } from './render.js';

export const MODES = ['video', 'document'];
export const VIDEO_LIMIT = 64e6;
const VIDEO_TARGET = 61e6; // room for the MP4's own tables and an encoder running a little over
const DOCUMENT_LIMIT = 1.9e9;
const STEPS = [[720, 500], [480, 250], [360, 100]]; // the picture's shorter side, and the least video kbit/s for it

const even = (x) => Math.max(2, Math.round(x / 2) * 2);

/**
 * How to encode `source` ({ duration, width, height, fps }) for a mode:
 * { width, height, fps, audio (kbit/s) } with `kbps` (video mode, two passes to
 * hit the size) or `crf` and `maxrate` (document mode). Throws when it can't fit.
 */
export function whatsappPlan({ duration, width, height, fps }, mode) {
  const seconds = Math.max(1, duration || 0);
  if (mode === 'document') {
    const audio = 128;
    return { width: even(width), height: even(height), fps: outputFps(fps), audio, crf: 23, maxrate: Math.min(8000, Math.floor((DOCUMENT_LIMIT * 8) / seconds / 1000) - audio) };
  }
  const audio = 96;
  const kbps = Math.min(5000, Math.floor((VIDEO_TARGET * 8) / seconds / 1000) - audio);
  const step = STEPS.find(([, least]) => kbps >= least);
  if (!step) throw new Error('This video is too long to fit in 64 MB. Choose the full resolution copy and send it as a Document.');
  const k = Math.min(1, step[0] / Math.min(width, height));
  return { width: even(width * k), height: even(height * k), fps: Math.min(30, outputFps(fps)), audio, kbps };
}

/** FFmpeg's arguments: `pass` 1 or 2 for the video copy (`log` names the pass files), none for the document copy. */
export function whatsappArgs({ src, out, plan, hasAudio = true, pass = null, log = 'pass' }) {
  const video = ['-map', '0:v:0', '-vf', `scale=${plan.width}:${plan.height}:flags=lanczos,fps=${plan.fps}`,
    '-c:v', 'libx264', '-preset', 'medium', '-profile:v', 'high', '-pix_fmt', 'yuv420p'];
  const rate = plan.kbps
    ? ['-b:v', `${plan.kbps}k`, '-maxrate', `${Math.round(plan.kbps * 1.5)}k`, '-bufsize', `${plan.kbps * 3}k`]
    : ['-crf', String(plan.crf), '-maxrate', `${plan.maxrate}k`, '-bufsize', `${plan.maxrate * 2}k`];
  const passes = pass ? ['-pass', String(pass), '-passlogfile', log] : [];
  if (pass === 1) return ['-y', '-i', src, ...video, ...rate, ...passes, '-an', '-f', 'null', '-'];
  const audio = hasAudio ? ['-map', '0:a:0?', '-c:a', 'aac', '-b:a', `${plan.audio}k`, '-ac', '2'] : ['-an'];
  // No chapters or tags: only the picture and the sound go.
  return ['-y', '-i', src, ...video, ...rate, ...passes, ...audio, '-map_chapters', '-1', '-map_metadata', '-1', '-movflags', '+faststart', out];
}

/** Where a finished file's WhatsApp copy is kept: in the match's work folder, so asking again is instant. */
export const copyPath = (settings, matchId, key, mode) => join(settings.outputFolder, '.work', `match-${matchId}`, 'whatsapp',
  `${safeName(key.replace(/\.mp4$/i, ''), 80)} - ${mode}.mp4`);

/** True when the copy is there and was made after the file it copies (a new render makes it old). */
export const copyIsFresh = (copy, src) => existsSync(copy) && existsSync(src) && statSync(copy).mtimeMs >= statSync(src).mtimeMs;

/** The name a copy is downloaded under. */
export const copyName = (title, mode, options) => downloadName(title, options).replace(/\.mp4$/, mode === 'video' ? ' (WhatsApp).mp4' : ' (WhatsApp, full size).mp4');

/** Makes the copy of `src` at `out` (kept when already made). Returns { size, width, height }. */
export async function makeCopy(tools, src, out, mode, { signal, job }) {
  const info = describe(await probe(tools, src), basename(src), Date.now());
  const plan = whatsappPlan(info, mode);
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
    if (plan.kbps) {
      job.message = `Making a ${plan.height > plan.width ? plan.width : plan.height}p copy (first pass)`;
      await encode(1, 0, 0.3);
      job.message = 'Making the copy';
      await encode(2, 0.3, 0.7);
      // Rarely over: once more, a little smaller.
      if (statSync(partial).size > VIDEO_LIMIT) {
        plan.kbps = Math.floor(plan.kbps * 0.9);
        job.message = 'A little too big: making it again';
        await encode(2, 0.3, 0.7);
      }
    } else {
      job.message = 'Making the copy';
      await encode(null, 0, 1);
    }
    await rename(partial, out);
  } finally {
    for (const file of [partial, join(dir, `${log}-0.log`), join(dir, `${log}-0.log.mbtree`)]) await rm(file, { force: true });
  }
  return done();
}
