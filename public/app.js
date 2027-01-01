// The page: a hash router and the views. The match editor is in editor.js.
//   #/            tournaments, import, scan
//   #/t/<id>      a tournament's matches and their videos
//   #/m/<id>      the match editor
//   #/players     favourite players (★) and a search of everyone (players-page.js)
//   #/p/<id>      one player, by badminfo id
//   #/videos      every tournament's videos, and #/videos/<id> one tournament's: its folder, scan, links (videos-page.js)
//   #/tools       merge videos, split one (tools-page.js)
//   #/jobs        background jobs (jobs-page.js)
//   #/releases    release notes, from the header's version (releases-page.js)
//   #/settings    folders, cutting, scoreboard, output

import { h, fill, when, day, megabytes, gamesView, openButtons, resultPill, leaguePill } from './dom.js';
import { api, waitJob } from './api.js';
import { analysisPanel } from './analysis-panel.js';
import { plannerPanel } from './planner-panel.js';
import { boardNames, NAME_STYLES, namesMatch, teamName } from './shared/names.js';
import { gamesText } from './shared/score.js';
import { reRendered } from './shared/video-files.js';
import { clock } from './shared/time.js';
import { renderEditor } from './editor.js';
import { icon } from './icons.js';
import { dropMissing, tournamentHero, illustratedEmpty } from './visuals.js';
import { errorNotice } from './notice.js';
import { customTournamentPanel } from './custom-tournament.js';
import { boardFlags, boardHeading, CORNERS, FONTS, HEADINGS, LAYOUTS, PRESETS } from './shared/board.js';
import { boardPreview } from './board-preview.js';
import { renderPlayer, renderPlayers } from './players-page.js';
import { passesStars, percents, resultLabel, starredUnits } from './shared/players.js';
import { renderJobs, watchJobs } from './jobs-page.js';
import { renderReleases } from './releases-page.js';
import { renderTools } from './tools-page.js';
import { renderTournamentVideos, renderVideos, scanNotice } from './videos-page.js';
import { matchStar } from './match-star.js';
import { correctedTitle, openScoreDialog } from './score-dialog.js';
import { doubtNotice } from './link-doubts.js';
import { courtDisplay } from './shared/venues.js';
import { latestHint, latestSummary } from './shared/latest-fetch.js';
import { beUrl } from './shared/league.js';
import { filterLabel, filterOptions, optionCounts, passesFilters, progressOf, readChoices } from './shared/tournament-filters.js';
import { updatedSince, versionAdvice } from './shared/version.js';
import { backLinks, pageShown } from './nav.js';
import { readPrefs as readUploadPrefs } from './youtube-panel.js';
import { signinNotice, youtubeStatus } from './youtube-signin.js';
import { shareButton } from './share-dialog.js';
import { openVideoPicker } from './video-picker.js';

const main = document.getElementById('app');
let leaving = null; // cleanup for the current view (the editor's key handler, timers)

// Light, dark, or as Windows is set (the default), per device.
const THEME_KEY = 'badminton-video:theme:v1';
const THEMES = { auto: 'Auto', light: 'Light', dark: 'Dark' };
function setTheme(theme) {
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const btn = document.getElementById('theme');
  if (btn) {
    btn.textContent = THEMES[theme];
    btn.title = `Theme: ${THEMES[theme]} (click to change)`;
  }
}
let theme = 'auto';
try {
  theme = Object.hasOwn(THEMES, localStorage.getItem(THEME_KEY)) ? localStorage.getItem(THEME_KEY) : 'auto';
} catch { /* storage blocked */ }
setTheme(theme);
document.getElementById('theme')?.addEventListener('click', () => {
  const order = Object.keys(THEMES);
  theme = order[(order.indexOf(theme) + 1) % order.length];
  setTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch { /* storage blocked: lasts until the window closes */ }
});
const jobsLink = document.querySelector('.jobs-link');
if (jobsLink) watchJobs(jobsLink);

// The header's version is this window's (from the files on disk); the server says which version it runs.
// They differ after an update until the server is restarted and this window reloaded.
const PAGE_VERSION = document.querySelector('.version')?.textContent.trim() ?? '';
async function checkServerVersion() {
  const chip = document.querySelector('.version');
  const shown = document.querySelector('.server-version');
  const banner = document.querySelector('.version-banner');
  if (!chip || !shown || !banner) return;
  let server;
  try {
    // A server from before 1.16.1 has no /api/version, but its settings carry the version.
    server = await api('/api/version').catch((err) => (err.status === 404 ? api('/api/settings') : Promise.reject(err)));
  } catch {
    chip.title = `Release notes. This window: ${PAGE_VERSION}. The server can’t be reached.`;
    return;
  }
  if (server.dev) markDev();
  const since = server.startedAt ? new Date(server.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null;
  chip.title = `Release notes. This window: ${PAGE_VERSION}. Server: ${server.version}${since ? `, running since ${since}` : ''}.`;
  const advice = versionAdvice(PAGE_VERSION, server.version);
  shown.hidden = !advice;
  shown.textContent = advice ? `server ${server.version}` : '';
  if (!advice) {
    showUpdate(banner, server.update);
    return;
  }
  banner.hidden = false;
  banner.dataset.kind = 'advice';
  banner.classList.remove('update');
  fill(banner, advice === 'reload'
    ? [h('span', {}, `Server version ${server.version} doesn’t match this window (${PAGE_VERSION}). Reload this window.`),
      h('button', { class: 'small primary', onclick: () => location.reload() }, 'Reload')]
    : advice === 'restart'
      ? [h('span', {}, `Server version ${server.version} doesn’t match this app (${PAGE_VERSION}). The server needs to be restarted.`),
        h('button', { class: 'small primary', onclick: (e) => restartServer(e.currentTarget, server.boot) }, 'Restart server')]
      : null);
}
// The installed app found a new version (left by `npm run dist`, lib/app-update.js): offer to restart into it.
// Later hides it until this window reloads; closing the app installs it anyway.
let updateLater = null;
let installingUpdate = false;
function showUpdate(banner, update) {
  if (installingUpdate || banner.dataset.kind === 'updated') return;
  const offer = update && update.version !== updateLater ? update : null;
  if (!offer) {
    if (banner.dataset.kind) {
      banner.hidden = true;
      delete banner.dataset.kind;
      fill(banner, null);
    }
    return;
  }
  if (banner.dataset.kind === `update ${offer.version}`) return; // already shown (keeps What's new open)
  banner.dataset.kind = `update ${offer.version}`;
  banner.classList.add('update');
  banner.hidden = false;
  const notes = offer.notes?.length ? h('ul', { class: 'update-notes', hidden: true }, offer.notes.map((n) => h('li', {}, n))) : null;
  fill(banner,
    h('span', {}, `Version ${offer.version} is ready. Restart the app to install it (it takes about half a minute).`),
    notes ? h('button', { class: 'link-button', 'aria-expanded': 'false', onclick: (e) => {
      notes.hidden = !notes.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!notes.hidden));
    } }, 'What’s new') : null,
    h('button', { class: 'small primary', onclick: (e) => installUpdate(e.currentTarget, offer) }, 'Restart now'),
    h('button', { class: 'small', title: 'Hides this until the app is opened again. Closing the app installs the new version too.', onclick: () => {
      updateLater = offer.version;
      banner.hidden = true;
      delete banner.dataset.kind;
    } }, 'Later'),
    notes);
}
// Saves what the page has open, then the app backs up the database, starts the installer and closes; it reopens by itself.
async function installUpdate(button, offer) {
  const banner = document.querySelector('.version-banner');
  button.disabled = true;
  installingUpdate = true;
  const saving = leaving?.(); // the editor's last changes go first
  leaving = null;
  await Promise.resolve(saving).catch(() => {});
  try {
    await api('/api/update/install', { method: 'POST', body: {} }).catch((err) => {
      if (err.code !== 'jobsRunning') throw err;
      if (!confirm(`${err.message}.

Restart anyway?`)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      return api('/api/update/install', { method: 'POST', body: { force: true } });
    });
  } catch (err) {
    installingUpdate = false;
    button.disabled = false;
    router(); // the page left above comes back
    if (err.code === 'cancelled') return;
    delete banner.dataset.kind;
    fill(banner, h('span', {}, `Version ${offer.version} couldn’t be installed: ${err.message}`));
    return;
  }
  fill(banner, h('span', {}, `Installing version ${offer.version}… The app closes and opens again by itself in about half a minute.`));
}
// After an update: one line saying so, with the release notes a click away.
const SEEN_KEY = 'badminton-video:seen-version:v1';
try {
  const seen = localStorage.getItem(SEEN_KEY);
  const banner = document.querySelector('.version-banner');
  if (banner && updatedSince(seen, PAGE_VERSION)) {
    banner.dataset.kind = 'updated';
    banner.classList.add('update');
    banner.hidden = false;
    fill(banner,
      h('span', {}, `Updated to version ${PAGE_VERSION}.`),
      h('a', { href: '#/releases', onclick: () => { banner.hidden = true; delete banner.dataset.kind; } }, 'What’s new'),
      h('button', { class: 'small', onclick: () => { banner.hidden = true; delete banner.dataset.kind; } }, 'Close'));
  }
  if (seen !== PAGE_VERSION && PAGE_VERSION) localStorage.setItem(SEEN_KEY, PAGE_VERSION);
} catch { /* storage blocked */ }
// A development copy (not the installed app): yellow mark, a DEV badge, and "(dev)" after every page title.
const DEV_SUFFIX = ' (dev)';
const devTitle =(title) => (title.endsWith(DEV_SUFFIX) ? title : `${title}${DEV_SUFFIX}`);
function markDev() {
  if (document.documentElement.dataset.dev !== undefined) return;
  document.documentElement.dataset.dev = '';
  const mark = 'visual-kit/app-mark-dev.svg';
  document.querySelector('.brand img')?.setAttribute('src', mark);
  document.querySelector('link[rel="icon"]')?.setAttribute('href', mark);
  document.querySelector('.brand .version')?.after(h('span', { class: 'dev-badge', title: 'A development copy, not the installed app' }, 'DEV'));
  const fix = () => {
    const t = devTitle(document.title);
    if (t !== document.title) document.title = t;
  };
  fix();
  new MutationObserver(fix).observe(document.head, { childList: true, subtree: true, characterData: true });
}
// Restarts the server, then reloads this window once the new one answers.
async function restartServer(button, oldBoot) {
  const banner = document.querySelector('.version-banner');
  button.disabled = true;
  try {
    await api('/api/restart', { method: 'POST', body: {} }).catch((err) => {
      if (err.code !== 'jobsRunning') throw err;
      if (!confirm(`${err.message}.\n\nRestart anyway?`)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      return api('/api/restart', { method: 'POST', body: { force: true } });
    });
  } catch (err) {
    button.disabled = false;
    if (err.code === 'cancelled') return;
    // A server from before 1.16.4 can't restart itself.
    fill(banner, h('span', {}, err.status === 404 ? 'This server can’t restart itself. Close the app and start it again.' : `The server couldn’t be restarted: ${err.message}`));
    return;
  }
  fill(banner, h('span', {}, 'Restarting the server…'));
  for (let waited = 0; waited < 30000; waited += 500) {
    await new Promise((r) => setTimeout(r, 500));
    const now = await api('/api/version').catch(() => null);
    if (now && now.boot !== oldBoot) {
      location.reload();
      return;
    }
  }
  fill(banner, h('span', {}, 'The server didn’t come back. Close the app and start it again.'));
}

// Check for updates (header, beside the theme): looks for a new version now. One found shows the
// Restart now banner, even after Later; otherwise the button says so for a few seconds.
const updateBtn = document.getElementById('check-update');
const UPDATE_LABEL = 'Check for updates';
let updateSaidTimer = null;
function drawUpdateBtn(text = UPDATE_LABEL, title = 'Look for a new version now') {
  if (!updateBtn) return;
  fill(updateBtn, icon('refresh', 15), h('span', { class: 'update-check-text' }, text));
  updateBtn.title = text === UPDATE_LABEL ? title : `${text}. ${title}`;
  updateBtn.setAttribute('aria-label', text);
}
drawUpdateBtn();
updateBtn?.addEventListener('click', async () => {
  if (updateBtn.getAttribute('aria-busy') === 'true') return;
  clearTimeout(updateSaidTimer);
  updateBtn.setAttribute('aria-busy', 'true');
  drawUpdateBtn('Checking…');
  let said;
  try {
    const [r] = await Promise.all([api('/api/update/check', { method: 'POST', body: {} }), new Promise((ok) => setTimeout(ok, 400))]);
    if (r.update) {
      updateLater = null;
      const banner = document.querySelector('.version-banner');
      if (banner?.dataset.kind === 'updated') delete banner.dataset.kind;
      if (banner) showUpdate(banner, r.update);
      said = [`Version ${r.update.version} is ready`, 'Restart now, in the bar under the header, installs it'];
    } else if (!r.supported) {
      said = ['Only the installed app updates', 'This is a development copy, which doesn’t update itself'];
    } else {
      said = [`Up to date (${r.version})`, 'No newer version is waiting'];
    }
  } catch (err) {
    said = ['Couldn’t check', err.message];
  }
  updateBtn.removeAttribute('aria-busy');
  drawUpdateBtn(...said);
  updateSaidTimer = setTimeout(() => drawUpdateBtn(), 6000);
});

checkServerVersion();
setInterval(checkServerVersion, 30000);
window.addEventListener('focus', checkServerVersion);

function setTab(name) {
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

// Icons in the header's section links.
for (const [tab, name] of [['home', 'court'], ['players', 'user'], ['videos', 'match-video'], ['tools', 'scissors'], ['settings', 'settings']]) {
  document.querySelector(`.tabs a[data-tab="${tab}"]`)?.prepend(icon(name, 17));
}

/** A page heading: title, a line under it, and buttons on the right. */
const pageHead = (title, sub, ...actions) => h('div', { class: 'page-head' },
  h('div', {}, h('h1', {}, title), sub ? h('div', { class: 'sub' }, sub) : null),
  actions.length ? h('div', { class: 'row' }, actions) : null);

const emptyState = (name, ...text) => h('div', { class: 'empty' }, icon(name, 34), h('div', {}, text));

function progressBar(job) {
  const waiting = job?.status === 'queued';
  return h('div', { class: 'stack' },
    h('div', { class: `progress${waiting ? ' waiting' : ''}` }, h('span', { style: { width: `${Math.round((job?.progress ?? 0) * 100)}%` } })),
    h('div', { class: 'small muted' }, waiting
      ? [`Waiting: ${job.ahead || 'a'} job${job.ahead === 1 || !job.ahead ? '' : 's'}${job.queue === 'gpu' ? ' on the graphics card' : ''} first. `, h('a', { href: '#/jobs' }, 'See jobs')]
      : job?.message || 'Working…'));
}

/** Runs a job with a progress bar in `box`; resolves with its result. */
async function runJob(box, start) {
  fill(box, progressBar(null));
  const job = await start();
  return waitJob(job, (j) => fill(box, progressBar(j)));
}

// ---------- Tournaments (home) ----------

async function renderHome() {
  setTab('home');
  document.title = 'Badminton Video';
  const [{ settings }, { tournaments, latestFetch }, todo, { favourites: favs }] = await Promise.all([api('/api/settings'), api('/api/tournaments'), api('/api/overview'), api('/api/favourites')]);
  const importMsg = h('div');
  const latest = latestControls(latestFetch);
  const scanBox = h('div');
  const link = h('input', { type: 'url', placeholder: 'https://badminfo.com/Tournament/… or https://be.tournamentsoftware.com/tournament/…', 'aria-label': 'Tournament link' });
  const importBtn = h('button', { class: 'primary', type: 'submit' }, icon('import', 16), 'Import');
  const form = h('form', {
    class: 'row',
    onsubmit: async (e) => {
      e.preventDefault();
      importBtn.disabled = true;
      fill(importMsg, h('p', { class: 'muted small' }, 'Reading the draws and match times from Badminton England…'));
      try {
        const r = await api('/api/tournaments', { method: 'POST', body: { link: link.value } });
        location.hash = `#/t/${r.id}`;
      } catch (err) {
        fill(importMsg, errorNotice(err));
        importBtn.disabled = false;
      }
    },
  }, link, importBtn);

  // ---- or a custom tournament, made by hand ----
  const customName = h('input', { type: 'text', class: 'grow', placeholder: 'Name, e.g. Club night or Friendly v Kent', maxlength: 120, 'aria-label': 'Custom tournament name' });
  const customForm = h('form', {
    class: 'row',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/tournaments', { method: 'POST', body: { name: customName.value } });
        location.hash = `#/t/${r.id}`;
      } catch (err) {
        fill(importMsg, errorNotice(err));
      }
    },
  }, customName, h('button', { type: 'submit', title: 'Make a tournament by hand: you add its matches and players yourself' }, icon('plus', 16), 'Make tournament'));

  const scanBtn = h('button', {
    onclick: async () => {
      scanBtn.disabled = true;
      try {
        const r = await runJob(scanBox, () => api('/api/videos/scan', { method: 'POST' }));
        fill(scanBox, h('div', { class: 'notice ok' }, scanText(r)));
      } catch (err) {
        fill(scanBox, errorNotice(err));
      }
      scanBtn.disabled = false;
    },
  }, icon('scan', 16), 'Scan folders');

  // ---- search ----
  const query = h('input', { type: 'search', placeholder: 'Find a match: player, tournament or event', 'aria-label': 'Search matches', class: 'grow' });
  const only = h('select', { 'aria-label': 'Only matches that' },
    h('option', { value: '' }, 'All matches'), h('option', { value: 'video' }, 'With a video'), h('option', { value: 'tagged' }, 'Tagged'), h('option', { value: 'uploaded' }, 'On YouTube'));
  const results = h('div');
  let searchTimer = null;
  const runSearch = async () => {
    if (!query.value.trim()) return fill(results);
    try {
      const r = await api(`/api/search?q=${encodeURIComponent(query.value)}&only=${only.value}`);
      fill(results, r.matches.length
        ? h('div', { class: 'table-scroll' }, h('table', {}, h('tbody', {}, r.matches.map((m) => h('tr', {},
          h('td', { class: 'nowrap small' }, day(m.date), h('div', { class: 'muted' }, m.time)),
          h('td', { class: 'small' }, h('a', { href: `#/t/${m.tournamentId}` }, m.tournament), h('div', { class: 'muted' }, [m.draw, m.round].filter(Boolean).join(' · '))),
          h('td', {}, teamName(m.teamA), h('span', { class: 'muted' }, ' v '), teamName(m.teamB)),
          h('td', { class: 'nowrap' }, gamesView(m.games)),
          h('td', { class: 'nowrap' }, m.videos ? openButtons(m.units) : h('span', { class: 'small muted' }, 'no video'),
            m.youtubeUrl ? [' ', h('a', { class: 'pill ok', href: m.youtubeUrl, target: '_blank', rel: 'noopener' }, 'YouTube ↗')] : null))))))
        : h('p', { class: 'hint' }, 'No matches found.'));
    } catch (err) {
      fill(results, errorNotice(err));
    }
  };
  query.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 250); });
  only.addEventListener('change', runSearch);

  // ---- to do: filmed matches by stage ----
  const STAGES = [['tag', 'To tag', 'rallies part', 'Rallies to find, or winners to give'], ['render', 'To render', 'render', 'Every rally has a winner'], ['upload', 'To upload', 'youtube', 'Rendered, and not on YouTube yet or rendered again since']];
  const stageTag = ([, title, kind, hint], text = title) => h('span', { class: `tag ${kind}`, title: hint }, text);
  // One line each; what doesn't fit is cut short, and the row's tooltip has it all.
  const todoItem = (m, stage) => {
    const names = `${teamName(m.teamA)} v ${teamName(m.teamB)}`;
    const event = [m.draw, m.round].filter(Boolean).join(' ');
    return h('li', {}, h('a', { class: 'todo-row', href: `#/m/${m.id}`, title: [names, m.game ? `Game ${m.game}` : '', event, m.tournament, day(m.date)].filter(Boolean).join(' · ') },
      stageTag(stage),
      h('span', { class: 'todo-day' }, day(m.date)),
      h('span', { class: 'todo-names' }, names),
      h('span', { class: 'todo-game' }, m.game ? `Game ${m.game}` : ''),
      h('span', { class: 'todo-event' }, event),
      h('span', { class: 'todo-tournament' }, m.tournament),
      h('span', { class: 'todo-rallies' }, m.rallies ? `${m.tagged}/${m.rallies} rallies` : '')));
  };
  const todoFold = homeFold('todo', 'To do');
  const todoBox = todo.counts.tag + todo.counts.render + todo.counts.upload + todo.unlinked
    ? h('div', { class: 'card stack' },
      h('div', { class: 'row spread' }, h('h3', { class: 'card-title' }, icon('check'), 'To do'),
        h('div', { class: 'row tight' }, STAGES.map((s) => stageTag(s, `${s[1]}: ${todo.counts[s[0]]}`)),
          h('span', { class: 'small muted' }, `${todo.counts.done} filmed match${todo.counts.done === 1 ? '' : 'es'} on YouTube`),
          todoFold.button)),
      todoFold.body(todo.unlinked ? h('div', { class: 'notice warn small' }, `${todo.unlinked} video${todo.unlinked === 1 ? ' isn’t' : 's aren’t'} linked to a match. `, h('a', { href: '#/videos' }, 'See videos')) : null,
      h('ul', { class: 'todo-list' }, STAGES.flatMap((s) => todo[s[0]].map((m) => todoItem(m, s))))))
    : null;

  const setup = (!settings.videoFolders.length && !tournaments.some((t) => t.videoFolder)) || !favs.length;

  // ---- tournaments: filtered by age group, grade and players (several of each), grouped under each player or not ----
  const listTitle = h('div', { class: 'section-title' });
  const list = h('div');
  const firstName = (f) => f.name.split(' ')[0];
  // The favourites playing in a tournament, in the Players list's order.
  const favsIn = (t) => favs.filter((f) => Object.hasOwn(f.tournaments, t.id));
  // What the filters look at in each tournament.
  const facets = new Map(tournaments.map((t) => [t, { ages: t.ages, grades: t.grades, players: favsIn(t).map((f) => f.key) }]));
  const options = { ...filterOptions(tournaments), players: favs.map((f) => f.key) };
  const chosen = readHomeFilters(options);
  const changed = () => { writeHomeFilters(chosen); drawList(); };
  const chip = (row, value, label) => {
    const count = h('span', { class: 'n' });
    const button = h('button', {
      type: 'button', class: 'filter-chip',
      onclick: () => {
        chosen[row] = chosen[row].includes(value) ? chosen[row].filter((v) => v !== value) : [...chosen[row], value];
        changed();
      },
    }, label, count);
    return { row, value, button, count };
  };
  const chips = [
    ...options.ages.map((v) => chip('ages', v, filterLabel(v))),
    ...options.grades.map((v) => chip('grades', v, filterLabel(v))),
    ...favs.map((f) => chip('players', f.key, `★ ${f.name}`)),
  ];
  const allCount = h('span', { class: 'n' });
  const everyFav = () => favs.every((f) => chosen.players.includes(f.key));
  const allFavs = favs.length > 1 ? h('button', { type: 'button', class: 'filter-chip', onclick: () => { chosen.players = everyFav() ? [] : [...options.players]; changed(); } }, '★ All favourites', allCount) : null;
  const groupBox = h('input', { type: 'checkbox', checked: chosen.grouped, onchange: () => { chosen.grouped = groupBox.checked; changed(); } });
  const clearFilters = () => { Object.assign(chosen, { ages: [], grades: [], players: [] }); nameFilter.value = ''; changed(); };
  const clearBtn = h('button', { type: 'button', class: 'small ghost', onclick: () => { clearFilters(); nameFilter.focus(); } }, icon('close', 14), 'Clear filters');
  const filterRow = (row, label, first = null) => {
    const buttons = chips.filter((c) => c.row === row).map((c) => c.button);
    return buttons.length ? h('div', { class: 'filter-row', role: 'group', 'aria-label': label }, h('span', { class: 'filter-label' }, label), h('div', { class: 'filter-chips' }, first, buttons)) : null;
  };
  const filtering = () => Boolean(nameFilter.value.trim() || chosen.ages.length || chosen.grades.length || chosen.players.length);
  /** Each button's state, and how many tournaments it would show with the other rows' choices. */
  const drawFilters = (named) => {
    const list = named.map((t) => facets.get(t));
    const counts = Object.fromEntries(['ages', 'grades', 'players'].map((row) => [row, optionCounts(list, chosen, row)]));
    const show = (button, count, on, n) => {
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('none', !n);
      count.textContent = n;
    };
    for (const c of chips) show(c.button, c.count, chosen[c.row].includes(c.value), counts[c.row].get(c.value) ?? 0);
    if (allFavs) show(allFavs, allCount, everyFav(), list.filter((t) => t.players.length && passesFilters(t, chosen, 'players')).length);
    clearBtn.hidden = !filtering();
  };
  // Progress for the card's player (or all favourites): a section not done yet is yellow, a card with one is outlined red.
  const noProgress = (t) => ({ total: t.matches, matches: 0, filmedMatches: 0, games: 0, filmedGames: 0, taggedGames: 0, videos: 0, rendered: 0, uploaded: 0 });
  const notDone = (n, d) => d > 0 && n < d;
  const unfinished = (s) => notDone(s.filmedMatches, s.matches) || notDone(s.filmedGames, s.games) || notDone(s.taggedGames ?? 0, s.filmedGames)
    || notDone(s.rendered, s.videos) || notDone(s.uploaded, s.rendered);
  // `urgent`: work only the user can do (tagging) stands out in red, not the usual yellow.
  const tile = (n, d, label, tip, check = true, urgent = false) => h('div', { class: `stat${check && notDone(n, d) ? (urgent ? ' todo urgent' : ' todo') : ''}`, title: tip }, h('b', {}, `${n}/${d}`), h('span', {}, label));
  const progressTiles = (s, f, check, who) => h('div', { class: 'stats card-progress' },
    tile(s.matches, s.total, 'Matches', `${f ? `${f.name}’s` : who ? `${who.map(firstName).join(' and ')}’s` : 'Your favourites’'} matches / all matches here`, false),
    tile(s.filmedMatches, s.matches, 'Filmed matches', 'Their matches where every game has a linked video (one for the whole match, or one per game) / their matches', check),
    tile(s.filmedGames, s.games, 'Filmed games', 'Games with a linked video / games they played (a match not played yet counts as one game)', check),
    tile(s.taggedGames ?? 0, s.filmedGames, 'Tagged games', 'Filmed games whose rallies are all tagged with a winner / filmed games (each needs tagging)', check, true),
    tile(s.rendered, s.videos, 'Rendered', 'Rendered videos / linked videos (a whole match, or one game, each)', check),
    tile(s.uploaded, s.rendered, 'YouTube', 'Rendered videos on YouTube / rendered videos', check));
  // Marking a tournament complete (some matches were never filmed, say) stops its highlighting.
  const completeButton = (t) => h('button', {
    class: `small ${t.completedAt ? 'ghost' : ''}`,
    title: t.completedAt ? 'Marked complete: click to show what’s left to do again' : 'Mark complete when nothing more will be filmed, rendered or uploaded here (some matches had no video): the card is no longer highlighted',
    onclick: async (e) => {
      e.preventDefault(); // the button sits in the card's link
      e.stopPropagation();
      try {
        const r = await api(`/api/tournaments/${t.id}/complete`, { method: 'PUT', body: { complete: !t.completedAt } });
        t.completedAt = r.completedAt;
        drawList();
      } catch (err) {
        fill(importMsg, errorNotice(err));
      }
    },
  }, icon(t.completedAt ? 'refresh' : 'check', 14), t.completedAt ? 'Reopen' : 'Mark complete');
  // `who`: the chosen players to name on the card (several chosen, not grouped); its progress is theirs together.
  const tournamentCard = (t, f = null, who = null) => {
    const s = f ? t.stats?.players?.[f.key] ?? noProgress(t) : who ? progressOf(t.stats?.sets, who.map((p) => p.key), noProgress(t)) : t.stats?.mine ?? noProgress(t);
    const done = Boolean(t.completedAt);
    const open = !done && unfinished(s);
    return h('a', { class: `card${open ? ' unfinished' : ''}${done ? ' complete' : ''}`, href: f ? `#/t/${t.id}?who=${f.key}` : `#/t/${t.id}`, title: open ? 'Not finished: the yellow sections still have something to film, render or upload' : null },
      h('h3', {}, t.name, t.kind === 'custom' ? h('span', { class: 'pill', title: 'Made by hand' }, 'Custom') : null, leaguePill(t.league)),
      h('div', { class: 'muted small' }, t.start === t.end || !t.end ? day(t.start) : `${day(t.start)} – ${day(t.end)}`),
      f ? h('div', { class: 'small' }, h('span', { class: 'pill ok' }, '★ ', f.tournaments[t.id]
        ? `${firstName(f)}: ${f.tournaments[t.id]} match${f.tournaments[t.id] === 1 ? '' : 'es'}` : `${firstName(f)} entered, no matches yet`)) : null,
      who?.length ? h('div', { class: 'row tight small' }, who.map((p) => h('span', { class: 'pill ok', title: p.tournaments[t.id] ? `${p.name}: ${p.tournaments[t.id]} match${p.tournaments[t.id] === 1 ? '' : 'es'}` : `${p.name} entered, no matches yet` },
        `★ ${firstName(p)}${p.tournaments[t.id] ? ` · ${p.tournaments[t.id]}` : ''}`))) : null,
      progressTiles(s, f, !done, who),
      h('div', { class: 'row spread card-foot' },
        done ? h('span', { class: 'pill ok', title: `Marked complete ${day(t.completedAt.slice(0, 10))}` }, '✓ Complete') : h('span'),
        open || done ? completeButton(t) : null));
  };
  /** Tournaments by year, newest first (they come sorted by date): [[year, list], …]. */
  const byYear = (ts) => {
    const years = new Map();
    for (const t of ts) {
      const y = (t.start || t.end || '').slice(0, 4) || 'Undated';
      if (!years.has(y)) years.set(y, []);
      years.get(y).push(t);
    }
    return [...years];
  };
  const yearCards = (ts, f = null, players = null) => byYear(ts).map(([y, list]) => h('div', { class: 'year-group' },
    h('div', { class: 'year-title' }, y, h('span', { class: 'muted' }, ` · ${list.length}`)),
    h('div', { class: 'tournament-list' }, list.map((t) => tournamentCard(t, f, players ? favsIn(t).filter((p) => players.includes(p)) : null)))));
  const libraryEmpty = () => illustratedEmpty('Your match library starts here.', 'Paste a badminfo or Badminton England link above to bring in the matches, or make your own tournament, then link your footage.');
  // Finding a tournament by name among many: every word typed must be in its name.
  const nameFilter = h('input', { type: 'search', class: 'tournament-find', placeholder: 'Find a tournament by name', 'aria-label': 'Find a tournament by name', oninput: () => drawList() });
  const nonePass = () => h('p', { class: 'hint' }, 'No tournament passes these filters. ', h('button', { type: 'button', class: 'small', onclick: clearFilters }, 'Clear filters'));
  const drawList = () => {
    const words = nameFilter.value.toLowerCase().split(/\s+/).filter(Boolean);
    const named = tournaments.filter((t) => words.every((w) => t.name.toLowerCase().includes(w)));
    const pool = named.filter((t) => passesFilters(facets.get(t), chosen));
    const who = favs.filter((f) => chosen.players.includes(f.key));
    const grouped = favs.length > 0 && chosen.grouped;
    drawFilters(named);
    fill(listTitle, icon('trophy', 15), `Tournaments (${pool.length}${filtering() ? ` of ${tournaments.length}` : ''})`);
    if (!tournaments.length) return fill(list, libraryEmpty());
    if (!pool.length) return fill(list, nonePass());
    if (!grouped) return fill(list, who.length === 1 ? yearCards(pool, who[0]) : yearCards(pool, null, who.length ? who : null));
    // A tournament with two of the players shows under both; those with none of the favourites come last.
    const groups = (who.length ? who : favs).map((f) => ({ f, list: pool.filter((t) => Object.hasOwn(f.tournaments, t.id)) })).filter((g) => g.list.length);
    const rest = pool.filter((t) => !favsIn(t).length);
    return fill(list, [
      groups.map(({ f, list: ts }) => h('section', { class: 'player-group' },
        h('h3', { class: 'group-title' }, h('a', { class: 'plain', href: f.id ? `#/p/${f.id}` : '#/players' }, `★ ${f.name}`), h('span', { class: 'muted small' }, ` ${ts.length} tournament${ts.length === 1 ? '' : 's'}`)),
        yearCards(ts, f))),
      rest.length ? h('section', { class: 'player-group' },
        h('h3', { class: 'group-title' }, 'Other tournaments', h('span', { class: 'muted small' }, ' none of your favourites in them')),
        yearCards(rest)) : null,
    ]);
  };
  drawList();
  const importFold = homeFold('import', 'Import a tournament');
  fill(main,
    tournamentHero(tournaments),
    setup ? h('div', { class: 'card setup-card' }, h('div', {},
      h('h3', { class: 'card-title' }, icon('check'), 'Getting started'),
      h('ol', { class: 'steps' },
        h('li', {}, h('span', {}, h('a', { href: '#/players' }, 'Players'), ': star your players (★) to pick out their matches.')),
        h('li', {}, h('span', {}, 'Import a tournament with its badminfo or Badminton England link.')),
        h('li', {}, h('span', {}, h('a', { href: '#/videos' }, 'Videos'), ': choose each tournament’s video folder (it’s found on any drive); its videos are scanned and linked.')),
        h('li', {}, h('span', {}, 'Open a match to tag rallies, then render it with the score and without the gaps.')))),
      h('img', { class: 'setup-art', src: 'visual-kit/shuttle-video.png', alt: '', width: 190, height: 175, loading: 'lazy', onerror: dropMissing })) : null,
    h('div', { class: 'home-grid' },
      h('div', { class: 'card stack' },
        h('div', { class: 'row spread' }, h('h3', { class: 'card-title' }, icon('import'), 'Import a tournament'), h('div', { class: 'row tight' }, latest.button, importFold.button)),
        latest.hint,
        latest.box,
        importFold.body(form,
        h('p', { class: 'hint' }, 'Re-importing the same tournament updates times, courts and results, and keeps your tagging.'),
        h('div', { class: 'small muted' }, 'Not on badminfo or Badminton England? Make your own and add its matches by hand:'),
        customForm,
        importMsg)),
      h('div', { class: 'card stack' },
        h('div', { class: 'row spread' }, h('h3', { class: 'card-title' }, icon('match-video'), 'Phone videos'), scanBtn),
        h('p', { class: 'hint' }, 'Each tournament has its own video folder: choose it on the ', h('a', { href: '#/videos' }, 'Videos tab'), '. Scanning looks in all of them', settings.videoFolders.length ? `, and in ${settings.videoFolders.join(' · ')}` : '', '.'),
        scanBox)),
    h('div', { class: 'card stack' }, h('div', { class: 'row' }, query, only), results),
    todoBox,
    h('div', { class: 'row spread' }, listTitle, tournaments.length ? h('div', { class: 'row' }, clearBtn, nameFilter,
      favs.length ? h('label', { class: 'group-check', title: 'Each player’s tournaments under their name; unticked, one list by year' }, groupBox, 'Group by player') : null) : null),
    tournaments.length ? h('div', { class: 'card tournament-filters' },
      filterRow('ages', 'Age group'), filterRow('grades', 'Grade'), filterRow('players', 'Players', allFavs)) : null,
    list);
}

// The Tournaments page's sections hidden with their Hide button, per device: { import?: true, todo?: true }.
const HOME_HIDDEN_KEY = 'badminton-video:home-hidden:v1';
function readHomeHidden() {
  try {
    return JSON.parse(localStorage.getItem(HOME_HIDDEN_KEY)) ?? {};
  } catch {
    return {};
  }
}

/** A Hide / Show button for a card, and `body(...children)` wrapping what it hides; the card's heading stays. */
function homeFold(key, title) {
  let hidden = readHomeHidden()[key] === true;
  const box = h('div', { class: 'stack', id: `home-${key}` });
  const button = h('button', {
    type: 'button',
    class: 'small',
    'aria-controls': box.id,
    onclick: () => {
      hidden = !hidden;
      try {
        localStorage.setItem(HOME_HIDDEN_KEY, JSON.stringify({ ...readHomeHidden(), [key]: hidden }));
      } catch { /* storage blocked: the choice lasts until the page is drawn again */ }
      show();
    },
  });
  const show = () => {
    box.hidden = hidden;
    button.textContent = hidden ? 'Show' : 'Hide';
    button.setAttribute('aria-expanded', String(!hidden));
    button.setAttribute('aria-label', `${button.textContent} ${title}`);
    button.title = hidden ? `Show “${title}” again` : `Hide “${title}”, leaving only its heading`;
  };
  show();
  return { button, body: (...children) => fill(box, ...children) };
}

// The Tournaments page's filters, per device. HOME_PLAYER_KEY held its one player choice before 2.4.0.
const HOME_FILTERS_KEY = 'badminton-video:home-filters:v1';
const HOME_PLAYER_KEY = 'badminton-video:home-player:v1';
function readHomeFilters(options) {
  try {
    return readChoices(JSON.parse(localStorage.getItem(HOME_FILTERS_KEY)), options, localStorage.getItem(HOME_PLAYER_KEY) ?? '');
  } catch {
    return readChoices(null, options);
  }
}
function writeHomeFilters(chosen) {
  try {
    localStorage.setItem(HOME_FILTERS_KEY, JSON.stringify(chosen));
  } catch { /* storage blocked */ }
}

// ---------- One tournament ----------

function videoLabel(v) {
  return `${v.name} · ${when(v.recordedAt, { date: false })} · ${clock(v.duration ?? 0)}`;
}

// A render or upload started from the tournament page that failed: shown beside its button, the reason in
// a tooltip, until tried again. Keyed 'render:<unit id>' / 'upload:<unit id>'; outlives redraws of the page.
const stepFailures = new Map(); // key -> { message, detail, retryAt }

// The tournament page's list/grid choice and filters, per device.
const PREFS_KEY = 'badminton-video:tournament-view:v1';
// Where the tournament page was when a match or game was opened in the editor: that match or game
// and how far down the window it sat (`top`), or the page's scrolled fraction when it's gone. Coming
// back from the editor puts it there again; other redraws (filters, linking) leave the scroll alone.
let tournamentReturn = null; // { id, anchor, top, ratio }
let backFromEditor = false; // set by the router for the next tournament page only
// Keep the current search and expanded games when a link or result update redraws the page.
const tournamentViews = new Map();
function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY)) ?? {};
  } catch {
    return {};
  }
}
function writePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch { /* storage blocked: the choice lasts until the page closes */ }
}

async function renderTournament(id, notice = null, who = null) {
  setTab('home');
  const data = await api(`/api/tournaments/${id}`);
  const { tournament, matches, videos, suggestions } = data;
  document.title = `${tournament.name} · Badminton Video`;
  // A custom tournament (made by hand): its details, players and matches are edited here.
  const custom = tournament.kind === 'custom' ? customTournamentPanel({ id, data, rerender: (n) => renderTournament(id, n ?? null), errorNotice }) : null;
  const byId = new Map(videos.map((v) => [v.id, v]));
  // Courts shortened for showing ("Court 3"), the venue named once in the head; the full name in a tooltip.
  const courts = courtDisplay(matches.map((m) => m.court));
  const courtOf = (m) => courts.label(m.court);
  // One video per match (game 0) or per game: back-to-back videos of one match are suggested game by game.
  const suggestionFor = new Map(suggestions.map((s) => [`${s.matchId}:${s.game}`, s]));
  const suggestionOf = (m, game = 0) => suggestionFor.get(`${m.id}:${game}`);
  const gameSuggestions = (m) => suggestions.filter((s) => s.matchId === m.id && s.game);
  const suggestionPath = (s) => (s.game ? `/api/matches/${s.matchId}/games/${s.game}/videos` : `/api/matches/${s.matchId}/videos`);
  const suggested = new Set(suggestions.flatMap((s) => s.ids));
  const free = videos.filter((v) => !v.matchId);
  const anyMine = matches.some((m) => m.mine);
  const saved = readPrefs();
  if (!tournamentViews.has(String(id))) tournamentViews.set(String(id), { search: '', progress: '', stars: '', expandedGames: new Set(), notFilmedOpen: new Set() });
  const viewState = tournamentViews.get(String(id));
  // whose matches: '' everyone's, 'fav' the favourites', or one favourite's key (onlyMine was the old checkbox)
  const prefs = { view: 'list', hideNoVideo: false, ...saved, who: saved.who ?? (saved.onlyMine === false ? '' : 'fav') };
  if (who !== null) {
    prefs.who = who; // from the Tournaments page's player choice; kept for this page's re-draws
    writePrefs(prefs);
  }
  if (!['', 'fav'].includes(prefs.who) && !data.favourites.some((f) => String(f.key) === prefs.who)) prefs.who = 'fav';
  const hasFav = (m, key) => m.favs.a.includes(key) || m.favs.b.includes(key);
  const msg = h('div');
  const table = h('div', { class: 'tournament-matches' });
  const expandedGames = viewState.expandedGames;

  // A "unit" is what a video is linked to: a whole match, or one game of it
  // (its own row once used; `parent` + `game` while it has none yet).
  const unitPath = (u) => (u.id ? `/api/matches/${u.id}/videos` : `/api/matches/${u.parent.id}/games/${u.game}/videos`);
  const unitName = (u) => (u.game ? `game ${u.game}` : 'match');

  const link = async (u, ids) => {
    if (!ids.length) {
      const what = [u.rallyCount ? `${u.rallyCount} tagged rallies` : '', u.outputPath ? 'rendered' : '', u.youtubeUrl ? 'YouTube link' : ''].filter(Boolean);
      if (what.length && !confirm(`Unlink the video? This ${unitName(u)} is cleared (${what.join(', ')}). The tagging goes with the video to the next match or game you link it to; render and YouTube status need doing again there.`)) return;
    }
    try {
      const r = await api(unitPath(u), { method: 'PUT', body: { videoIds: ids } });
      const t = r.tagging;
      // The next game's chooser is then in the match's fold of games without a video: leave it open.
      if (r.movedToGame1) expandedGames.add(u.parent.id);
      const moved = r.movedToGame1 ? h('div', { class: 'notice ok' }, 'The video that was on the whole match is now Game 1’s.') : null;
      const carried = !t ? null : t.moved
        ? h('div', { class: 'notice ok' }, `The video’s tagging (${t.rallies} rallies) came with it.`)
        : h('div', { class: 'notice warn' }, `This ${unitName(u)} already had its own tagging, so it was kept; the video still carries its other tagging (${t.rallies} rallies) for one without any.`);
      renderTournament(id, moved || carried ? h('div', {}, moved, carried) : null);
    } catch (err) {
      fill(msg, errorNotice(err));
    }
  };

  // ---- drag a video onto a match: a chip from this page, or the file itself from Explorer ----
  const VIDEO_TYPE = 'application/x-badminton-video';
  const dropped = async (e, u) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.classList.remove('drop-on');
    let ids = [];
    const chip = Number(e.dataTransfer.getData(VIDEO_TYPE));
    if (chip) ids = [chip];
    else if (e.dataTransfer.files.length) {
      // The browser gives a dropped file's name and size, not where it is: find it among the scanned videos.
      const { videos: all } = await api('/api/videos');
      for (const f of e.dataTransfer.files) {
        const v = all.find((x) => x.name.toLowerCase() === f.name.toLowerCase() && x.size === f.size);
        if (!v) {
          fill(msg, h('div', { class: 'notice warn' }, `${f.name} isn’t among the scanned videos. Copy it into this tournament’s video folder and press Scan video folder, then drop it again.`));
          return;
        }
        ids.push(v.id);
      }
    }
    if (!ids.length) return;
    if (ids.length > 1) {
      fill(msg, h('div', { class: 'notice warn' }, 'A match or game takes one video. Drop each game’s video on its own game.'));
      return;
    }
    const current = u.videoIds ?? [];
    if (current.includes(ids[0])) return;
    if (current.length && !confirm(`This ${unitName(u)} already has a video (${byId.get(current[0])?.name ?? 'linked'}). Replace it with the dropped one? Its tagging goes with the old video.`)) return;
    link(u, ids);
  };
  const dropOn = (u) => ({
    ondragover: (e) => {
      if (![...e.dataTransfer.types].some((t) => t === VIDEO_TYPE || t === 'Files')) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.classList.add('drop-on');
    },
    ondragleave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('drop-on'); },
    ondrop: (e) => dropped(e, u),
  });
  const videoChip = (v) => h('span', {
    class: 'video-chip', draggable: 'true', title: 'Drag onto a match to link it',
    ondragstart: (e) => { e.dataTransfer.setData(VIDEO_TYPE, String(v.id)); e.dataTransfer.effectAllowed = 'link'; },
  }, icon('film', 14), videoLabel(v));

  // Choosing a video for a match or game: a box that plays each unlinked video before it's linked, with the
  // suggested one first. From a match it can also go to one of its games.
  const matchName = (m) => [m.time, m.draw, m.round].filter(Boolean).join(' · ');
  const suggestedFor = new Map(suggestions.flatMap((s) => s.ids.map((v) => [v, s])));
  const targetOf = (u) => {
    const m = u.parent ?? u;
    return {
      unit: u.game ? `${m.id}:${u.game}` : `${m.id}:0`,
      label: u.game ? `Game ${u.game}` : 'Whole match',
      detail: u.game ? m.games?.[u.game - 1]?.join('-') : null,
      suggested: suggestionOf(m, u.game ?? 0)?.ids[0] ?? null,
      link: (videoId) => {
        if (u.game) expandedGames.add(m.id); // its other games stay in view
        link(u, [videoId]);
      },
    };
  };
  const chooseVideo = (u) => {
    const m = u.parent ?? u;
    // From a match with no video yet: the whole match, or any of its games.
    const targets = (u.parent ? [u] : [m, ...m.units.map((g) => ({ ...g, parent: m }))]).map(targetOf);
    openVideoPicker({
      about: h('div', { class: 'small' }, h('span', { class: 'muted' }, matchName(m)), h('div', {}, `${teamName(m.teamA)} v ${teamName(m.teamB)}`, m.games?.length ? [' · ', ...gamesView(m.games)] : null)),
      date: m.date,
      videos: free,
      targets,
      start: Math.max(0, targets.findIndex((t) => t.suggested)),
      noteOf: (v, target) => {
        const s = suggestedFor.get(v.id);
        const other = s && `${s.matchId}:${s.game}` !== target.unit ? matches.find((x) => x.id === s.matchId) : null;
        if (!other) return null;
        const game = s.game ? `Game ${s.game}` : '';
        return `Suggested for ${other.id === m.id ? game || 'the whole match' : [other.time, other.draw, game].filter(Boolean).join(' ')}`;
      },
    });
  };
  const chooser = (u, label = 'Choose video…') => (free.length
    ? h('button', { class: 'small', type: 'button', title: `Watch the unlinked videos and choose the one of this ${unitName(u)}`, onclick: () => chooseVideo(u) }, icon('film', 13), label)
    : h('span', { class: 'muted small' }, 'No video yet'));

  const linkedCell = (u) => {
    const v = byId.get(u.videoIds[0]);
    // One video for a whole match of 2 or more games: Split opens it on the Tools page, to cut it into game videos.
    const split = !u.parent && (u.games?.length ?? 0) >= 2 && v && !v.missing
      ? h('a', { class: 'btn small', href: `#/tools?split=${v.id}`, title: `This video holds all ${u.games.length} games: cut it into one video per game on the Tools page. Part 1 is linked to Game 1, part 2 to Game 2, and the original goes to the Recycle Bin.` }, icon('scissors', 13), 'Split')
      : null;
    // The same match may have been filmed a game at a time: another video makes this one Game 1's.
    const addGame = !u.parent && (u.games?.length ?? 0) >= 2 && free.length
      ? h('div', { class: 'add-game', title: 'Filmed a game at a time? Choose Game 2’s video: the one above then becomes Game 1’s, and any further game gets its own place.' },
        chooser({ parent: u, game: 2 }, 'Add Game 2 video…'))
      : null;
    // The video (name, length) with Open editor and Unlink under it, as one block at the right: both act on
    // this video. Its next steps (Render, Upload) sit after its status labels instead (stepsOf).
    return h('div', { class: 'video-link' },
      h('div', { class: 'video-main' },
        v ? h('div', { class: 'video-file small', title: v.name },
          icon('film', 14), h('span', { class: 'video-name' }, v.name),
          h('span', { class: 'video-length', title: 'Length of the video' }, icon('hourglass', 13), clock(v.duration ?? 0))) : null,
        h('div', { class: 'row video-actions' },
          h('span', { class: 'video-buttons' },
            h('a', { class: 'btn primary small', href: `#/m/${u.id}` }, icon('play', 13), 'Open editor'),
            split,
            h('button', { class: 'small ghost unlink-video', title: `Unlink this ${unitName(u)}’s video`, onclick: () => link(u, []) }, 'Unlink'))),
        addGame));
  };

  // ---- each video's next steps, one row each with its progress beside it: Render (once every rally has a
  // winner and who served first is chosen, until it's rendered) and Upload (until it has a YouTube link: the
  // rendered video when there is one, else the original as it is), straight from here with the choices last
  // made in a YouTube box. They can run at once (renders and uploads take turns in their own queues); one
  // started here, or still waiting or running when the page opens, shows its progress with Stop.
  const renderJobs = new Map(); // unit id -> its render job while it waits or runs
  const uploadJobs = new Map(); // unit id -> its upload job while it waits or runs
  const percent = (job) => Math.round((job.progress ?? 0) * 100);
  // Kept short (the words in the tooltip), so the row stays one line.
  const progressNote = (job, doing) => (job.status === 'queued'
    ? h('span', { class: 'step-progress muted', title: 'Waiting for the jobs before it' }, 'Waiting…')
    : h('span', { class: 'step-progress', title: `${doing} ${percent(job)}%${job.message ? `: ${job.message}` : ''}` },
      h('span', { class: 'mini-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${percent(job)}%` } })), h('span', { class: 'muted' }, `${percent(job)}%`)));
  // A time to try again, in the viewer's own clock: 'Try again at 16:21 (Tue)'.
  const retryText = (iso) => {
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return null;
    return `Try again at ${t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} (${t.toLocaleDateString('en-GB', { weekday: 'short' })})`;
  };
  // "Failed" beside a button, the reason (and its details) only in the tooltip; when YouTube's limit is
  // the reason, when it can go again, highlighted.
  const failedNote = (key) => {
    const f = stepFailures.get(key);
    if (!f) return null;
    const retry = f.retryAt && Date.parse(f.retryAt) > Date.now() ? retryText(f.retryAt) : null;
    const tip = [f.message, readableDetail(f.detail), retry ? `${retry}.` : 'Click the button to try again; the Jobs page has the log.'].filter(Boolean).join('\n\n');
    return h('span', { class: 'step-failed', title: tip, tabindex: 0, 'aria-label': `Failed: ${f.message}${retry ? `. ${retry}` : ''}` }, icon('alert', 13), 'Failed',
      retry ? h('span', { class: 'retry-at' }, retry) : null);
  };
  const remember = (key, err) => stepFailures.set(key, { message: err?.message ?? String(err), detail: err?.detail ?? null, retryAt: err?.job?.retryAt ?? err?.retryAt ?? null });
  // A reply from Google comes as JSON: its own message reads better than the whole of it.
  const readableDetail = (detail) => {
    if (!detail) return null;
    try {
      const j = JSON.parse(detail);
      const m = j?.error?.message ?? j?.error_description ?? j?.message;
      if (m) return String(m);
    } catch { /* plain text */ }
    return String(detail).slice(0, 400);
  };
  const renderControl = (uid) => {
    const job = renderJobs.get(uid);
    return h('div', { class: 'row tight small step-row', 'data-render': uid },
      job
        ? [h('button', { class: 'small danger', title: job.thenUpload ? 'Stop this render: nothing is uploaded' : 'Stop this render', onclick: () => stopJob(uid, renderJobs, `Stop this render? What it has made so far is thrown away${job.thenUpload ? ', and nothing is uploaded' : ''}.`) }, icon('stop', 13), 'Stop render'), progressNote(job, 'Rendering'),
          job.thenUpload ? h('span', { class: 'muted', title: 'It goes to YouTube by itself when the render is done' }, 'then upload') : null]
        : [h('button', { class: 'small', title: 'Render with the options in Settings (the editor’s Export tab has more)', onclick: () => startRender(uid) }, icon('export', 13), 'Render'),
          unitById(uid)?.youtubeUrl || uploadJobs.has(uid) ? null
            : h('button', { class: 'small', title: 'Render with the options in Settings, then upload it to YouTube, with the privacy and playlist last chosen in a YouTube box', onclick: () => startRenderUpload(uid) }, icon('youtube', 13), 'Render & upload'),
          failedNote(`render:${uid}`)]);
  };
  const uploadControl = (u) => {
    const job = uploadJobs.get(u.id);
    // While a render that uploads by itself waits or runs, there's nothing else to upload.
    if (!job && renderJobs.get(u.id)?.thenUpload) return h('div', { 'data-upload': u.id, hidden: true });
    const rendered = Boolean(u.outputPath);
    const again = reRendered(u);
    return h('div', { class: 'row tight small step-row', 'data-upload': u.id },
      job
        ? [h('button', { class: 'small danger', title: 'Stop this upload', onclick: () => stopJob(u.id, uploadJobs, 'Stop this upload? YouTube gets nothing; you can upload again later.') }, icon('stop', 13), 'Stop upload'), progressNote(job, 'Uploading')]
        : [h('button', {
          class: 'small', onclick: () => startUpload(u),
          title: again ? `Upload the new render and delete the one on YouTube now (${u.youtubeUrl}). YouTube can’t swap the file in a video, so the link changes; the new video takes the old one’s place in the playlist. If the upload fails, the old one stays.`
            : rendered ? 'Upload the rendered video to YouTube, with the privacy and playlist last chosen in a YouTube box' : 'Upload the original video, as it is, to YouTube (not rendered yet), with the privacy and playlist last chosen in a YouTube box',
        }, icon('youtube', 13), again ? 'Upload (re-rendered)' : rendered ? 'Upload (rendered)' : 'Upload (original)'), failedNote(`upload:${u.id}`)]);
  };
  const unitById = (uid) => matches.flatMap((m) => [m, ...m.units]).find((x) => x.id === uid);
  const show = (uid) => {
    document.querySelectorAll(`[data-render="${uid}"]`).forEach((el) => el.replaceWith(renderControl(uid)));
    const u = unitById(uid);
    if (u) document.querySelectorAll(`[data-upload="${uid}"]`).forEach((el) => el.replaceWith(uploadControl(u)));
  };
  const follow = async (uid, job, jobsOf, done, kind) => {
    jobsOf.set(uid, job);
    stepFailures.delete(`${kind}:${uid}`);
    show(uid);
    try {
      const finished = await waitJob(job, (j) => { jobsOf.set(uid, j); if (table.isConnected) show(uid); });
      jobsOf.delete(uid);
      if (table.isConnected) renderTournament(id, done(finished));
    } catch (err) {
      jobsOf.delete(uid);
      if (err.code !== 'stopped') remember(`${kind}:${uid}`, err); // stays beside the button, even after a redraw
      if (table.isConnected) show(uid);
    }
  };
  const followRender = (uid, job) => follow(uid, job, renderJobs, () => h('div', { class: 'notice ok' }, job.thenUpload ? 'Rendered: now going to YouTube.' : 'Rendered: its file is ready to watch and upload.'), 'render');
  // waitJob gives the job's result: the upload's { url, locked, … }.
  const followUpload = (uid, job) => follow(uid, job, uploadJobs, (r) => h('div', { class: r?.replaceError || r?.sortError ? 'notice warn' : 'notice ok' }, r?.replaced ? 'Replaced on YouTube' : 'Uploaded to YouTube',
    r?.url ? [': ', h('a', { href: r.url, target: '_blank', rel: 'noopener' }, r.url)] : '', r?.locked ? ' (YouTube keeps it private for now)' : '', '.',
    r?.replaceError ? ` The old video (${r.replaced?.url}) is still on YouTube: ${r.replaceError}` : '',
    r?.sorted?.moved ? ' The playlist is in match order.' : '', r?.sortError ? ` The playlist couldn’t be put in match order: ${r.sortError}` : ''), 'upload');
  const startRender = async (uid) => {
    try {
      followRender(uid, await api(`/api/matches/${uid}/render`, { method: 'POST', body: {} }));
    } catch (err) {
      remember(`render:${uid}`, err);
      show(uid);
    }
  };
  const startRenderUpload = async (uid) => {
    const prefs = readUploadPrefs();
    const run = async () => {
      try {
        followRender(uid, await api(`/api/matches/${uid}/render-upload`, { method: 'POST', body: { privacy: prefs.privacy, playlist: prefs.playlist } }));
      } catch (err) {
        if (err.code === 'signin') return fill(msg, signinNotice({ retry: run, errorNotice }));
        remember(`render:${uid}`, err);
        show(uid);
      }
    };
    await run();
  };
  const startUpload = async (u) => {
    // No question: the privacy and playlist last chosen in a YouTube box (Unlisted, into the playlist, at first).
    const prefs = readUploadPrefs();
    const file = u.outputPath ? 'video' : 'original';
    // A re-rendered video replaces the one on YouTube, which can't be brought back: the one question asked here.
    const replace = reRendered(u);
    if (replace && !confirm(`Replace ${u.youtubeUrl} on YouTube?\n\nThe new render is uploaded, then the old video is deleted with its views and comments. The link changes, so links already shared stop working.`)) return;
    const run = async () => {
      try {
        followUpload(u.id, await api(`/api/matches/${u.id}/youtube`, { method: 'POST', body: { file, privacy: prefs.privacy, playlist: prefs.playlist, replace } }));
      } catch (err) {
        // Nobody signed in (Google ends it after 7 days): open the sign-in, then upload once it's done.
        if (err.code === 'signin') return fill(msg, signinNotice({ retry: run, errorNotice }));
        remember(`upload:${u.id}`, err);
        show(u.id);
      }
    };
    await run();
  };
  // Jobs queued by Render all / Upload all / Render and upload all: each video's row follows its own (progress, Stop), as when started there.
  const followQueued = (jobs, followOne) => {
    for (const j of jobs ?? []) followOne(Number(j.key.split(':')[1]), j);
  };
  const stopJob = async (uid, jobsOf, question) => {
    const job = jobsOf.get(uid);
    if (!job || !confirm(question)) return;
    await api(`/api/jobs/${job.id}/stop`, { method: 'POST' }).catch((err) => fill(msg, errorNotice(err)));
  };
  const nextStep = (u) => {
    const render = renderJobs.has(u.id) || unitStage(u) === 'render';
    const upload = uploadJobs.has(u.id) || !u.youtubeUrl || reRendered(u);
    if (!render && !upload) return null;
    return h('div', { class: 'next-step' }, render ? renderControl(u.id) : null, upload ? uploadControl(u) : null);
  };
  // A filmed video's next steps, after its status labels; nothing for one without a video.
  const stepsOf = (u) => (u.videoIds?.length ? nextStep(u) : null);

  // A match of one game takes its video as Game 1, never the whole match (one linked before the move stays shown as it is).
  const oneGame = (m) => m.games?.length === 1 && !m.videoIds.length;
  const perGame = (m) => m.units.length >= 2 || oneGame(m) || m.units.some((u) => u.videoIds.length);
  // Where a video dropped on a match goes: its Game 1 for a match of one game.
  const dropUnit = (m) => (oneGame(m) && m.units.length ? { ...m.units[0], parent: m } : m);
  const gamesLinked = (m) => m.units.some((u) => u.videoIds.length);
  const unitsOf = (m) => m.units.map((u) => ({ ...u, parent: m }));
  const hasVideo = (m) => m.videoIds.length > 0 || gamesLinked(m);
  const filmedUnits = (m) => m.videoIds.length ? [m] : m.units.filter((u) => u.videoIds.length);
  // Tagged: every rally has a winner and who served first is chosen (serverSet false: not yet).
  const isTagged = (u) => u.rallyCount > 0 && u.tagged === u.rallyCount && u.serverSet !== false;
  // A tagged score that differs from the result is still to tag: no Render here until it's fixed (as Render all).
  const unitStage = (u) => u.youtubeUrl && !reRendered(u) ? 'done' : u.outputPath ? 'upload' : isTagged(u) && u.check?.ok !== false ? 'render' : 'tag';

  // A suggested video: link it, or watch it first and choose another when it's wrong.
  const suggestedCell = (u, s) => {
    const v = byId.get(s.ids[0]);
    return h('div', { class: 'video-suggestion stack' },
      h('div', { class: 'row small' }, h('span', { class: 'pill warn' }, 'Suggested video'),
        h('span', { class: 'muted' }, when(v?.recordedAt, { date: false }))),
      h('div', { class: 'video-file small', title: v?.name }, v?.name ?? 'Video'),
      s.lateMin && !s.game ? h('span', { class: 'small muted' }, `${Math.abs(s.lateMin)} min ${s.lateMin > 0 ? 'after' : 'before'} scheduled`) : null,
      h('div', { class: 'row tight' },
        h('button', { class: 'small primary', onclick: () => link(u, s.ids) }, icon('link', 13), 'Link video'),
        chooser(u, 'Review or change…')));
  };

  const videoCell = (m) => {
    if (m.videoIds.length) return linkedCell(m);
    if (oneGame(m)) return h('div', { class: 'game-video-summary small' }, icon('film', 15), gamesLinked(m) ? 'Game 1 filmed' : 'One game: its video goes on Game 1 below');
    if (gamesLinked(m)) return h('div', { class: 'game-video-summary small' }, icon('film', 15), `${filmedUnits(m).length} of ${m.units.length} games filmed`);
    const s = suggestionOf(m);
    if (s) return suggestedCell(m, s);
    const games = gameSuggestions(m);
    if (games.length) {
      return h('div', { class: 'stack' },
        h('span', { class: 'small' }, h('span', { class: 'pill warn' }, 'Suggested'), ` ${games.length} game videos`),
        h('div', { class: 'row tight' }, h('button', {
          class: 'small primary',
          onclick: async () => {
            try {
              for (const g of games) await api(suggestionPath(g), { method: 'PUT', body: { videoIds: g.ids } });
              renderTournament(id);
            } catch (err) {
              fill(msg, errorNotice(err));
            }
          },
        }, `Link ${games.length === 2 ? 'both' : `all ${games.length}`}`), chooser(m, 'Review or change…')));
    }
    return chooser(m);
  };

  const unitVideoCell = (u) => {
    if (u.videoIds.length) return linkedCell(u);
    const s = suggestionOf(u.parent, u.game);
    return s ? suggestedCell(u, s) : chooser(u);
  };

  // A match's own YouTube link; for a match filmed game by game, once a game is uploaded, the tournament's playlist.
  const youtubeTag = (m, tag) => {
    const up = m.youtubeUrl ? [] : (m.units ?? []).filter((u) => u.youtubeUrl).map((u) => u.game);
    if (!up.length) return tag(Boolean(m.youtubeUrl), 'youtube', m.youtubeUrl ? 'YouTube ↗' : 'YouTube', m.youtubeUrl ?? 'Not on YouTube yet', m.youtubeUrl);
    const which = `Game${up.length > 1 ? 's' : ''} ${up.join(' and ')} on YouTube`;
    return data.playlistUrl
      ? tag(true, 'youtube', 'Playlist ↗', `${which}: opens the tournament’s playlist`, data.playlistUrl)
      : tag(true, 'youtube', `${up.length}/${m.units.length} on YouTube`, `${which} (added by hand, so not in a playlist made by the app)`);
  };

  // What's done for a match (or game), as a row of labels: each in its own colour when done, greyed when not.
  // A wrong score is fixed in the tagging, or, when Badminton England has it wrong, in the result itself.
  const correctScore = (m) => {
    const match = m.parent ?? m;
    const tagged = [];
    for (const u of match.units ?? []) if (u.rallyCount && u.tagGames?.[u.game - 1]) tagged[u.game - 1] = u.tagGames[u.game - 1];
    if (match.rallyCount) match.tagGames.forEach((g, i) => { tagged[i] ??= g; });
    openScoreDialog(match, { tagged, errorNotice, onSaved: () => renderTournament(id, h('div', { class: 'notice ok' }, 'The score is saved.')) });
  };
  const wrongScoreTag = (m, title) => (custom ? h('span', { class: 'tag score-bad', title }, 'Score ≠')
    : h('button', { type: 'button', class: 'tag score-bad', title: `${title} Click to correct the result.`, onclick: () => correctScore(m) }, 'Score ≠'));
  // Tagged automatically and not reviewed yet: opens the video to check it (the editor has Mark as reviewed).
  const autoTag = (u) => (u.autoTagged ? h('a', { class: 'tag auto', href: `#/m/${u.id}`, title: `Tagged automatically on ${when(u.autoTagged)}: open it to check the rallies, then Mark as reviewed in the editor` }, 'Auto-tagged') : null);
  const correctedTag = (m) => (m.beGames ? h('button', { type: 'button', class: 'tag score-fixed', title: `${correctedTitle(m)}. Click to change.`, onclick: () => correctScore(m) }, 'Score corrected') : null);
  const statusCell = (m) => {
    if (!m.videoIds?.length && !(m.units && gamesLinked(m))) return m.units ? h('span', { class: 'small muted' }, 'Not filmed') : null;
    const tag = (done, kind, text, title, href = null) => (done && href
      ? h('a', { class: `tag ${kind}`, href, target: '_blank', rel: 'noopener', title }, text)
      : h('span', { class: `tag ${kind}${done ? '' : ' off'}`, title }, text));
    if (m.units && !m.videoIds.length && gamesLinked(m)) {
      const units = filmedUnits(m);
      const total = m.units.length;
      const tagged = units.filter(isTagged).length;
      const rendered = units.filter((u) => u.outputPath).length;
      const checks = units.filter((u) => u.rallyCount && u.check && u.games?.length);
      const bad = checks.some((u) => !u.check.ok);
      const scoreOk = checks.length === total && !bad;
      return h('div', { class: 'row tags' },
        tag(tagged > 0, tagged < total ? 'rallies part' : 'rallies', `${tagged}/${total} tagged games`, 'Games with every rally tagged and who served first chosen'),
        bad ? wrongScoreTag(m, 'A game’s tagged score differs from the result: fix its tagging in the editor to render it here or with Render all tagged.')
          : tag(scoreOk, scoreOk ? 'score-ok' : 'score', scoreOk ? 'Score ✓' : 'Score', 'Tagged game scores checked against the result'),
        correctedTag(m),
        units.some((u) => u.autoTagged) ? h('span', { class: 'tag auto', title: 'Games tagged automatically and not reviewed yet: open each to check it' }, `${units.filter((u) => u.autoTagged).length} auto-tagged`) : null,
        tag(rendered > 0, 'render', `${rendered}/${total} rendered`, 'Rendered game videos'),
        youtubeTag(m, tag));
    }
    const allTagged = m.rallyCount > 0 && m.tagged === m.rallyCount;
    const noServer = allTagged && m.serverSet === false; // every winner tagged, but who served first not chosen
    const checked = m.rallyCount > 0 && m.check && m.games?.length;
    return h('div', { class: 'row tags' },
      tag(m.rallyCount > 0, m.rallyCount && (!allTagged || noServer) ? 'rallies part' : 'rallies',
        !m.rallyCount ? 'Rallies' : noServer ? `${m.rallyCount} rallies · serve?` : allTagged ? `${m.rallyCount} rallies` : `${m.tagged}/${m.rallyCount} rallies`,
        !m.rallyCount ? 'No rallies yet' : noServer ? 'Every rally has a winner; choose who served first in the editor (Scoring tab)' : allTagged ? 'Every rally has a winner' : `${m.rallyCount - m.tagged} rallies have no winner yet`),
      checked
        ? m.check.ok ? tag(true, 'score-ok', 'Score ✓', `Tagged: ${gamesText(m.tagGames)}, the same as the result`)
          : wrongScoreTag(m, `Tagged: ${gamesText(m.tagGames)}, not the result. Fix the tagging in the editor to render it here or with Render all tagged.`)
        : tag(false, 'score', 'Score', 'The tagged score, checked against the result once there are rallies'),
      m.parent ? null : correctedTag(m),
      autoTag(m),
      reRendered(m)
        ? tag(true, 'render part', 'Re-rendered', 'Rendered again since it went on YouTube: the video there is the older one until you upload this')
        : tag(Boolean(m.outputPath), 'render', 'Rendered', m.outputPath ? 'Rendered' : 'Not rendered yet'),
      youtubeTag(m, tag),
      m.favourites ? h('span', { class: 'pill highlight', title: 'Favourite (★) rallies: they make the highlights video and reels' }, `★ ${m.favourites} Highlight${m.favourites === 1 ? '' : 's'}`) : null);
  };

  // badminfo's chance before the match, each side's with its names.
  const shortTeam = (team) => (team.length > 1 ? team.map((n) => n.trim().split(/\s+/).at(-1)).join(' / ') : team[0] ?? '');
  const chanceCell = (m) => {
    if (typeof m.people?.chance !== 'number') return h('span', { class: 'small muted' }, 'Not available');
    const [pa, pb] = percents(m.people.chance);
    // In the list each side's chance sits level with its names (rows as tall as the score boxes),
    // the bar level with the event line; Upset / Close / Favourite won goes beside the side that won.
    const kind = resultLabel(m.people.chance, m.winner);
    const row = (k, pct, team) => h('div', { class: 'chance-row' }, h('span', { class: 'pct' }, pct), team.length > 1 ? h('span', {}, shortTeam(team)) : null,
      kind && m.winner === k + 1 ? resultPill(kind) : null);
    return h('div', { class: `chance-cell small${m.games?.length ? ' scored' : ''}`, title: `badminfo’s chance before the match: ${teamName(m.teamA)} ${pa}, ${teamName(m.teamB)} ${pb}` },
      h('div', { class: 'chance-meter', 'aria-hidden': 'true' }, h('span', { style: { width: pa } })),
      row(0, pa, m.teamA), row(1, pb, m.teamB));
  };

  const gameLabel = (u) => [h('strong', {}, `Game ${u.game}`), u.parent.games[u.game - 1] ? h('span', { class: 'muted' }, ` (${u.parent.games[u.game - 1].join('-')})`) : null];

  // Each name links to the player's page and carries their badminfo rating for this event, when known.
  // Your starred players get a gold mark (by badminfo id, else by name).
  const starred = (n, id) => data.favourites.some((f) => (id && f.id === id) || namesMatch(f.name, n));
  const named = (m, k) => (k ? m.teamB : m.teamA).map((n, i) => {
    const id = m.people?.ids?.[k]?.[i];
    const st = m.people?.teams?.[k]?.[i];
    const name = id ? h('a', { class: 'plain', href: `#/p/${id}` }, n) : n;
    return [i ? ' / ' : '', starred(n, id) ? h('span', { class: 'fav-name', title: 'One of your players' }, '★ ', name) : name,
      st?.rating ? h('span', { class: 'rating-chip', title: `badminfo rating${st.grade ? `, grade ${st.grade}` : ''}` }, st.rating) : null];
  });
  // The winners in green with a tick, the losers in red, once the result is in.
  const side = (m, k) => (!m.winner ? '' : m.winner === k + 1 ? 'team-won' : 'team-lost');
  const teams = (m) => h('div', { class: 'matchup' }, [0, 1].map((k) =>
    h('div', { class: `team-line ${side(m, k)}` },
      h('div', { class: 'team-name' }, h('span', { class: 'team-result', title: m.winner === k + 1 ? 'Winner' : '' }, m.winner === k + 1 ? '✓' : ''), h('span', {}, named(m, k))),
      m.games?.length ? h('div', { class: 'team-scores' }, m.games.map((g, j) =>
        h('span', { class: `game-point${g[k] > g[1 - k] ? ' win' : g[k] < g[1 - k] ? ' lose' : ''}`, title: `Game ${j + 1}: ${teamName(k ? m.teamB : m.teamA)} ${g[k]}`, 'aria-label': `Game ${j + 1}: ${g[k]}` }, g[k]))) : null)));

  const eventLine = (m) => h('div', { class: 'match-event small' },
    h('span', { class: 'event-label' }, m.draw || 'Match'),
    h('span', { class: 'muted', title: m.beRound && m.beRound !== m.round ? `Badminton England calls it ${m.beRound}: the fixture's place in the group, not when it's played` : null }, m.round),
    !m.games?.length ? h('span', { class: 'muted result-pending', title: 'No result is recorded: not played yet, or played but its result isn’t in yet (Update results)' }, 'No result yet') : null);

  // One game: its thumbnail when filmed, its name and score, progress, its next steps (Render, Upload) and
  // its video (Open, a suggestion or the chooser).
  // Unstarring while the star filter is on takes the row away.
  const starChanged = (item) => (on) => {
    item.favourite = on;
    if (viewState.stars) drawTable();
  };
  const gameRow = (u) => h('div', { class: 'game-video-row', 'data-anchor': u.id ? `u${u.id}` : null, ...dropOn(u) },
    u.videoIds.length ? thumbOf(u, lengthOf(u), false) : null,
    h('div', { class: 'game-video-heading' }, h('div', { class: 'small game-name' }, u.id ? [matchStar(u.id, u.favourite, { what: 'game', onChange: starChanged(unitById(u.id)) }), ' '] : null, gameLabel(u)), statusCell(u)),
    u.videoIds.length ? h('div', { class: 'game-video-steps' }, stepsOf(u)) : null,
    h('div', { class: 'game-video-controls' }, unitVideoCell(u)));

  // A match filmed game by game: its filmed games always show; the games still without a video
  // (all of them, before any is linked) fold away, open or shut as last left in this session.
  const gameDetails = (m) => {
    const units = starredUnits(unitsOf(m), viewState.stars);
    const linked = units.filter((u) => u.videoIds.length);
    const rest = units.filter((u) => !u.videoIds.length);
    const suggested = gameSuggestions(m).length;
    // One game: its row always shows, filmed or not (nothing to fold away).
    if (oneGame(m)) return h('div', { class: 'match-games-filmed' }, h('div', { class: 'game-video-list' }, units.map(gameRow)));
    const fold = rest.length ? h('details', { class: 'match-games', open: viewState.stars === 'games' || expandedGames.has(m.id), ontoggle: (e) => {
      if (viewState.stars === 'games') return; // opened for the filter: not the user's own choice
      if (e.target.open) expandedGames.add(m.id);
      else expandedGames.delete(m.id);
    } },
    h('summary', {},
      h('span', {}, linked.length ? `${rest.length} game${rest.length === 1 ? '' : 's'} without a video` : 'Game videos'),
      h('span', { class: 'small muted' }, suggested ? `${suggested} suggested` : linked.length ? '' : `${units.length} games`)),
    h('div', { class: 'game-video-list' }, rest.map(gameRow))) : null;
    return linked.length ? h('div', { class: 'match-games-filmed' }, h('div', { class: 'game-video-list' }, linked.map(gameRow)), fold) : fold;
  };

  const listView = (list) => h('div', { class: 'table-scroll tournament-table' }, h('table', {},
    h('thead', {}, h('tr', {}, ['Time / court', 'Match & result', 'Win chance', 'Video', 'Progress'].map((x) => h('th', { scope: 'col' }, x)))),
    list.map((m) => h('tbody', { class: `match-group${m.mine ? ' mine' : ''}`, 'data-anchor': `m${m.id}`, ...dropOn(dropUnit(m)) },
      h('tr', { class: `match-main${m.mine ? ' mine' : ''}` },
        h('td', { class: 'match-schedule' },
          h('div', { class: 'row tight' }, matchStar(m.id, m.favourite, { onChange: starChanged(m) }), h('strong', {}, m.time)),
          courtOf(m) ? h('div', { class: 'small match-court', title: m.court }, courtOf(m)) : null,
          m.duration ? h('div', { class: 'small muted' }, `${m.duration} min`) : null),
        h('td', { class: 'match-details' }, eventLine(m), teams(m), custom ? custom.actions(m) : null),
        h('td', { class: 'match-chance', 'data-label': 'Win chance' }, chanceCell(m)),
        h('td', { class: 'match-video', 'data-label': 'Video' }, m.videoIds.length ? thumbOf(m, lengthOf(m), false) : null, videoCell(m)),
        h('td', { class: 'match-progress', 'data-label': 'Progress' }, statusCell(m), stepsOf(m))),
      // Game by game, unless one video covers the whole match.
      perGame(m) && !m.videoIds.length ? h('tr', { class: 'match-games-row' }, h('td', { colspan: 5 }, gameDetails(m))) : null))));

  const thumbOf = (u, total, big = true) => h('a', { class: big ? 'thumb' : 'thumb small-thumb', href: `#/m/${u.id}`, title: 'Open' },
    h('img', { src: u.thumb, alt: '', loading: 'lazy', onerror: (e) => { e.target.remove(); } }),
    h('span', { class: 'play' }, '▶'),
    h('span', { class: 'length' }, clock(total)));
  const lengthOf = (u) => u.videoIds.map((v) => byId.get(v)).filter(Boolean).reduce((t, v) => t + (v.duration ?? 0), 0);

  const gridView = (list) => h('div', { class: 'match-grid' }, list.map((m) => {
    const filmed = m.videoIds.length > 0;
    const games = perGame(m) && !filmed;
    return h('article', { class: `match-card${m.mine ? ' mine' : ''}`, 'data-anchor': `m${m.id}`, ...dropOn(dropUnit(m)) },
      filmed
        ? thumbOf(m, lengthOf(m))
        : null,
      h('div', { class: 'match-body' },
        h('div', { class: 'row tight small match-card-schedule' }, matchStar(m.id, m.favourite, { onChange: starChanged(m) }), h('strong', {}, m.time),
          courtOf(m) ? h('span', { title: m.court }, `· ${courtOf(m)}`) : null, m.duration ? h('span', { class: 'muted' }, `· ${m.duration} min`) : null),
        eventLine(m),
        teams(m),
        typeof m.people?.chance === 'number' ? h('div', { class: 'match-card-chance' }, h('div', { class: 'small muted' }, 'Win chance'), chanceCell(m)) : null,
        statusCell(m),
        stepsOf(m),
        custom ? custom.actions(m) : null,
        h('div', { class: 'match-card-video' }, videoCell(m)),
        games ? gameDetails(m) : null));
  }));

  const search = h('input', { type: 'search', value: viewState.search, placeholder: 'Find a player, event, round or court…', 'aria-label': 'Find a match in this tournament', oninput: () => { viewState.search = search.value; drawTable(); } });
  // Two kinds of progress filter, never mixed. Done so far (also what the totals' clicks pick) counts a video that
  // went further: Tagged includes tagged videos since rendered or uploaded, Rendered includes those on YouTube.
  // Next step is where each video is now: Ready for YouTube is rendered and not uploaded yet.
  const DONE = { filmed: ['Filmed', 'linked'], tagged: ['Tagged', 'tagged'], rendered: ['Rendered', 'rendered'], youtube: ['On YouTube', 'on YouTube'] };
  const NEXT = { unlinked: ['Needs a video'], tag: ['Needs tagging', 'to tag'], render: ['Ready to render', 'ready to render'], upload: ['Ready for YouTube', 'ready for YouTube'], todo: ['To do: tag, render or upload', 'to do'], review: ['Auto-tagged: to review', 'auto-tagged, to review'] };
  const doneSoFar = {
    filmed: () => true,
    tagged: (u) => isTagged(u),
    rendered: (u) => Boolean(u.outputPath),
    youtube: (u) => Boolean(u.youtubeUrl),
  };
  const unitPasses = (u, f) => (Object.hasOwn(doneSoFar, f) ? doneSoFar[f](u) : f === 'todo' ? ['tag', 'render', 'upload'].includes(unitStage(u)) : f === 'review' ? Boolean(u.autoTagged) : unitStage(u) === f);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  if (viewState.progress === 'done') viewState.progress = 'youtube'; // its name before 1.60.0
  const progressFilter = h('select', { 'aria-label': 'Filter by progress', onchange: () => setProgress(progressFilter.value) },
    h('option', { value: '' }, 'All progress'),
    h('optgroup', { label: 'Done so far' }, Object.entries(DONE).map(([value, [label]]) => h('option', { value }, label))),
    h('optgroup', { label: 'Next step' }, Object.entries(NEXT).map(([value, [label]]) => h('option', { value }, label))));
  progressFilter.value = viewState.progress;
  const setProgress = (value) => {
    progressFilter.value = value;
    viewState.progress = value;
    drawTable();
  };
  const starFilter = h('select', { 'aria-label': 'Filter by star', onchange: () => { viewState.stars = starFilter.value; drawTable(); } },
    h('option', { value: '' }, 'Starred or not'), h('option', { value: 'matches' }, '★ Favourite matches'), h('option', { value: 'games' }, '★ Favourite games'));
  starFilter.value = viewState.stars;
  const matchCount = h('span', { class: 'small muted match-count', role: 'status', 'aria-live': 'polite' });
  const hideNoVideo = h('input', { type: 'checkbox', checked: prefs.hideNoVideo, onchange: (e) => setPref('hideNoVideo', e.target.checked) });
  const clearFilters = () => {
    search.value = '';
    progressFilter.value = '';
    starFilter.value = '';
    whoSel.value = '';
    hideNoVideo.checked = false;
    Object.assign(prefs, { who: '', hideNoVideo: false });
    Object.assign(viewState, { search: '', progress: '', stars: '' });
    writePrefs(prefs);
    drawTable();
  };
  const clearFilterBtn = h('button', { class: 'small ghost', onclick: clearFilters }, 'Clear filters');

  // The matches the filters show (also what Share YouTube links shares).
  const shownMatches = () => {
    // One favourite: only their matches. All favourites: theirs, and any other match with a video.
    const picked = (m) => (!anyMine || !prefs.who ? true : prefs.who === 'fav' ? m.mine || hasVideo(m) : hasFav(m, Number(prefs.who)));
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return matches.filter((m) => {
      if (!picked(m) || (prefs.hideNoVideo && !hasVideo(m))) return false;
      const text = [...m.teamA, ...m.teamB, m.draw, m.round, m.beRound, m.court, courtOf(m), m.time, m.date].join(' ').toLowerCase();
      if (!words.every((word) => text.includes(word))) return false;
      if (!passesStars(m, viewState.stars)) return false;
      if (!progressFilter.value) return true;
      if (progressFilter.value === 'unlinked') return !m.videoIds.length && (!m.units.length || m.units.some((u) => !u.videoIds.length));
      return starredUnits(filmedUnits(m), viewState.stars).some((u) => unitPasses(u, progressFilter.value));
    });
  };
  // The list's win chances sit level with their side's names: each chance row is given its team line's
  // height (names can wrap to two lines), again whenever that changes. The CSS uses it on wide screens only.
  const chanceLines = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const rows = target.closest('tr')?.querySelectorAll('.chance-row') ?? [];
      target.querySelectorAll('.team-line').forEach((line, i) => rows[i]?.style.setProperty('--line-h', `${line.offsetHeight}px`));
    }
  });
  const lineUpChances = () => {
    chanceLines.disconnect();
    table.querySelectorAll('.tournament-table tr.match-main .matchup').forEach((el) => chanceLines.observe(el));
  };

  const drawTable = () => {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const shown = shownMatches();
    const days = [...new Set(shown.map((m) => m.date))];
    const view = prefs.view === 'grid' ? gridView : listView;
    // A video filter says how many videos it found as well: several can belong to one match.
    const f = progressFilter.value;
    const what = (DONE[f] ?? NEXT[f])?.[1];
    const videosFound = what ? `${plural(shown.flatMap((m) => starredUnits(filmedUnits(m), viewState.stars)).filter((u) => unitPasses(u, f)).length, 'video')} ${what} · ` : '';
    matchCount.textContent = `${videosFound}Showing ${shown.length} of ${matches.length} match${matches.length === 1 ? '' : 'es'}`;
    drawOverview();
    clearFilterBtn.hidden = !search.value && !progressFilter.value && !viewState.stars && !prefs.hideNoVideo && (!anyMine || !prefs.who);
    // Each day: its filmed matches first, then the rest folded under "Not filmed (n)", both in time order.
    // Nothing folds while the tournament has nothing filmed (there's nothing else to see yet). A search or
    // Needs a video opens the folds with results; the folds the user opened or shut come back after.
    const folding = matches.some(hasVideo);
    const findingVideos = Boolean(words.length || viewState.stars || progressFilter.value === 'unlinked');
    const notFilmedOpen = viewState.notFilmedOpen;
    fill(table, days.map((d) => {
      const onDay = shown.filter((m) => m.date === d);
      const filmedOnDay = onDay.filter(hasVideo);
      const rest = onDay.filter((m) => !hasVideo(m));
      return h('section', { class: 'match-day', 'aria-label': day(d) },
        h('h2', { class: 'day-title' }, day(d), h('span', { class: 'small muted' }, `${onDay.length} match${onDay.length === 1 ? '' : 'es'} · ${filmedOnDay.length} filmed`)),
        !folding ? view(onDay) : [
          filmedOnDay.length ? view(filmedOnDay) : null,
          rest.length ? h('details', {
            class: 'not-filmed',
            open: findingVideos || notFilmedOpen.has(d),
            ontoggle: (e) => {
              if (findingVideos) return; // opened for the search: not the user's own choice
              if (e.target.open) notFilmedOpen.add(d);
              else notFilmedOpen.delete(d);
            },
          }, h('summary', {}, `Not filmed (${rest.length})`), view(rest)) : null]);
    }));
    lineUpChances();
    if (!shown.length) fill(table, h('div', { class: 'match-empty' },
      emptyState('film', custom && !matches.length ? 'No matches yet: add the first one above.' : 'No matches fit these filters.'),
      matches.length ? h('button', { class: 'small', onclick: clearFilters }, 'Clear filters') : null));
  };

  const setPref = (k, v) => {
    prefs[k] = v;
    writePrefs(prefs);
    drawViewButtons();
    drawTable();
  };
  const whoSel = h('select', { class: 'small', 'aria-label': 'Whose matches', onchange: (e) => setPref('who', e.target.value) },
    h('option', { value: '' }, 'Every match'), h('option', { value: 'fav' }, '★ Favourite players’ matches'),
    data.favourites.map((f) => h('option', { value: String(f.key) }, `${f.name}’s matches`)));
  whoSel.value = prefs.who;
  const viewButtons = h('div', { class: 'segmented', role: 'group', 'aria-label': 'View' });
  const drawViewButtons = () => fill(viewButtons, [['list', 'List'], ['grid', 'Grid']].map(([v, label]) =>
    h('button', { class: 'small', 'aria-pressed': String(prefs.view === v), onclick: () => setPref('view', v) }, icon(v, 15), label)));
  drawViewButtons();
  const toolbar = h('div', { class: 'tournament-toolbar' },
    h('div', { class: 'row spread' }, h('h2', {}, 'Matches'), h('div', { class: 'row' }, matchCount, viewButtons)),
    h('div', { class: 'match-filters' }, search, anyMine ? whoSel : null, progressFilter, starFilter,
      h('label', { class: 'row small' }, hideNoVideo, 'With video only'), clearFilterBtn,
      shareButton({
        title: () => `${tournament.name} · YouTube videos`,
        // In time order, each with its own link and its games' links.
        matches: () => shownMatches().map((m) => ({ ...m, links: [m.youtubeUrl && viewState.stars !== 'games' ? { game: 0, url: m.youtubeUrl } : null, ...starredUnits(m.units, viewState.stars).filter((u) => u.youtubeUrl).map((u) => ({ game: u.game, url: u.youtubeUrl }))].filter(Boolean) })),
      })),
    matches.some((m) => m.units.length >= 2 && !hasVideo(m)) ? h('p', { class: 'hint' }, 'A match takes one video for the whole match, or one per game under Game videos.') : null);

  const filmed = matches.flatMap(filmedUnits);
  // The whole tournament's totals, whatever the filters: matches, then videos (a match filmed game by game has one per
  // game). A video total is a button for its Done so far filter; pressed again, it clears it.
  const videosOf = `of ${plural(filmed.length, 'video')}`;
  const overview = h('div', { class: 'tournament-overview', 'aria-label': 'This tournament’s totals' });
  const drawOverview = () => fill(overview,
    h('div', { class: 'tournament-metric' }, h('span', { class: 'metric-label' }, 'Matches'), h('strong', {}, matches.length), h('span', { class: 'small muted' }, `${matches.filter(hasVideo).length} filmed`)),
    [['filmed', 'Videos', 'linked to a match or game'], ['tagged', 'Tagged', videosOf], ['rendered', 'Rendered', videosOf], ['youtube', 'On YouTube', videosOf]].map(([filter, label, detail]) =>
      h('button', {
        type: 'button', class: 'tournament-metric', 'aria-pressed': String(progressFilter.value === filter),
        title: progressFilter.value === filter ? 'Show every match again' : `Show the matches with a video ${DONE[filter][1]}`,
        onclick: () => setProgress(progressFilter.value === filter ? '' : filter),
      }, h('span', { class: 'metric-label' }, label), h('strong', {}, filmed.filter(doneSoFar[filter]).length), h('span', { class: 'small muted' }, detail))));

  const linkAll = suggestions.length ? h('button', {
    class: 'primary',
    onclick: async () => {
      try {
        for (const s of suggestions) await api(suggestionPath(s), { method: 'PUT', body: { videoIds: s.ids } });
        renderTournament(id);
      } catch (err) {
        fill(msg, errorNotice(err));
      }
    },
  }, `Link all ${suggestions.length} suggested`) : null;

  // Every linked video back to unlinked, e.g. to start the linking again.
  const linkedCount = videos.filter((v) => v.matchId).length;
  const unlinkAllBtn = linkedCount ? h('button', {
    title: 'Unlink every video from this tournament’s matches and games',
    onclick: async () => {
      if (!confirm(`Unlink all ${linkedCount} video${linkedCount === 1 ? '' : 's'} from ${tournament.name}’s matches? Each video takes its tagging with it, ready for the match or game you link it to next; render and YouTube status are cleared. The video files aren’t touched.`)) return;
      try {
        const r = await api(`/api/tournaments/${id}/unlink-all`, { method: 'POST' });
        renderTournament(id, h('div', { class: 'notice ok' }, `Unlinked ${r.unlinked} video${r.unlinked === 1 ? '' : 's'}.`));
      } catch (err) {
        fill(msg, errorNotice(err));
      }
    },
  }, icon('link', 16), 'Unlink all') : null;

  // ---- new videos in this tournament's folder: the scan of its Videos page, started and followed from here ----
  const scanBox = h('div');
  const followScan = async (start) => {
    scanBtn.disabled = true;
    try {
      const r = await runJob(scanBox, start);
      if (!scanBox.isConnected) return; // left, or drawn again meanwhile (the new page follows the scan itself)
      const undo = async () => {
        try {
          await api('/api/videos/unlink', { method: 'POST', body: { ids: r.linked.map((l) => l.videoId) } });
          renderTournament(id);
        } catch (err) {
          fill(msg, errorNotice(err));
        }
      };
      const matchOf = (l) => {
        const m = matches.find((x) => x.id === l.parentId);
        return m && { ...m, id: l.matchId, game: l.game };
      };
      renderTournament(id, h('div', { class: 'stack' }, scanNotice(r, { undo, matchOf }),
        r.askWhose ? h('div', { class: 'notice warn' }, 'The videos don’t show clearly whose matches were filmed. Choose the player under “Filmed” on ', h('a', { href: `#/videos/${id}` }, 'this tournament’s Videos page'), ', then scan again.') : null));
    } catch (err) {
      fill(scanBox, errorNotice(err));
      scanBtn.disabled = false;
    }
  };
  const scanBtn = tournament.videoFolder ? h('button', {
    type: 'button',
    title: `Look for new videos in ${tournament.videoFolder} (on any drive), and link each one that surely shows a match or game without a video`,
    onclick: () => followScan(() => api(`/api/tournaments/${id}/videos/scan`, { method: 'POST' })),
  }, icon('scan', 16), 'Scan video folder')
    : h('a', { class: 'btn', href: `#/videos/${id}`, title: 'No video folder is chosen for this tournament yet: choose it, and it’s scanned straight away' }, icon('scan', 16), 'Scan video folder');

  // ---- highlight reel: everyone's ★ rallies here, or one favourite player's ----
  const reelBtn = h('button', {
    title: 'Join the ★ rallies of the filmed matches here into one video',
    onclick: async () => {
      const who = h('select', { 'aria-label': 'Whose rallies' }, h('option', { value: '' }, 'Everyone’s ★ rallies'), data.favourites.map((f) => h('option', { value: String(f.key) }, `${f.name}’s matches`)));
      if (data.favourites.some((f) => String(f.key) === prefs.who)) who.value = prefs.who;
      // A favourite by badminfo id when known, else by name.
      const whose = () => {
        const f = data.favourites.find((x) => String(x.key) === who.value);
        return f ? (f.id ? { playerId: f.id } : { player: f.name }) : {};
      };
      const info = h('span', { class: 'small muted' });
      const jobBox = h('div');
      const count = async () => {
        try {
          const r = await api(`/api/reels?${new URLSearchParams({ tournamentId: id, ...whose() })}`);
          fill(info, `${r.favourites} ★ rall${r.favourites === 1 ? 'y' : 'ies'} from ${r.matches} filmed match${r.matches === 1 ? '' : 'es'}`);
          make.disabled = !r.favourites;
        } catch (err) {
          fill(info, err.message);
        }
      };
      const make = h('button', {
        class: 'primary small',
        onclick: async () => {
          make.disabled = true;
          try {
            const r = await runJob(jobBox, () => api('/api/reels', { method: 'POST', body: { tournamentId: Number(id), ...whose() } }));
            fill(jobBox, h('div', { class: 'notice ok row' }, `Done: ${clock(r.seconds)} from ${r.matches} matches.`,
              h('button', { class: 'small', onclick: () => api('/api/reveal', { method: 'POST', body: { path: r.path } }) }, 'Show in folder')));
          } catch (err) {
            fill(jobBox, errorNotice(err));
          }
          make.disabled = false;
        },
      }, icon('highlights', 15), 'Make the reel');
      who.addEventListener('change', count);
      fill(msg, h('div', { class: 'card stack' }, h('h3', { class: 'card-title' }, icon('highlights'), 'Highlight reel'),
        h('div', { class: 'row' }, who, make, info),
        h('p', { class: 'hint' }, 'Each match gets a short card with its event and players, then its ★ rallies with its own scoreboard. Size, replays, logo and music follow Settings.'),
        jobBox));
      count();
    },
  }, icon('highlights', 16), 'Highlight reel');

  const renderAllBtn = h('button', {
    title: 'Queue a render of every filmed match whose rallies all have a winner, whose score agrees with the result and that isn’t rendered yet; they run one after another',
    onclick: async () => {
      renderAllBtn.disabled = true;
      try {
        const r = await api(`/api/tournaments/${id}/render-all`, { method: 'POST' });
        followQueued(r.jobs, followRender);
        fill(msg, h('div', { class: 'notice ok' }, r.queued ? [`Queued ${r.queued} render${r.queued === 1 ? '' : 's'}: each shows its progress below. `, h('a', { href: '#/jobs' }, 'Jobs page')]
          : 'Nothing to render: no filmed match here has every rally tagged, its score the same as the result and no video yet.'));
      } catch (err) {
        fill(msg, errorNotice(err));
      }
      renderAllBtn.disabled = false;
    },
  }, icon('scissors', 16), 'Render all tagged');

  const renderUploadAllBtn = h('button', {
    title: 'Render every filmed match here that is ready (as Render all tagged) and upload each when it’s done; rendered ones not on YouTube yet are uploaded too',
    onclick: async () => {
      const prefs = readUploadPrefs();
      if (!confirm(`Render every video here that is ready and upload it, and upload the rendered ones not on YouTube yet, as ${prefs.privacy}${prefs.playlist ? ', into the tournament’s playlist' : ''}?`)) return;
      const run = async () => {
        renderUploadAllBtn.disabled = true;
        try {
          const r = await api(`/api/tournaments/${id}/render-upload-all`, { method: 'POST', body: { privacy: prefs.privacy, playlist: prefs.playlist } });
          followQueued(r.jobs.filter((j) => j.kind === 'render'), followRender);
          followQueued(r.jobs.filter((j) => j.kind === 'upload'), followUpload);
          const queued = [r.renders ? `${plural(r.renders, 'render')}, each uploaded when done` : null, r.uploads ? `${plural(r.uploads, 'upload')} of videos already rendered` : null].filter(Boolean).join(', and ');
          fill(msg, h('div', { class: 'notice ok' }, queued ? [`Queued ${queued}: each shows its progress below. `, h('a', { href: '#/jobs' }, 'Jobs page')]
            : 'Nothing to do: no video here is ready to render, or rendered and waiting to go to YouTube.'));
        } catch (err) {
          fill(msg, err.code === 'signin' ? signinNotice({ retry: run, errorNotice, what: 'uploads' }) : errorNotice(err));
        }
        renderUploadAllBtn.disabled = false;
      };
      run();
    },
  }, icon('youtube', 16), 'Render and upload all');

  // Upload every video here without a YouTube link: the rendered whole videos, or the originals of those not
  // rendered. With the privacy and playlist last chosen in a YouTube box; one after another (Jobs page).
  const uploadAllBtn = (kind, label, tip) => {
    const btn = h('button', {
      title: tip,
      onclick: async () => {
        const prefs = readUploadPrefs();
        const what = kind === 'rendered' ? 'every rendered video here that isn’t on YouTube yet' : 'the original of every filmed video here that isn’t rendered or on YouTube yet';
        if (!confirm(`Upload ${what}, as ${prefs.privacy}${prefs.playlist ? ', into the tournament’s playlist' : ''}?`)) return;
        const run = async () => {
          btn.disabled = true;
          try {
            const r = await api(`/api/tournaments/${id}/upload-all`, { method: 'POST', body: { kind, privacy: prefs.privacy, playlist: prefs.playlist } });
            followQueued(r.jobs, followUpload);
            fill(msg, h('div', { class: 'notice ok' }, r.queued ? [`Queued ${r.queued} upload${r.queued === 1 ? '' : 's'}: each shows its progress below. `, h('a', { href: '#/jobs' }, 'Jobs page')]
              : kind === 'rendered' ? 'Nothing to upload: every rendered video here is on YouTube already.' : 'Nothing to upload: every filmed video here is rendered or on YouTube already.'));
          } catch (err) {
            // Nobody signed in (Google ends it after 7 days): open the sign-in, then upload once it's done.
            fill(msg, err.code === 'signin' ? signinNotice({ retry: run, errorNotice, what: 'uploads' }) : errorNotice(err));
          }
          btn.disabled = false;
        };
        run();
      },
    }, icon('youtube', 16), label);
    return btn;
  };
  const uploadRenderedBtn = uploadAllBtn('rendered', 'Upload all rendered', 'Upload the rendered whole video of every match (or game) here that isn’t on YouTube yet (not highlights or clips); they go one after another');
  const uploadOriginalBtn = uploadAllBtn('original', 'Upload all original', 'Upload the original video, as it is, of every filmed match (or game) here that isn’t rendered or on YouTube yet; they go one after another');

  const refreshBtn = h('button', {
    title: tournament.badminfoId
      ? 'Read the draws, match times and results again from badminfo and Badminton England (new tournaments fill in as they are played). Your tagging stays.'
      : 'Read the draws, match times and results again from Badminton England (new tournaments fill in as they are played). Your tagging stays.',
    onclick: async () => {
      refreshBtn.disabled = true;
      fill(msg, h('p', { class: 'muted small' }, tournament.badminfoId ? 'Updating from badminfo and Badminton England…' : 'Updating from Badminton England…'));
      try {
        const r = await api(`/api/tournaments/${id}/refresh`, { method: 'POST' });
        const before = matches.length;
        renderTournament(id, h('div', { class: 'notice ok' }, `Updated: ${r.matches} match${r.matches === 1 ? '' : 'es'}${r.matches > before ? ` (${r.matches - before} new)` : ''}, with the latest times and results.`));
      } catch (err) {
        fill(msg, errorNotice(err));
        refreshBtn.disabled = false;
      }
    },
  }, icon('refresh', 16), 'Update results');

  const unmatched = free.filter((v) => !suggested.has(v.id));
  // Opening the editor from here remembers the place to come back to.
  table.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#/m/"]');
    if (!a) return;
    const at = a.closest('[data-anchor]');
    tournamentReturn = { id: String(id), anchor: at?.dataset.anchor ?? null, top: at ? at.getBoundingClientRect().top : 0, ratio: scrollY / Math.max(1, document.documentElement.scrollHeight) };
  }, true);

  // Renders and uploads of this tournament's videos still waiting or running (from the editor, Render all, Upload all or this page) show here too.
  const unitIds = new Set(matches.flatMap((m) => [m.id, ...m.units.map((u) => u.id)]).filter(Boolean));
  api('/api/jobs').then(({ jobs }) => {
    // The latest job of each unit and kind: failed ones (this server run) show beside their button.
    const latest = new Map();
    for (const j of jobs) if (['render', 'upload'].includes(j.kind)) {
      const k = `${j.kind}:${Number(j.key.split(':')[1])}`;
      if (!latest.has(k) || (j.startedAt ?? 0) >= (latest.get(k).startedAt ?? 0)) latest.set(k, j);
    }
    for (const [k, j] of latest) {
      if (j.status !== 'failed' || !unitIds.has(Number(k.split(':')[1]))) continue;
      remember(k, { message: j.error ?? 'Failed', detail: j.detail, retryAt: j.retryAt });
      show(Number(k.split(':')[1]));
    }
    const scan = jobs.find((j) => j.key === `scan:t${id}` && (j.status === 'queued' || j.status === 'running'));
    if (scan && !scanBtn.disabled) followScan(async () => scan);
    for (const j of jobs) {
      const uid = Number(j.key.split(':')[1]);
      const live = unitIds.has(uid) && (j.status === 'queued' || j.status === 'running');
      if (live && j.kind === 'render' && !renderJobs.has(uid)) followRender(uid, j);
      if (live && j.kind === 'upload' && !uploadJobs.has(uid)) followUpload(uid, j);
    }
  }).catch(() => { /* the page works without it */ });

  fill(main,
    backLinks('#/', 'Tournaments', '', { up: true }), // always to the Tournaments list, not back into an editor
    pageHead(tournament.name,
      [tournament.start === tournament.end ? day(tournament.start) : `${day(tournament.start)} – ${day(tournament.end)}`, ' · ',
        !custom && courts.venues.length && courts.venues.length <= 3 ? [courts.venues.join(' · '), ' · '] : null,
        custom
          ? [h('span', { class: 'pill' }, 'Custom tournament'), tournament.venue ? ` · ${tournament.venue}` : null]
          : [leaguePill(tournament.league), tournament.league ? ' ' : null, h('a', { href: beUrl(tournament), target: '_blank', rel: 'noopener' }, 'Badminton England ↗')],
        tournament.badminfoId ? [' · ', h('a', { href: `https://badminfo.com/Tournament/${tournament.badminfoId}`, target: '_blank', rel: 'noopener' }, 'badminfo ↗')] : null,
        tournament.completedAt ? [' · ', h('span', { class: 'pill ok' }, '✓ Complete')] : null],
      h('a', { class: 'btn', href: `#/videos/${id}`, title: tournament.videoFolder ? `Its video folder: ${tournament.videoFolder}` : 'Choose its video folder, scan it and link the videos' }, icon('folder', 16), 'Videos'),
      scanBtn,
      h('button', {
        title: tournament.completedAt ? 'Show it as unfinished again on the Tournaments page' : 'Nothing more to film, render or upload here (some matches had no video): stop highlighting it on the Tournaments page',
        onclick: async () => {
          try {
            await api(`/api/tournaments/${id}/complete`, { method: 'PUT', body: { complete: !tournament.completedAt } });
            renderTournament(id, h('div', { class: 'notice ok' }, tournament.completedAt ? 'Reopened: its card shows what’s left to do again.' : 'Marked complete: its card is no longer highlighted.'));
          } catch (err) {
            fill(msg, errorNotice(err));
          }
        },
      }, icon(tournament.completedAt ? 'refresh' : 'check', 16), tournament.completedAt ? 'Reopen' : 'Mark complete'),
      renderAllBtn,
      renderUploadAllBtn,
      uploadRenderedBtn,
      uploadOriginalBtn,
      custom ? null : refreshBtn,
      h('details', { class: 'tournament-menu', onclick: (e) => { if (e.target.closest('button')) e.currentTarget.open = false; }, onkeydown: (e) => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary').focus(); } } },
        h('summary', { class: 'btn' }, 'More actions', h('span', { 'aria-hidden': 'true' }, '⌄')),
        h('div', { class: 'tournament-menu-items' }, reelBtn, unlinkAllBtn, h('button', {
          class: 'danger',
          onclick: async () => {
            if (!confirm(`Forget ${tournament.name}? Its tagging is lost; your video files are not touched.`)) return;
            await api(`/api/tournaments/${id}`, { method: 'DELETE' });
            location.hash = '#/';
          },
        }, icon('trash', 16), 'Remove tournament'))),
      youtubeStatus()),
    msg,
    scanBox,
    notice,
    custom?.el,
    doubtNotice(id, data.doubts),
    overview,
    tournament.league && videos.some((v) => !v.matchId) ? h('p', { class: 'muted small' }, 'Badminton England gives one start time for the whole team match, so videos aren’t matched to its rubbers by time: drag each onto its match.') : null,
    suggestions.length ? h('div', { class: 'notice info row spread' },
      h('span', {}, `${suggestions.length === 1 ? 'One video has a suggested match' : `${suggestions.length} videos have suggested matches`}, going by when they were recorded (one video per match, or per game when a match was filmed game by game). Check, then link.`), linkAll) : null,
    !videos.length ? h('div', { class: 'notice warn' }, 'No videos yet. ', tournament.videoFolder ? 'Put them in this tournament’s video folder, then press Scan video folder.' : [h('a', { href: `#/videos/${id}` }, 'Choose this tournament’s video folder'), '.']) : null,
    unmatched.length ? h('details', { class: 'unlinked-videos stack small' },
      h('summary', {}, icon('film', 15), `${unmatched.length} unlinked video${unmatched.length === 1 ? '' : 's'}`, h('span', { class: 'muted' }, ' · drag onto a match or game')),
      h('p', { class: 'hint' }, 'Drag a video onto its match or game, or use Choose video. You can also drop a scanned video from Explorer.'),
      h('div', { class: 'video-tray' }, unmatched.map(videoChip))) : null,
    anyMine ? null : h('p', { class: 'hint' }, 'Star your players on the ', h('a', { href: '#/players' }, 'Players'), ' page (★) to pick out their matches.'),
    toolbar,
    table);
  drawTable();
  const back = backFromEditor && tournamentReturn?.id === String(id) ? tournamentReturn : null;
  backFromEditor = false;
  if (back) returnTo(back, table);
}

/**
 * Puts the match or game opened in the editor back where it sat in the window (else the same fraction
 * of the page). Thumbnails above it can load afterwards and push it down, so it's put back after each,
 * until the user scrolls or a few seconds pass.
 */
function returnTo(back, table) {
  const place = () => {
    const el = back.anchor && table.querySelector(`[data-anchor="${back.anchor}"]`);
    if (el) window.scrollTo(0, scrollY + el.getBoundingClientRect().top - back.top);
    else window.scrollTo(0, back.ratio * document.documentElement.scrollHeight);
  };
  place();
  let done = false;
  const stop = () => { done = true; };
  for (const name of ['wheel', 'keydown', 'touchstart', 'pointerdown']) window.addEventListener(name, stop, { once: true, passive: true });
  setTimeout(stop, 4000);
  for (const img of table.querySelectorAll('img')) {
    if (!img.complete) img.addEventListener('load', () => { if (!done) place(); }, { once: true });
  }
}

// ---------- Refreshing the video list ----------

/** What a folder scan found, in a sentence. */
function scanText(r) {
  return `${r.fresh || 'No'} new video${r.fresh === 1 ? '' : 's'} found, ${r.found} in all.${r.added > r.fresh ? ` ${r.added - r.fresh} changed since the last scan.` : ''}${r.moved ? ` ${r.moved} found at a new place.` : ''}${r.linked ? ` ${r.linked} linked to ${r.linked === 1 ? 'a match' : 'matches'}.` : ''}${r.notConnected ? ` ${r.notConnected} tournament folder${r.notConnected === 1 ? ' isn’t' : 's aren’t'} on a connected drive.` : ''}${r.failed ? ` ${r.failed} couldn't be read.` : ''}${r.removed ? ` ${r.removed} gone from ${r.removed === 1 ? 'its folder was' : 'their folders were'} taken off the list.` : ''}${r.missing ? ` ${r.missing} missing ${r.missing === 1 ? 'one is' : 'ones are'} kept (linked to a match, or the folder can't be reached).` : ''}`;
}

let latestDone = null; // the last "Get latest tournaments" outcome, shown once by the Tournaments page drawn after it

/**
 * "Get latest tournaments" on the Tournaments page: runs the job (progress in
 * `box`), then draws the page again with the outcome in the same place.
 */
function latestControls(last) {
  const box = h('div');
  const done = latestDone;
  latestDone = null;
  if (done) {
    const line = (t) => h('li', {}, t.id ? h('a', { href: `#/t/${t.id}` }, t.name) : t.name,
      h('span', { class: 'muted' }, ` · ${day(t.start)}${t.who?.length ? ` · ${t.who.join(', ')}` : ''}`));
    fill(box, h('div', { class: `notice ${done.skipped.length || done.failedPlayers.length ? 'warn' : 'ok'} stack latest-outcome` },
      h('p', {}, latestSummary(done)),
      done.imported.length ? h('ul', { class: 'small' }, done.imported.map(line)) : null,
      done.updated.length ? h('details', { class: 'small' }, h('summary', {}, `Updated (${done.updated.length})`), h('ul', {}, done.updated.map(line))) : null,
      done.skipped.length ? h('details', { class: 'small' }, h('summary', {}, `Couldn’t be read (${done.skipped.length})`),
        h('ul', {}, done.skipped.map((t) => h('li', {}, t.name, h('span', { class: 'muted' }, ` · ${day(t.start)}: ${t.reason}`))))) : null));
  }
  const button = h('button', {
    type: 'button',
    title: 'Ask badminfo which tournaments the players on your Players list have entered, import the new ones and update results still missing',
    onclick: async () => {
      button.disabled = true;
      try {
        latestDone = await runJob(box, () => api('/api/tournaments/latest', { method: 'POST' }));
        router();
      } catch (err) {
        fill(box, errorNotice(err));
        button.disabled = false;
      }
    },
  }, icon('refresh', 16), 'Get latest tournaments');
  return { button, box, hint: h('p', { class: 'hint' }, latestHint(last)) };
}

let scanned = null; // the last refresh's outcome, shown once by the page that is drawn after it

/**
 * "Refresh from folders" for the Videos and Tools pages: scans the video
 * folders (progress in `box`), then draws the page again with the outcome
 * in `notice`.
 */
function refreshControls() {
  const box = h('div');
  const notice = scanned ? h('div', { class: 'notice ok' }, icon('check', 16), scanText(scanned)) : null;
  scanned = null;
  const button = h('button', {
    type: 'button',
    title: 'Look in the tournaments’ video folders and those in Settings for new, changed and deleted videos, and link the sure ones',
    onclick: async () => {
      button.disabled = true;
      try {
        scanned = await runJob(box, () => api('/api/videos/scan', { method: 'POST' }));
        router();
      } catch (err) {
        fill(box, errorNotice(err));
        button.disabled = false;
      }
    },
  }, icon('refresh', 16), 'Refresh from folders');
  return { button, box, notice };
}

// ---------- Settings ----------

async function renderSettings() {
  setTab('settings');
  document.title = 'Settings · Badminton Video';
  const data = await api('/api/settings');
  const s = data.settings;
  const lines = (v) => v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const folders = h('textarea', { id: 'folders', placeholder: 'C:\\Users\\you\\Pictures\\Phone\\Badminton' }, s.videoFolders.join('\n'));
  const output = h('input', { type: 'text', id: 'output', class: 'grow', value: s.outputFolder });
  const downloads = h('input', { type: 'text', id: 'downloads', class: 'grow', value: s.downloadFolder, placeholder: 'Ask each time', spellcheck: 'false' });
  const downloadAsk = h('input', { type: 'checkbox', id: 'download-ask', checked: s.downloadAsk });
  const browseDownloads = h('button', {
    type: 'button', class: 'small',
    onclick: async () => {
      try {
        const { path } = await api('/api/pick-folder', { method: 'POST', body: { start: downloads.value, purpose: 'download' } });
        if (path) downloads.value = path;
      } catch (err) {
        fill(msg, errorNotice(err));
      }
    },
  }, 'Browse…');
  const ffmpeg = h('input', { type: 'text', id: 'ffmpeg', class: 'grow', value: s.ffmpegFolder, placeholder: 'Found by itself' });
  const analysisFolder = h('input', { type: 'text', id: 'analysis-folder', class: 'grow', value: s.analysisFolder });
  const analysis = analysisPanel({ folder: analysisFolder, progressBar, errorNotice });
  const pre = h('input', { type: 'number', id: 'pre', min: 0, max: 10, step: 0.5, value: s.pre });
  const rallyGap = h('input', { type: 'number', id: 'rally-gap', min: 0, max: 30, step: 0.5, value: s.rallyGap });
  const post = h('input', { type: 'number', id: 'post', min: 0, max: 10, step: 0.5, value: s.post });
  const intervalPad = h('input', { type: 'number', id: 'interval-pad', min: 0, max: 30, step: 0.5, value: s.intervalPad });
  const gameEndPad = h('input', { type: 'number', id: 'game-end-pad', min: 0, max: 30, step: 0.5, value: s.gameEndPad });
  const msg = h('div');
  const styleSel = (kind) => h('select', { id: `names-${kind}`, 'aria-label': `${kind} names` },
    Object.entries(NAME_STYLES).map(([k, label]) => h('option', { value: k, selected: s.nameStyle[kind] === k }, label)));
  const singlesSel = styleSel('singles');
  const doublesSel = styleSel('doubles');
  const example = h('div', { class: 'name-example' });
  const showExample = () => {
    const style = { singles: singlesSel.value, doubles: doublesSel.value };
    const [single] = boardNames([['Thai Chan'], ['Amy Lee']], style);
    const doubles = boardNames([['Thai Chan', 'Man Chan'], ['Amy Lee', 'Ben Ng']], style);
    fill(example, h('span', {}, h('b', {}, 'Singles '), single), h('span', {}, h('b', {}, 'Doubles '), doubles.join(' v ')));
  };
  singlesSel.addEventListener('change', showExample);
  doublesSel.addEventListener('change', showExample);
  showExample();

  // ---- scoreboard look, with a preview drawn from the same layout as the video ----
  const b = s.board;
  const select = (id, options, value) => h('select', { id }, Object.entries(options).map(([k, label]) => h('option', { value: k, selected: k === value }, label)));
  const presetSel = select('board-preset', { ...Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, p.label])), custom: 'Your own colours' }, b.preset);
  const colours = Object.fromEntries([['box', 'Board'], ['text', 'Names'], ['accent', 'Highlight'], ['pointsText', 'Score']].map(([k, label]) =>
    [k, { label, input: h('input', { type: 'color', id: `board-${k}`, value: b[k] }) }]));
  const fontSel = select('board-font', Object.fromEntries(Object.keys(FONTS).map((f) => [f, f])), b.font);
  const layoutSel = select('board-layout', LAYOUTS, b.layout);
  const opacity = h('input', { type: 'range', id: 'board-opacity', min: 30, max: 100, step: 5, value: b.opacity });
  const scale = h('input', { type: 'range', id: 'board-scale', min: 60, max: 160, step: 5, value: b.scale });
  const cornerSel = select('board-corner', CORNERS, b.corner);
  const headingSel = select('board-heading', HEADINGS, b.heading);
  const longRally = h('input', { type: 'number', id: 'board-long', min: 0, max: 60, step: 1, value: b.longRally, style: { width: '5em' } });
  const ticks = Object.fromEntries([['showGames', 'Scores of finished games'], ['nationalFlags', 'Country flags (International broadcast)'], ['flags', 'GAME POINT / MATCH POINT'], ['banners', 'Interval and game banners']].map(([k, label]) =>
    [k, { label, input: h('input', { type: 'checkbox', id: `board-${k}`, checked: b[k] }) }]));
  const readBoard = () => ({
    preset: presetSel.value,
    ...Object.fromEntries(Object.entries(colours).map(([k, c]) => [k, c.input.value])),
    font: fontSel.value, layout: layoutSel.value, opacity: Number(opacity.value), scale: Number(scale.value), corner: cornerSel.value, heading: headingSel.value, longRally: Number(longRally.value) || 0,
    ...Object.fromEntries(Object.entries(ticks).map(([k, c]) => [k, c.input.checked])),
  });
  const preview = h('div', { class: 'preview-frame' });
  // The same board cut out at its real size: one screen pixel per pixel of a 1080p video.
  const actual = h('div', { class: 'board-actual' });
  const sample = h('select', { 'aria-label': 'Moment to preview' },
    h('option', { value: 'point' }, 'Game 2, match point'), h('option', { value: 'interval' }, 'Interval'), h('option', { value: 'start' }, 'Start of the match'));
  const showBoard = () => {
    const style = readBoard();
    const names = boardNames([['Thai Chan'], ['Amy Lee']], { singles: singlesSel.value, doubles: doublesSel.value });
    const moment = {
      point: { state: { games: [[21, 18]], points: [20, 17], won: [1, 0], server: 'a' }, banner: '' },
      interval: { state: { games: [[21, 18]], points: [11, 8], won: [1, 0], server: 'a' }, banner: 'INTERVAL' },
      start: { state: { games: [], points: [0, 0], won: [0, 0], server: 'b' }, banner: '' },
    }[sample.value];
    const flags = boardFlags(moment.state, { points: 21, setting: true, bestOf: 3 });
    const heading = boardHeading(style, { tournament: { name: 'Example Open' }, match: { draw: 'MS U15', round: 'Final' } });
    const look = { names, ...moment, style: { ...style, countries: ['DEN', 'ENG'] }, flags, heading, background: data.previewThumb };
    fill(preview, boardPreview({ ...look, logo: readLogo() }));
    fill(actual, boardPreview({ ...look, width: 1920, height: 1080, crop: true }));
  };
  presetSel.addEventListener('change', () => {
    const p = PRESETS[presetSel.value];
    if (p) {
      for (const [k, c] of Object.entries(colours)) c.input.value = p[k];
      fontSel.value = p.font;
      layoutSel.value = p.layout;
      opacity.value = p.opacity;
    }
    showBoard();
  });
  // Changing a colour, the font or the opacity makes the look your own.
  for (const el of [...Object.values(colours).map((c) => c.input), fontSel, layoutSel, opacity]) {
    el.addEventListener('input', () => {
      presetSel.value = 'custom';
      showBoard();
    });
  }
  // ---- logo and cards ----
  let logoFile = s.logo.file;
  let logoVersion = Date.now(); // a new upload must not show the old picture from the cache
  const logoCorner = select('logo-corner', CORNERS, s.logo.corner);
  const logoSize = h('input', { type: 'range', id: 'logo-size', min: 4, max: 40, step: 1, value: s.logo.size });
  const logoOpacity = h('input', { type: 'range', id: 'logo-opacity', min: 20, max: 100, step: 5, value: s.logo.opacity });
  const readLogo = () => ({ url: logoFile ? `/media/logo?v=${logoVersion}` : null, corner: logoCorner.value, size: Number(logoSize.value), opacity: Number(logoOpacity.value) });
  const logoMsg = h('div');
  const logoInput = h('input', { type: 'file', accept: 'image/png,image/jpeg', id: 'logo-file', class: 'visually-hidden' });
  const logoState = h('span', { class: 'small muted' });
  const drawLogoState = () => {
    fill(logoState, logoFile ? logoFile.split(/[\\/]/).pop() : 'No logo');
    removeLogo.hidden = !logoFile;
  };
  const removeLogo = h('button', {
    type: 'button', class: 'small',
    onclick: async () => {
      const r = await api('/api/settings/logo', { method: 'DELETE' });
      logoFile = r.settings.logo.file;
      drawLogoState();
      showBoard();
    },
  }, 'Remove');
  logoInput.addEventListener('change', async () => {
    const file = logoInput.files[0];
    if (!file) return;
    try {
      const res = await fetch('/api/settings/logo', { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
      const r = await res.json();
      if (!res.ok) throw new Error(r.message || `HTTP ${res.status}`);
      logoFile = r.settings.logo.file;
      logoVersion = Date.now();
      fill(logoMsg);
      drawLogoState();
      showBoard();
    } catch (err) {
      fill(logoMsg, errorNotice(err));
    }
    logoInput.value = '';
  });
  drawLogoState();
  const describe = Object.fromEntries([['playerLinks', 'Players’ badminfo pages'], ['winChance', 'badminfo’s win chance before the match'], ['upsetInTitle', '“(upset)” in the title when the underdog won']]
    .map(([k, label]) => [k, { label, input: h('input', { type: 'checkbox', id: `desc-${k}`, checked: s.description[k] }) }]));
  // ---- output size, bitrate, replays; music ----
  const outSize = select('out-size', { source: 'As filmed', 1080: '1080p (shorter side)', 720: '720p (shorter side)' }, String(s.output.size));
  const outRate = h('input', { type: 'number', id: 'out-rate', min: 0, max: 100, step: 1, value: s.output.maxRate });
  const outReplays = h('input', { type: 'checkbox', id: 'out-replays', checked: s.output.replays });
  const outVoices = h('input', { type: 'checkbox', id: 'out-voices', checked: s.output.removeVoices });
  // How bright HDR phone videos come out: one frame of the newest HDR video at each choice, to pick by eye.
  let hdrLook = s.output.hdrLook;
  const HDR_CHOICES = [['bright', 'Bright', 'as renders were before 1.49.0'], ['normal', 'Normal', 'recommended'], ['darker', 'Darker', '']];
  const hdrLooks = h('div', { class: 'hdr-looks', role: 'radiogroup', 'aria-label': 'HDR video brightness' }, HDR_CHOICES.map(([key, label, note]) => h('label', { class: 'hdr-look' },
    h('img', { src: `/media/hdr-preview/${key}`, alt: `${label}: a frame of your newest HDR video`, loading: 'lazy', onerror: (e) => { e.target.closest('.hdr-looks')?.classList.add('no-preview'); e.target.remove(); } }),
    h('span', { class: 'row' }, h('input', { type: 'radio', name: 'hdr-look', value: key, checked: key === hdrLook, onchange: () => { hdrLook = key; } }),
      h('strong', {}, label), note ? h('span', { class: 'small muted' }, note) : null))));
  let musicFile = s.music.file;
  const musicInput = h('input', { type: 'file', accept: 'audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,.mp3,.m4a,.wav', id: 'music-file', class: 'visually-hidden' });
  const musicState = h('span', { class: 'small muted' });
  const musicMsg = h('div');
  const removeMusic = h('button', {
    type: 'button', class: 'small',
    onclick: async () => {
      const r = await api('/api/settings/music', { method: 'DELETE' });
      musicFile = r.settings.music.file;
      drawMusicState();
    },
  }, 'Remove');
  const drawMusicState = () => {
    fill(musicState, musicFile ? musicFile.split(/[\\/]/).pop() : 'No music');
    removeMusic.hidden = !musicFile;
  };
  musicInput.addEventListener('change', async () => {
    const file = musicInput.files[0];
    if (!file) return;
    fill(musicMsg, h('p', { class: 'hint' }, 'Copying the music…'));
    try {
      const res = await fetch('/api/settings/music', { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
      const r = await res.json();
      if (!res.ok) throw new Error(r.message || `HTTP ${res.status}`);
      musicFile = r.settings.music.file;
      fill(musicMsg);
      drawMusicState();
    } catch (err) {
      fill(musicMsg, errorNotice(err));
    }
    musicInput.value = '';
  });
  drawMusicState();
  const musicUse = select('music-use', { off: 'Never', highlights: 'Highlights and reels', all: 'Every video' }, s.music.use);
  const musicVolume = h('input', { type: 'range', id: 'music-volume', min: 0, max: 100, step: 5, value: s.music.volume });
  const courtVolume = h('input', { type: 'range', id: 'court-volume', min: 0, max: 100, step: 5, value: s.music.court });

  const cardTitle = h('input', { type: 'checkbox', id: 'card-title', checked: s.cards.title });
  const cardEnd = h('input', { type: 'checkbox', id: 'card-end', checked: s.cards.end });
  const cardSeconds = h('input', { type: 'number', id: 'card-seconds', min: 2, max: 8, step: 1, value: s.cards.seconds });
  const cardStats = h('input', { type: 'checkbox', id: 'card-stats', checked: s.cards.stats });

  for (const el of [scale, cornerSel, headingSel, sample, singlesSel, doublesSel, logoCorner, logoSize, logoOpacity, ...Object.values(ticks).map((c) => c.input)]) el.addEventListener('input', showBoard);
  showBoard();
  const tools = (d) => (d.ffmpeg
    ? h('div', { class: 'notice ok' }, `FFmpeg found. Encoder: ${d.encoder === 'h264_nvenc' ? 'NVIDIA (fast)' : 'CPU (x264)'}.`)
    : h('div', { class: 'notice bad' }, 'FFmpeg wasn’t found. Install it with ', h('kbd', {}, 'winget install Gyan.FFmpeg'), ' or give its bin folder below.'));
  const toolsBox = h('div', {}, tools(data));
  const section = (title, text, ...fields) => [
    h('div', { class: 'label' }, h('h3', {}, title), h('p', {}, text)),
    h('div', { class: 'fields' }, fields),
  ];
  const saveBtn = h('button', { class: 'primary', type: 'submit' }, icon('check', 16), 'Save settings');
  fill(main,
    pageHead('Settings', 'Where your videos are, whose matches to pick out, and how to cut.'),
    toolsBox,
    h('form', {
      class: 'card',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const saved = await api('/api/settings', {
            method: 'PUT',
            body: { videoFolders: lines(folders.value), outputFolder: output.value, downloadFolder: downloads.value, downloadAsk: downloadAsk.checked, ffmpegFolder: ffmpeg.value, analysisFolder: analysisFolder.value, pre: Number(pre.value), post: Number(post.value), intervalPad: Number(intervalPad.value), gameEndPad: Number(gameEndPad.value), rallyGap: Number(rallyGap.value),
              nameStyle: { singles: singlesSel.value, doubles: doublesSel.value }, board: readBoard(),
              logo: readLogo(), cards: { title: cardTitle.checked, end: cardEnd.checked, seconds: Number(cardSeconds.value), stats: cardStats.checked },
              description: Object.fromEntries(Object.entries(describe).map(([k, c]) => [k, c.input.checked])),
              output: { size: outSize.value, maxRate: Number(outRate.value) || 0, replays: outReplays.checked, removeVoices: outVoices.checked, hdrLook },
              music: { use: musicUse.value, volume: Number(musicVolume.value), court: Number(courtVolume.value) } },
          });
          fill(toolsBox, tools(saved));
          analysis.refresh();
          fill(msg, h('div', { class: 'notice ok' }, icon('check', 16), 'Saved.'));
        } catch (err) {
          fill(msg, errorNotice(err));
        }
      },
    },
    h('div', { class: 'settings-grid' },
      section('Video folders', 'Folders for videos of no particular tournament. Subfolders are included.',
        folders, h('p', { class: 'hint' }, 'One folder per line. Each tournament’s own folder is chosen on the ', h('a', { href: '#/videos' }, 'Videos tab'), '.')),
      section('Finished videos', 'Rendered videos go here, by year and tournament, each with a .txt of its YouTube title and description.',
        h('div', { class: 'row' }, output),
        h('div', { class: 'stack small' }, h('div', { class: 'muted' }, 'The YouTube description also gives (from badminfo, for badminfo imports):'),
          Object.entries(describe).map(([k, c]) => h('label', { class: 'row', for: `desc-${k}` }, c.input, c.label)))),
      section('Downloads', 'Where the desktop app saves a copy you download: a rendered video, its WhatsApp copy or a chart picture.',
        h('div', { class: 'row' }, h('label', { for: 'downloads' }, 'Folder'), downloads, browseDownloads),
        h('label', { class: 'row', for: 'download-ask' }, downloadAsk, 'Still ask where to save each file, starting in this folder'),
        h('p', { class: 'hint' }, 'Empty asks each time. With a folder, a file is saved there at once and never overwrites another; if the folder’s drive isn’t connected, you’re asked. In a web browser, the browser’s own download setting applies instead.')),
      section('Scoreboard names', 'How players’ names appear on the scoreboard. Two players who would look the same get an initial added.',
        h('div', { class: 'row' }, h('label', { for: 'names-singles' }, 'Singles'), singlesSel, h('label', { for: 'names-doubles' }, 'Doubles'), doublesSel),
        example),
      section('Scoreboard look', 'Colours, font, size and corner of the score in the video. Each match can also choose its own preset and corner (Export tab).',
        h('div', { class: 'board-settings' },
          h('div', { class: 'stack' },
            h('div', { class: 'row' }, h('label', { for: 'board-preset' }, 'Look'), presetSel, h('label', { for: 'board-font' }, 'Font'), fontSel),
            h('div', { class: 'row' }, h('label', { for: 'board-layout' }, 'Layout'), layoutSel),
            h('div', { class: 'row colour-row' }, Object.entries(colours).map(([k, c]) => h('label', { for: `board-${k}`, class: 'colour' }, c.input, c.label))),
            h('div', { class: 'row' }, h('label', { for: 'board-opacity' }, 'Opacity'), opacity, h('label', { for: 'board-scale' }, 'Size'), scale),
            h('div', { class: 'row' }, h('label', { for: 'board-corner' }, 'Corner'), cornerSel),
            h('div', { class: 'row' }, h('label', { for: 'board-heading' }, 'Heading'), headingSel),
            h('div', { class: 'stack small' }, Object.entries(ticks).map(([k, c]) => h('label', { class: 'row', for: `board-${k}` }, c.input, c.label)),
              h('div', { class: 'row' }, h('label', { for: 'board-long' }, 'Banner after rallies of'), longRally, h('span', {}, 'shots or more (0: none; from the hit sounds)')))),
          h('div', { class: 'stack' }, preview, h('div', { class: 'row small' }, 'Preview:', sample),
            h('p', { class: 'hint' }, 'Each player’s flag is chosen on the Players page (a match can choose its own in the editor’s Export tab). The example uses Denmark and England.'))),
        h('div', { class: 'stack' },
          h('div', { class: 'subhead' }, 'Actual size'),
          h('p', { class: 'hint' }, 'The scoreboard as big as it is in a 1080p video watched full screen on a 1080p screen: one pixel of the video per pixel here.'),
          actual)),
      section('Logo', 'A club or channel logo in a corner of every rendered video. A PNG with a see-through background looks best.',
        h('div', { class: 'row' }, h('label', { class: 'btn small', for: 'logo-file' }, 'Choose picture…'), logoInput, logoState, removeLogo),
        h('div', { class: 'row' }, h('label', { for: 'logo-corner' }, 'Corner'), logoCorner, h('label', { for: 'logo-size' }, 'Size'), logoSize, h('label', { for: 'logo-opacity' }, 'Opacity'), logoOpacity),
        h('p', { class: 'hint' }, 'Shown in the scoreboard preview above. Pick a corner the scoreboard isn’t in.'),
        logoMsg),
      section('Title and end cards', 'A few seconds before the first rally with the players and the event, and after the last with the result. Each render can switch them on or off.',
        h('div', { class: 'row' }, h('label', { class: 'row', for: 'card-title' }, cardTitle, 'Title card'), h('label', { class: 'row', for: 'card-end' }, cardEnd, 'End card'),
          h('label', { for: 'card-seconds' }, 'for'), cardSeconds, h('span', {}, 'seconds each')),
        h('label', { class: 'row', for: 'card-stats' }, cardStats, 'End card also gives the longest rally and the best run of points')),
      section('Video size', 'Smaller files are quicker to upload and share; the scoreboard, logo and cards are drawn at full size first.',
        h('div', { class: 'row' }, h('label', { for: 'out-size' }, 'Size'), outSize, h('label', { for: 'out-rate' }, 'at most'), outRate, h('span', {}, 'Mbit/s (0: no limit)')),
        h('label', { class: 'row', for: 'out-replays' }, outReplays, 'Slow-motion replay of the last 3 seconds of each ★ rally, straight after it (each render can switch it)'),
        h('label', { class: 'row', for: 'out-voices' }, outVoices, 'Remove voices from the sound: players’ shouts, coaching, talk by the court; the shuttle hits stay (each render can switch it; reels and clips too)'),
        data.voices ? null : h('p', { class: 'hint' }, 'Removing voices needs the Tracking tools: set them up further down this page.')),
      section('HDR phone videos', 'Phones film in HDR; renders, clips and reels turn it into ordinary video at this brightness. It’s built into the file, so videos made before need rendering again.',
        hdrLooks,
        h('p', { class: 'hint hdr-none' }, 'No HDR video in the library yet: the preview appears once one is found.')),
      section('Music', 'A track under highlights (and reels, or every video), with the court’s own sound turned down.',
        h('div', { class: 'row' }, h('label', { class: 'btn small', for: 'music-file' }, 'Choose music…'), musicInput, musicState, removeMusic),
        h('div', { class: 'row' }, h('label', { for: 'music-use' }, 'Use it for'), musicUse),
        h('div', { class: 'row' }, h('label', { for: 'music-volume' }, 'Music'), musicVolume, h('label', { for: 'court-volume' }, 'Court sound'), courtVolume),
        h('p', { class: 'hint' }, 'Only use music you’re allowed to: YouTube may block or mute videos with copyrighted tracks.'),
        musicMsg),
      section('Cutting', 'How much of the play around each rally to keep when the gaps are cut.',
        h('div', { class: 'row' }, h('label', { for: 'pre' }, 'Keep'), pre, h('label', { for: 'post' }, 'seconds before each rally, and'), post, h('span', {}, 'after.')),
        h('div', { class: 'row' }, h('label', { for: 'interval-pad' }, 'At the interval, keep'), intervalPad, h('span', {}, 'seconds after the rally that reaches it, and before the next rally.')),
        h('div', { class: 'row' }, h('label', { for: 'game-end-pad' }, 'After the last rally of a game, keep'), gameEndPad, h('span', {}, 'seconds.')),
        h('p', { class: 'hint' }, 'The interval is the break in the middle of a game (when the leader reaches 11 in a game to 21). A match end marked with F still ends the video there. Highlights and clips keep the usual seconds.')),
      section('Tagging', 'Pressing A or B without S first ends a rally whose start wasn’t marked.',
        h('div', { class: 'row' }, h('label', { for: 'rally-gap' }, 'Such a rally starts'), rallyGap, h('span', {}, 'seconds after the previous rally ended.')),
        h('p', { class: 'hint' }, 'The first rally starts at the match start (M), or 10 seconds before A / B. Press S at a serve to mark a start exactly; Q moves the start of the rally at the playhead to now.')),
      section('Enrolment planner', 'Sends your matches’ YouTube links to your planner’s Strategy tab automatically, after each upload and whenever a link changes, and fills in rallies for untagged videos from games recorded on the planner.',
        plannerPanel({ errorNotice }).element),
      section('Tracking tools', 'Shuttle tracking, Find players and removing voices. They’re a big download, so they’re set up separately, once.',
        analysis.element,
        h('div', { class: 'row' }, h('label', { for: 'analysis-folder' }, 'Folder'), analysisFolder),
        h('p', { class: 'hint' }, 'Empty uses the folder shown. Give another to use a roomier drive, or one where the tools are already set up.')),
      h('div', { class: 'label last' }, h('h3', {}, 'FFmpeg'), h('p', {}, 'Optional: its bin folder, if it isn’t found by itself.')),
      h('div', { class: 'fields last' }, h('div', { class: 'row' }, ffmpeg))),
    h('div', { class: 'row', style: { marginTop: '8px' } }, saveBtn),
    msg));
}

// ---------- Downloads ----------

// The desktop app saved a download without asking (Settings → Downloads): say where.
addEventListener('bv-downloaded', ({ detail: { path, ok } }) => {
  const state = h('span', {}, ok ? `Saved to ${path}` : `The download didn’t finish: ${path}`);
  const note = h('div', { class: `notice row small download-note ${ok ? 'ok' : 'bad'}`, role: 'status' }, state,
    ok ? h('button', { class: 'small', onclick: () => api('/api/reveal', { method: 'POST', body: { path } }).catch((e) => { state.textContent = e.message; }) }, 'Show in folder') : null,
    h('button', { class: 'small', onclick: () => note.remove() }, 'Close'));
  document.querySelector('.download-note')?.remove();
  document.body.append(note);
});

// ---------- Router ----------

let lastSection = null;
if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; // each page opens at its top (below)
async function router() {
  pageShown();
  leaving?.();
  leaving = null;
  main.classList.remove('wide');
  window.scrollTo(0, 0);
  const [path, query] = (location.hash || '#/').split('?');
  const [, section, id] = path.split('/');
  backFromEditor = lastSection === 'm' && section === 't';
  lastSection = section;
  try {
    if (section === 't' && id) await renderTournament(id, null, new URLSearchParams(query ?? '').get('who'));
    else if (section === 'm' && id) {
      setTab('home');
      main.classList.add('wide');
      leaving = await renderEditor(main, Number(id), { runJob, errorNotice, progressBar });
    } else if (section === 'players') {
      setTab('players');
      await renderPlayers(main);
    } else if (section === 'p' && id) {
      setTab('players');
      await renderPlayer(main, id);
    } else if (section === 'jobs') {
      setTab('jobs');
      leaving = await renderJobs(main);
    } else if (section === 'releases') {
      setTab('releases');
      renderReleases(main, PAGE_VERSION);
    } else if (section === 'videos') {
      setTab('videos');
      if (id) await renderTournamentVideos(main, Number(id), { pageHead, runJob, errorNotice });
      else await renderVideos(main, { pageHead, refresh: refreshControls(), errorNotice });
    }
    else if (section === 'tools') {
      setTab('tools');
      leaving = await renderTools(main, { runJob, refresh: refreshControls(), query: new URLSearchParams(query ?? '') });
    }
    else if (section === 'settings') await renderSettings();
    else await renderHome();
  } catch (err) {
    fill(main, h('h1', {}, 'Something went wrong'), errorNotice(err), h('p', {}, h('a', { href: '#/' }, 'Back to tournaments')));
  }
}

window.addEventListener('hashchange', router);
router();
