// "Choose video": the unlinked videos of the day in a list, with a player beside it, to see
// which match or game a video shows before linking it. Opened from a match or a game on the
// tournament's page, also when the app suggested a video for it.

import { h, fill, when, ukDate } from './dom.js';
import { icon } from './icons.js';
import { clock } from './shared/time.js';
import { sameDayFirst } from './shared/video-files.js';

/**
 * Opens the box.
 * `targets`: what a video can be linked to, [{ label, detail, suggested: video id | null, link(videoId) }];
 *   more than one (the whole match, or a game of it) shows a choice, starting at `start`.
 * `about`: lines describing the match. `date`: its day ("2026-12-30").
 * `noteOf(video, target)`: a few words on a video ("Suggested for ..."), or null.
 */
export function openVideoPicker({ about, date, videos, targets, start = 0, noteOf = () => null }) {
  let target = targets[start] ?? targets[0];
  const { day, others } = sameDayFirst(videos, date, (v) => ukDate(v.recordedAt));
  const inDay = (videoId) => day.some((v) => v.id === videoId);
  let everyDay = !day.length;
  let chosen = null;

  const player = h('video', { controls: true, playsinline: true, preload: 'metadata', 'aria-label': 'The chosen video' });
  player.muted = true; // the sound is a click away in the player
  const trouble = h('p', { class: 'small muted', role: 'status' });
  player.addEventListener('error', () => { if (chosen) trouble.textContent = 'This video can’t be played: check that its drive is connected.'; });
  const jump = (seconds) => h('button', {
    class: 'small', type: 'button', title: `${Math.abs(seconds)} seconds ${seconds < 0 ? 'back' : 'forward'}`,
    onclick: () => { player.currentTime = Math.max(0, Math.min(player.duration || 0, player.currentTime + seconds)); },
  }, `${seconds < 0 ? '−' : '+'}${Math.abs(seconds)} s`);

  const list = h('div', { class: 'picker-list', role: 'radiogroup', 'aria-label': 'Videos' });
  const labelOf = (t) => (t.detail ? `${t.label} (${t.detail})` : t.label);
  const head = h('div', { class: 'picker-target' }, targets.length > 1
    ? h('label', { class: 'row small' }, 'Link to', h('select', { onchange: (e) => pick(targets[Number(e.target.value)]) },
      targets.map((t, i) => h('option', { value: i, selected: t === target }, labelOf(t)))))
    : h('strong', {}, labelOf(target)));
  const linkBtn = h('button', { class: 'primary', type: 'button', onclick: () => { const { link } = target; const { id } = chosen; close(); link(id); } });

  const play = (v) => {
    if (chosen?.id === v?.id) return;
    chosen = v;
    trouble.textContent = '';
    if (!v) return;
    player.src = `/media/video/${v.id}`;
    player.play().catch(() => { /* it stays paused: the controls play it */ });
  };
  const draw = () => {
    fill(list, (everyDay ? [...day, ...others] : day).map((v) => {
      const note = v.id === target.suggested ? 'Suggested' : noteOf(v, target);
      return h('label', { class: 'picker-video' },
        h('input', { type: 'radio', name: 'picker-video', value: v.id, checked: v.id === chosen?.id, onchange: () => { play(v); drawLink(); } }),
        h('span', { class: 'picker-when' }, h('strong', {}, when(v.recordedAt, { date: !inDay(v.id) })), h('span', { class: 'muted' }, clock(v.duration ?? 0))),
        h('span', { class: 'picker-name small muted', title: v.path ?? v.name }, v.name),
        note ? h('span', { class: `pill${v.id === target.suggested ? ' warn' : ''}` }, note) : null);
    }));
    drawLink();
  };
  const drawLink = () => {
    linkBtn.disabled = !chosen;
    fill(linkBtn, icon('link', 15), `Link to ${target.label.toLowerCase()}`);
  };
  // Another match or game: its own suggestion is played, else the video being looked at stays.
  const pick = (t) => {
    target = t;
    const v = videos.find((x) => x.id === t.suggested);
    if (v) {
      if (!inDay(v.id)) everyDay = true;
      play(v);
    }
    draw();
  };

  const close = () => dialog.close();
  const dialog = h('dialog', { class: 'keys-dialog video-picker', 'aria-label': 'Choose a video' },
    h('div', { class: 'row spread' }, h('h3', { class: 'card-title' }, icon('film'), 'Choose a video'), h('button', { class: 'small', type: 'button', onclick: close }, 'Cancel')),
    h('div', { class: 'picker-about' }, about, head),
    h('div', { class: 'picker-body' },
      h('div', { class: 'stack' },
        list,
        day.length && others.length ? h('label', { class: 'row small' },
          h('input', { type: 'checkbox', checked: everyDay, onchange: (e) => { everyDay = e.target.checked; draw(); } }), `Show videos of other days too (${others.length})`) : null,
        h('p', { class: 'hint' }, 'Click a video to watch it. Only videos not linked yet are listed.')),
      h('div', { class: 'stack picker-player' }, player, trouble,
        h('div', { class: 'row spread' }, h('div', { class: 'row tight' }, [-30, -10, 10, 30].map(jump)), linkBtn))));
  window.addEventListener('hashchange', close);
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', close);
    chosen = null;
    player.removeAttribute('src'); // lets go of the file
    player.load();
    dialog.remove();
  });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  document.body.append(dialog);
  dialog.showModal();
  pick(target);
  if (!chosen) {
    play(day[0] ?? others[0] ?? null);
    draw();
  }
  list.querySelector('input:checked')?.focus();
}
