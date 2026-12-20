import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fetchedDay, latestHint, latestSummary } from '../public/shared/latest-fetch.js';

const none = { imported: [], updated: [], skipped: [], failedPlayers: [] };

test('the outcome of Get latest tournaments in one sentence', () => {
  assert.equal(latestSummary(none), 'No new tournaments.');
  assert.equal(latestSummary({ ...none, imported: [{}], updated: [{}, {}] }), 'Added 1 new tournament, updated 2 tournaments still waiting for results.');
  assert.equal(latestSummary({ ...none, imported: [{}, {}], skipped: [{}], failedPlayers: [{ name: 'Cara Fox' }] }),
    'Added 2 new tournaments. 1 tournament couldn’t be read (no Badminton England page, or it didn’t answer). badminfo didn’t answer for Cara Fox.');
});

test('the hint says when the tournaments were last fetched, on the UK calendar', () => {
  assert.equal(fetchedDay('2026-11-05T01:33:54Z'), '5 Nov 2026');
  assert.equal(fetchedDay('2026-06-30T23:30:00Z'), '1 Jul 2026', 'British Summer Time');
  assert.equal(fetchedDay(null), '');
  assert.match(latestHint({ at: '2026-11-05T01:33:54Z' }), /^Last fetched 5 Nov 2026\. Brings in/);
  assert.match(latestHint(null), /^Brings in/);
});
