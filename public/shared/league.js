// The Shires League (Badminton England's junior county league). One team match
// (county v county on a day) is one entry in the app, tagged "Shire"; its
// `league` is 'shires' and its `beId` '<BE league id>:<BE match number>'.
// Shared by the page and the server; tested in tests/shires.test.js.

export const LEAGUE_TAG = { shires: { text: 'Shire', title: 'Shires League team match' } };

/** BE's page of one team match, from a league entry's beId. */
export function teamMatchUrl(beId) {
  const [league, match] = String(beId).split(':');
  return `https://be.tournamentsoftware.com/sport/teammatch.aspx?id=${league.toUpperCase()}&match=${match}`;
}

/** Badminton England's page of an imported tournament or league entry; null for one made by hand. */
export function beUrl(tournament) {
  if (!tournament?.beId) return null;
  return tournament.league ? teamMatchUrl(tournament.beId) : `https://be.tournamentsoftware.com/tournament/${tournament.beId}`;
}
