// Signing in to YouTube from anywhere in the app: Google's sign-in page opens in the
// normal browser, and the app checks every 2 s until the sign-in has landed (or
// 5 minutes pass). The editor's YouTube box uses it, and so do the tournament page's
// Upload buttons when the server answers that nobody is signed in.

import { h, fill } from './dom.js';
import { api } from './api.js';
import { icon } from './icons.js';

const WAIT_MS = 5 * 60_000;
const POLL_MS = 2000;

/** Opens a YouTube or Google page in the normal browser, outside the app's window. */
export const openOutside = (url) => api('/api/youtube/open', { method: 'POST', body: { url } }).catch(() => window.open(url, '_blank', 'noopener'));

/**
 * Opens Google's sign-in page and waits for the sign-in to land. Resolves with the
 * channel ({ title } or null); rejects with code 'timeout' after 5 minutes, or
 * 'gone' when `alive()` turns false (the page that asked was left).
 */
export async function youtubeSignIn({ alive = () => true } = {}) {
  const { url } = await api('/api/youtube/signin', { method: 'POST' });
  await openOutside(url);
  const until = Date.now() + WAIT_MS;
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    if (!alive()) throw Object.assign(new Error('Left the page'), { code: 'gone' });
    const yt = await api('/api/youtube').catch(() => null);
    if (yt?.signedIn) return yt.channel ?? null;
    if (Date.now() > until) throw Object.assign(new Error('Not signed in yet: the sign-in wasn’t finished within 5 minutes'), { code: 'timeout' });
  }
}

/**
 * A notice for an upload refused because nobody is signed in to YouTube. It opens
 * Google's sign-in at once (the user just asked to upload), says what to do, and
 * once signed in runs `retry()` (the upload asked for). A button opens the page
 * again in case its window was closed. `errorNotice` shows anything that goes wrong.
 */
export function signinNotice({ retry, errorNotice, what = 'upload' }) {
  const el = h('div', { class: 'notice warn' });
  let waiting = null; // the sign-in under way, so a second click doesn't start another
  const draw = (...lines) => fill(el, ...lines);
  const start = async () => {
    const mine = {};
    waiting = mine;
    draw(h('strong', {}, 'Sign in to YouTube first. '),
      `Finish signing in in the browser window that opened; the ${what} then ${what.endsWith('s') ? 'start' : 'starts'} by itself. `,
      h('span', { class: 'hint' }, 'Google ends the sign-in after 7 days while the app’s Google project is in Testing, so this comes back now and then. '),
      h('button', { class: 'small', title: 'Opens Google’s sign-in page in the browser again', onclick: start }, icon('youtube', 14), 'Open the sign-in page again'));
    try {
      const channel = await youtubeSignIn({ alive: () => el.isConnected && waiting === mine });
      if (waiting !== mine) return;
      draw(`Signed in to YouTube${channel?.title ? ` as ${channel.title}` : ''}. Starting the ${what}…`);
      el.className = 'notice ok';
      await retry();
    } catch (err) {
      if (err.code === 'gone' || waiting !== mine) return;
      if (err.code === 'timeout') {
        draw(err.message + '. ', h('button', { class: 'small', onclick: start }, icon('youtube', 14), 'Sign in to YouTube'));
      } else {
        fill(el.parentNode ?? el, errorNotice(err));
      }
    }
  };
  start();
  return el;
}
