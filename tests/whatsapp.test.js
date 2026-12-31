import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { copyIsFresh, copyName, copyPath, LIMIT, oldCopyPaths, whatsappArgs, whatsappPlan } from '../lib/whatsapp.js';

const TEN_MINUTES = { duration: 616, width: 1920, height: 1080, fps: 30.003 };

test('a ten-minute match stays 1080p with a bitrate that fits 180 MB', () => {
  const plan = whatsappPlan(TEN_MINUTES);
  assert.deepEqual([plan.width, plan.height, plan.fps, plan.audio], [1920, 1080, 30, 128]);
  assert.ok((plan.kbps + plan.audio) * 1000 * 616 / 8 < LIMIT);
  assert.ok(plan.kbps > 2000);
});

test('longer videos step down in resolution, and far too long ones are refused', () => {
  assert.equal(whatsappPlan({ ...TEN_MINUTES, duration: 20 * 60 }).height, 720);
  assert.equal(whatsappPlan({ ...TEN_MINUTES, duration: 40 * 60 }).height, 480);
  assert.equal(whatsappPlan({ ...TEN_MINUTES, duration: 90 * 60 }).height, 360);
  assert.throws(() => whatsappPlan({ ...TEN_MINUTES, duration: 3 * 3600 }), /too long/);
});

test('upright and small pictures: the shorter side counts, never made bigger', () => {
  const upright = whatsappPlan({ duration: 20, width: 1080, height: 1920, fps: 60 });
  assert.deepEqual([upright.width, upright.height, upright.fps, upright.kbps], [1080, 1920, 30, 6000]);
  const small = whatsappPlan({ duration: 20, width: 848, height: 480, fps: 30 });
  assert.deepEqual([small.width, small.height], [848, 480]);
});

test('FFmpeg arguments: H.264 and AAC with the index first; the first pass writes nothing', () => {
  const plan = whatsappPlan(TEN_MINUTES);
  const second = whatsappArgs({ src: 'in.mp4', out: 'out.mp4', plan, pass: 2 });
  for (const arg of ['libx264', 'yuv420p', 'aac', '+faststart', 'scale=1920:1080:flags=lanczos,fps=30']) assert.ok(second.includes(arg), arg);
  assert.equal(second.at(-1), 'out.mp4');
  const first = whatsappArgs({ src: 'in.mp4', out: 'out.mp4', plan, pass: 1 });
  assert.deepEqual(first.slice(-3), ['-f', 'null', '-']);
  assert.ok(!first.includes('aac'));
});

test('with a cover, the title card from the video is held over the start', () => {
  const args = whatsappArgs({ src: 'in.mp4', out: 'out.mp4', plan: whatsappPlan(TEN_MINUTES), pass: 2, cover: true });
  assert.match(args[args.indexOf('-filter_complex') + 1], /trim=end_frame=1.*overlay=eof_action=repeat:enable='lt\(t,0\.5\)'/);
  assert.deepEqual(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 4), ['-ss', '0.5', '-i', 'in.mp4']);
  assert.ok(args.includes('0:a:0?'));
});

test('copies are named after the title, kept per file, and made again after a new render', () => {
  assert.equal(copyName('Lee / Ho v Ng: 21-15'), 'Lee & Ho v Ng - 21-15 (WhatsApp).mp4');
  assert.equal(copyPath({ outputFolder: 'out' }, 7, 'clip:Rally 05.mp4'), join('out', '.work', 'match-7', 'whatsapp', 'clip Rally 05 - WhatsApp 2.mp4'));
  assert.deepEqual(oldCopyPaths({ outputFolder: 'out' }, 7, 'video'), ['180MB', 'WhatsApp'].map((end) => join('out', '.work', 'match-7', 'whatsapp', `video - ${end}.mp4`)));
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
