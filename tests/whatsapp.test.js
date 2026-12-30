import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { copyIsFresh, copyName, copyPath, whatsappArgs, whatsappPlan } from '../lib/whatsapp.js';

const TEN_MINUTES = { duration: 616, width: 1920, height: 1080, fps: 30.003 };

test('the video copy is 720p with a bitrate that fits 64 MB', () => {
  const plan = whatsappPlan(TEN_MINUTES, 'video');
  assert.deepEqual([plan.width, plan.height, plan.fps, plan.audio], [1280, 720, 30, 96]);
  assert.ok((plan.kbps + plan.audio) * 1000 * 616 / 8 < 64e6);
  assert.ok(plan.kbps > 650);
});

test('longer videos step down in resolution, and far too long ones are refused', () => {
  assert.equal(whatsappPlan({ ...TEN_MINUTES, duration: 1200 }, 'video').height, 480);
  assert.equal(whatsappPlan({ ...TEN_MINUTES, duration: 2400 }, 'video').height, 360);
  assert.throws(() => whatsappPlan({ ...TEN_MINUTES, duration: 7200 }, 'video'), /too long/);
});

test('upright and small pictures: the shorter side counts, never made bigger', () => {
  const upright = whatsappPlan({ duration: 20, width: 1080, height: 1920, fps: 60 }, 'video');
  assert.deepEqual([upright.width, upright.height, upright.fps, upright.kbps], [720, 1280, 30, 5000]);
  const small = whatsappPlan({ duration: 20, width: 848, height: 480, fps: 30 }, 'video');
  assert.deepEqual([small.width, small.height], [848, 480]);
});

test('the document copy keeps the resolution and frame rate, and stays under 2 GB', () => {
  const plan = whatsappPlan({ ...TEN_MINUTES, fps: 60 }, 'document');
  assert.deepEqual([plan.width, plan.height, plan.fps, plan.crf, plan.maxrate], [1920, 1080, 60, 23, 8000]);
  const long = whatsappPlan({ ...TEN_MINUTES, duration: 3600 }, 'document');
  assert.ok((long.maxrate + long.audio) * 1000 * 3600 / 8 < 2e9);
});

test('FFmpeg arguments: H.264 and AAC with the index first; the first pass writes nothing', () => {
  const plan = whatsappPlan(TEN_MINUTES, 'video');
  const second = whatsappArgs({ src: 'in.mp4', out: 'out.mp4', plan, pass: 2 });
  for (const arg of ['libx264', 'yuv420p', 'aac', '+faststart', 'scale=1280:720:flags=lanczos,fps=30']) assert.ok(second.includes(arg), arg);
  assert.equal(second.at(-1), 'out.mp4');
  const first = whatsappArgs({ src: 'in.mp4', out: 'out.mp4', plan, pass: 1 });
  assert.deepEqual(first.slice(-3), ['-f', 'null', '-']);
  assert.ok(!first.includes('aac'));
  const document = whatsappArgs({ src: 'in.mp4', out: 'out.mp4', plan: whatsappPlan(TEN_MINUTES, 'document') });
  assert.ok(document.includes('-crf') && !document.includes('-pass'));
});

test('copies are named after the title, kept per file and mode, and made again after a new render', () => {
  assert.equal(copyName('Lee / Ho v Ng: 21-15', 'video'), 'Lee & Ho v Ng - 21-15 (WhatsApp).mp4');
  assert.match(copyName('Lee v Ho', 'document'), / \(WhatsApp, full size\)\.mp4$/);
  assert.equal(copyPath({ outputFolder: 'out' }, 7, 'clip:Rally 05.mp4', 'video'), join('out', '.work', 'match-7', 'whatsapp', 'clip Rally 05 - video.mp4'));
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-test-'));
  const [src, copy] = [join(dir, 'render.mp4'), join(dir, 'copy.mp4')];
  writeFileSync(src, 'a');
  assert.equal(copyIsFresh(copy, src), false);
  writeFileSync(copy, 'b');
  utimesSync(src, new Date('2026-12-30T10:00:00Z'), new Date('2026-12-30T10:00:00Z'));
  utimesSync(copy, new Date('2026-12-30T11:00:00Z'), new Date('2026-12-30T11:00:00Z'));
  assert.equal(copyIsFresh(copy, src), true);
  utimesSync(src, new Date('2026-12-30T12:00:00Z'), new Date('2026-12-30T12:00:00Z'));
  assert.equal(copyIsFresh(copy, src), false);
});
