import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { copyIsFresh, copyName, copyPath, coverCard, LIMIT, oldCopyPath, whatsappArgs, whatsappPlan } from '../lib/whatsapp.js';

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

test('a cover with the players and the result is laid over the first second only', () => {
  const cover = coverCard({
    tournament: { name: 'Test Open' }, match: { draw: 'MD', round: 'Final', teamA: ['Ann Lee', 'Bea Ho'], teamB: ['Cat Ng', 'Dee Wu'], winner: 2 },
    games: [[15, 21], [18, 21]], format: { points: 21, cap: 30, bestOf: 3 }, style: { box: '#102030' },
  });
  const ass = cover.ass({ width: 1280, height: 720 });
  for (const text of ['CAT NG / DEE WU WIN', 'v ANN LEE / BEA HO', '0:00:01.00']) assert.ok(ass.includes(text), text);
  assert.match(ass, /21.15/);
  const args = whatsappArgs({ src: 'in.mp4', out: 'out.mp4', plan: whatsappPlan(TEN_MINUTES), pass: 2, cover: { colour: cover.colour, file: 'c.ass' } });
  const filters = args[args.indexOf('-vf') + 1];
  assert.match(filters, /drawbox=.*color=0x102030.*enable='lt\(t,1\)',ass=c\.ass/);
});

test('copies are named after the title, kept per file, and made again after a new render', () => {
  assert.equal(copyName('Lee / Ho v Ng: 21-15'), 'Lee & Ho v Ng - 21-15 (WhatsApp).mp4');
  assert.equal(copyPath({ outputFolder: 'out' }, 7, 'clip:Rally 05.mp4'), join('out', '.work', 'match-7', 'whatsapp', 'clip Rally 05 - WhatsApp.mp4'));
  assert.equal(oldCopyPath({ outputFolder: 'out' }, 7, 'video'), join('out', '.work', 'match-7', 'whatsapp', 'video - 180MB.mp4'));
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
