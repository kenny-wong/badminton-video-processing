// Words for the Tournaments page's "Get latest tournaments" button: its outcome
// (from importLatest in lib/player-import.js) and when it last ran.
// Tested in tests/latest-fetch.test.js.

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "5 Dec" for an ISO time, on the UK calendar. */
export function fetchedDay(iso) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(t));
}

/** One sentence for the outcome: new tournaments, updated ones, what couldn't be read. */
export function latestSummary(r) {
  const parts = [];
  parts.push(r.imported.length ? `Added ${plural(r.imported.length, 'new tournament')}` : 'No new tournaments');
  if (r.updated.length) parts.push(`updated ${plural(r.updated.length, 'tournament')} still waiting for results`);
  let text = `${parts.join(', ')}.`;
  if (r.skipped.length) text += ` ${plural(r.skipped.length, 'tournament')} couldn’t be read (no Badminton England page, or it didn’t answer).`;
  if (r.failedPlayers.length) text += ` badminfo didn’t answer for ${r.failedPlayers.map((p) => p.name).join(', ')}.`;
  return text;
}

/** The hint under the button. */
export function latestHint(last) {
  const when = fetchedDay(last?.at);
  return `${when ? `Last fetched ${when}. ` : ''}Brings in the tournaments everyone on your Players list has entered since then, upcoming ones too, and results still missing.`;
}
