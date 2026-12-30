// Whether a render the database remembers is still there, and where. A crash or
// a power cut can lose a file that was only just written, it can be deleted by
// hand, and its external drive can be on another letter than when it was made.
// Tested in tests/render-file.test.js.

import { statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tailOf } from './locate.js';

const DRIVES = process.platform === 'win32' ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:\\`) : [];

const stats = (path) => {
  try {
    return statSync(path);
  } catch {
    return null; // not there, or out of reach
  }
};

/**
 * Where the render is now, or null when it has been lost. It's looked for where
 * it was made, then at the same place on every other drive. It is lost when it's
 * missing or empty everywhere although its year folder (<output>/<year>) is
 * somewhere. With no year folder to be seen (its drive unplugged) there is no
 * telling, so the path is kept. The database isn't changed: a file that comes
 * back counts again.
 */
export function keptRender(path, drives = DRIVES) {
  if (!path) return null;
  if (stats(path)?.size > 0) return path;
  const tail = tailOf(path);
  const elsewhere = tail ? drives.map((d) => join(d, tail)) : [];
  const moved = elsewhere.find((p) => stats(p)?.size > 0);
  if (moved) return moved;
  return [path, ...elsewhere].some((p) => stats(dirname(dirname(p)))) ? null : path;
}

/** Waits until what was written to the file is on the disk itself, not only in Windows' memory. */
export async function flushToDisk(path) {
  const file = await open(path, 'r+');
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}
