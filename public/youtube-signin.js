// Signing in to YouTube from anywhere in the app: Google's sign-in page opens in the
// normal browser, and the app checks every 2 s until the sign-in has landed (or
// 5 minutes pass). The editor's YouTube box uses it, and so do the tournament page's
// status in its button bar and its Upload buttons when nobody is signed in.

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

let refreshStatus = null; // the status on the page now, told when a notice below finds the sign-in gone or renewed

/**
 * Whether the app is signed in to YouTube, for the tournament page's button bar: the
 * channel, or a button that signs in. Empty until the server answers, and without an
 * OAuth client file (nothing to sign in with).
 */
export function youtubeStatus() {
  const el = h('span', { class: 'youtube-status', role: 'status' });
  let waiting = null; // the sign-in under way from here
  const signInButton = (label) => h('button', { class: 'small', title: 'Opens Google’s sign-in page in the browser', onclick: start }, label);
  const refresh = async () => {
    const yt = await api('/api/youtube?check=1').catch(() => null);
    if (!yt || waiting) return;
    if (!yt.ready) return fill(el);
    if (!yt.signedIn) return fill(el, h('span', { class: 'pill warn' }, icon('youtube', 14), 'YouTube: not signed in'), signInButton('Sign in'));
    const since = yt.signedInAt ? `Signed in on ${new Date(yt.signedInAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}. ` : '';
    fill(el, h('span', { class: 'pill ok', title: `${since}Google ends the sign-in after 7 days while the app’s Google project is in Testing.` },
      icon('youtube', 14), `YouTube: signed in${yt.channel?.title ? ` as ${yt.channel.title}` : ''}`));
  };
  async function start() {
    const mine = {};
    waiting = mine;
    fill(el, h('span', { class: 'pill warn' }, icon('youtube', 14), 'Finish signing in in the browser'), signInButton('Open again'));
    try {
      await youtubeSignIn({ alive: () => el.isConnected && waiting === mine });
    } catch (err) {
      if (err.code === 'gone' || waiting !== mine) return;
      waiting = null;
      return fill(el, h('span', { class: 'pill bad', title: err.message }, icon('youtube', 14), 'YouTube sign-in failed'), signInButton('Try again'));
    }
    if (waiting !== mine) return;
    waiting = null;
    refresh();
  }
  refreshStatus = refresh;
  refresh();
  return el;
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
    refreshStatus?.();
    draw(h('strong', {}, 'Sign in to YouTube first. '),
      `Finish signing in in the browser window that opened; the ${what} then ${what.endsWith('s') ? 'start' : 'starts'} by itself. `,
      h('span', { class: 'hint' }, 'Google ends the sign-in after 7 days while the app’s Google project is in Testing, so this comes back now and then. '),
      h('button', { class: 'small', title: 'Opens Google’s sign-in page in the browser again', onclick: start }, icon('youtube', 14), 'Open the sign-in page again'));
    try {
      const channel = await youtubeSignIn({ alive: () => el.isConnected && waiting === mine });
      if (waiting !== mine) return;
      draw(`Signed in to YouTube${channel?.title ? ` as ${channel.title}` : ''}. Starting the ${what}…`);
      el.className = 'notice ok';
      refreshStatus?.();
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
