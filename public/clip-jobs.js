// Rally clips from the editor: the small menu (on a right-click of a rally
// mark, or under the "Clip all ★" button) and the panel at the bottom right
// that shows each clip job, so it is seen from any tab.

import { fill, h } from './dom.js';

/**
 * A menu at (x, y): a title and { label, run } items. Esc, a click elsewhere,
 * scrolling or any other key closes it. Returns close().
 */
export function popupMenu(x, y, title, items) {
  const buttons = items.map((item) => h('button', { role: 'menuitem', onclick: () => { close(); item.run(); } }, item.label));
  const menu = h('div', { class: 'popup-menu', role: 'menu', oncontextmenu: (e) => e.preventDefault() },
    h('div', { class: 'small muted' }, title), buttons);
  const outside = (e) => { if (!menu.contains(e.target)) close(); };
  const onKey = (e) => {
    const at = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      buttons[(at + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus();
      e.preventDefault();
      e.stopPropagation();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.stopPropagation(); // the button's own, not play / pause
    } else if (e.key === 'Escape') {
      close();
      e.preventDefault();
      e.stopPropagation();
    } else if (e.key !== 'Tab' && e.key !== 'Shift') {
      close();
    }
  };
  function close() {
    menu.remove();
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', close, true);
    window.removeEventListener('blur', close);
    window.removeEventListener('hashchange', close);
  }
  document.body.append(menu);
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, y + menu.offsetHeight > window.innerHeight - 8 ? y - menu.offsetHeight : y)}px`;
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', close, true);
  window.addEventListener('blur', close);
  window.addEventListener('hashchange', close);
  buttons[0]?.focus({ preventScroll: true });
  return close;
}

/**
 * The clip jobs panel. add() starts one and follows it: a progress bar with
 * Stop, then what done(result) returns, or the error, with a button to close.
 * The same `key` isn't started twice at once.
 */
export function clipJobs({ api, runJob, errorNotice, say }) {
  const el = h('div', { class: 'clip-jobs', 'aria-live': 'polite' });
  const running = new Set();

  async function add({ key, title, start, done, busy = 'That clip is already being made', stopped = 'Stopped. Clips already finished are kept.' }) {
    if (running.has(key)) return say(busy);
    running.add(key);
    let job = null;
    const body = h('div');
    const stop = h('button', { class: 'small', hidden: true, onclick: () => { stop.disabled = true; api(`/api/jobs/${job.id}/stop`, { method: 'POST' }).catch((err) => say(err.message)); } }, 'Stop');
    const shut = h('button', { class: 'small ghost', hidden: true, title: 'Close', 'aria-label': 'Close', onclick: () => item.remove() }, '✕');
    const item = h('div', { class: 'card stack clip-job' }, h('div', { class: 'row spread' }, h('strong', { class: 'small' }, title), stop, shut), body);
    el.append(item);
    try {
      const result = await runJob(body, async () => {
        job = await start();
        stop.hidden = false;
        return job;
      });
      fill(body, done(result));
    } catch (err) {
      fill(body, err.code === 'stopped' ? h('div', { class: 'small muted' }, stopped) : errorNotice(err));
    }
    running.delete(key);
    stop.hidden = true;
    shut.hidden = false;
  }

  return { el, add };
}
