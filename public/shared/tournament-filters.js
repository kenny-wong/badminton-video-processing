// The Tournaments page's filters: age group, grade and players, several of each.
// Choices in one row add up (U15 or U17); the rows narrow each other (U15, and Silver).
// Shared by the page and the server; tested in tests/tournament-filters.test.js.

export const OTHER = 'other';

const METALS = ['bronze', 'silver', 'gold'];
const LABELS = {
  senior: 'Senior', shires: 'Shires League', bronze: 'Bronze', silver: 'Silver', gold: 'Gold',
  restricted: 'Restricted', nationals: 'Nationals', camps: 'Camps', [OTHER]: 'Others',
};
const uniq = (list) => [...new Set(list)];

/** The age groups written in a text, as 'u15': "U13", "u15", "U15B", "U14-U16", "Under 19". */
function agesIn(text) {
  return [...String(text ?? '').matchAll(/\b(?:u|under\s)\s?(\d{1,2})(?!\d)/gi)].map((m) => `u${Number(m[1])}`);
}

/**
 * A tournament's age groups: from its name, else from its draws ("U13 GS"), else ['other'].
 * A league's team match is its own group, whatever its age: ['shires'].
 */
export function agesOf({ name, league }, draws = []) {
  if (league) return [league];
  const named = agesIn(name);
  if (/\bseniors?\b/i.test(name)) named.push('senior');
  if (named.length) return uniq(named);
  const drawn = uniq(draws.flatMap(agesIn));
  return drawn.length ? drawn : [OTHER];
}

/** A tournament's grades, from its name ("U15 Silver", or the short "U15B"), else ['other']. */
export function gradesOf({ name }) {
  const text = String(name ?? '');
  const metals = METALS.filter((g) => new RegExp(`\\b${g}\\b`, 'i').test(text) || new RegExp(`\\bu\\d{1,2}${g[0]}\\b`, 'i').test(text));
  if (metals.length) return metals;
  const tier = /\btier\s*(\d)\b/i.exec(text);
  if (tier) return [`tier-${tier[1]}`];
  if (/\brestricted\b/i.test(text)) return ['restricted'];
  if (/\bnationals?\b/i.test(text)) return ['nationals'];
  if (/\b(camp|collab|collaboration|development day)\b/i.test(text)) return ['camps'];
  return [OTHER];
}

/** What a filter button says. */
export function filterLabel(value) {
  if (/^u\d+$/.test(value)) return value.toUpperCase();
  if (value.startsWith('tier-')) return `Tier ${value.slice(5)}`;
  return LABELS[value] ?? value;
}

const AGE_LAST = ['senior', 'shires', OTHER];
const ageRank = (v) => (/^u\d+$/.test(v) ? Number(v.slice(1)) : 100 + AGE_LAST.indexOf(v));
const GRADE_ORDER = [...METALS, 'tier', 'restricted', 'nationals', 'camps', OTHER];
const gradeRank = (v) => GRADE_ORDER.indexOf(v.replace(/-\d$/, ''));

/** The age groups and grades there are among these tournaments, in the order to show them. */
export function filterOptions(tournaments) {
  const all = (key, rank) => uniq(tournaments.flatMap((t) => t[key])).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return { ages: all('ages', ageRank), grades: all('grades', gradeRank) };
}

/**
 * Whether a tournament ({ ages, grades, players }) passes the choices ({ ages, grades, players },
 * an empty list = no filter). `skip` leaves one row out, for that row's own counts.
 */
export function passesFilters(t, chosen, skip = null) {
  return ['ages', 'grades', 'players'].every((row) => row === skip || !chosen[row].length || chosen[row].some((v) => t[row].includes(v)));
}

/** How many tournaments each option of a row would show, with the other rows' choices kept. */
export function optionCounts(tournaments, chosen, row) {
  const counts = new Map();
  for (const t of tournaments) if (passesFilters(t, chosen, row)) for (const v of t[row]) counts.set(v, (counts.get(v) ?? 0) + 1);
  return counts;
}

/**
 * The saved choices, read back: what no longer exists is dropped. Without any, `old` is the
 * single choice the page kept before 2.4.0 ('group' | 'all' | 'favs' | a player's key).
 */
export function readChoices(saved, { ages, grades, players }, old = '') {
  const keep = (list, options) => (Array.isArray(list) ? options.filter((v) => list.includes(v)) : []);
  if (saved && typeof saved === 'object') {
    return { ages: keep(saved.ages, ages), grades: keep(saved.grades, grades), players: keep(saved.players, players), grouped: saved.grouped !== false };
  }
  return { ages: [], grades: [], players: old === 'favs' ? [...players] : players.filter((k) => String(k) === old), grouped: !old || old === 'group' };
}

/**
 * The progress of the chosen players' matches together. `sets` are the counts per group of
 * favourites in a match ([{ keys, counts }]), so a match two of them played counts once.
 */
export function progressOf(sets, keys, none) {
  const sum = { ...none };
  for (const s of sets ?? []) {
    if (!s.keys.some((k) => keys.includes(k))) continue;
    for (const [k, n] of Object.entries(s.counts)) if (k !== 'total') sum[k] = (sum[k] ?? 0) + n;
  }
  return sum;
}
