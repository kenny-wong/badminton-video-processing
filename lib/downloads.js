// Where the desktop app saves a download (a rendered video, its WhatsApp copy, a chart picture), by
// Settings → Downloads. No Electron here, so it can be tested.

import { existsSync, mkdirSync } from 'node:fs';
import { extname, isAbsolute, join } from 'node:path';

/**
 * { ask, path } for a download called `name`. `ask` shows the Save box, starting at `path` when there is one.
 * With no folder set, or one that can't be used (its drive isn't connected), it asks. Otherwise the file goes
 * straight into the folder, under a name neither there nor in `taken` (downloads still being written).
 */
export function downloadTarget({ downloadFolder, downloadAsk }, name, taken = new Set()) {
  if (!downloadFolder || !isAbsolute(downloadFolder)) return { ask: true, path: null };
  try {
    mkdirSync(downloadFolder, { recursive: true });
  } catch {
    return { ask: true, path: null };
  }
  if (downloadAsk) return { ask: true, path: join(downloadFolder, name) };
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) {
    const path = join(downloadFolder, i === 1 ? name : `${stem} (${i})${ext}`);
    if (!existsSync(path) && !taken.has(path.toLowerCase())) return { ask: false, path };
  }
}
