import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderSummary } from '../public/shared/render-options.js';

const OPTIONS = {
  highlights: false, cut: true, pre: 1.5, post: 1.5, scoreboard: { layout: 'international', corner: 'tl' },
  titleCard: true, endCard: true, cardStats: true, replays: false, cornerView: false, removeVoices: false,
  logo: false, music: null, width: 1920, height: 1080, fps: 30.003, maxRate: 0, hdrLook: null,
};

test('a render’s options in words: what went in, then what didn’t', () => {
  assert.deepEqual(renderSummary(OPTIONS), {
    used: ['Cut to the rallies (1.5 s before, 1.5 s after)', 'Scoreboard: International broadcast, top left', 'Title card',
      'End card with the longest rally and best run', '1920×1080, 30 fps'],
    off: ['replays', 'corner view', 'voice removal', 'logo', 'music'],
  });
});

test('highlights, an uncut render and the rarer options', () => {
  assert.equal(renderSummary({ ...OPTIONS, highlights: true, cut: false }).used[0], '★ rallies only (1.5 s before, 1.5 s after)');
  const all = renderSummary({ ...OPTIONS, cut: false, scoreboard: null, cardStats: false, cornerView: true, music: 'song.mp3', maxRate: 8, hdrLook: 'bright' });
  assert.ok(all.off.includes('cutting') && all.off.includes('scoreboard'));
  assert.deepEqual(all.used, ['Title card', 'End card', 'Corner view', 'Music: song.mp3', '1920×1080, 30 fps, at most 8 Mbit/s', 'HDR look: bright']);
});

test('a render from before the options were noted has none', () => {
  assert.equal(renderSummary(null), null);
});
