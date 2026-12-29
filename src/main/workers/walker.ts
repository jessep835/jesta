// Iterative, cancellable, pausable directory walker shared by the indexer worker and tests.

import { opendir } from 'node:fs/promises';
import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

export interface WalkEntry { path: string; name: string; ext: string; isDir: boolean; size: number; mtime: number }

export interface WalkOptions {
  exclude: (name: string) => boolean;
  /** Only report files whose extension (without dot, lower-case) passes. */
  fileFilter?: (ext: string) => boolean;
  includeDirs?: boolean;
  maxDepth?: number;
  gate?: () => Promise<void>;
  cancelled?: () => boolean;
}

export async function* walk(root: string, opts: WalkOptions): AsyncGenerator<WalkEntry> {
  const stack: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  const maxDepth = opts.maxDepth ?? 24;
  while (stack.length) {
    if (opts.cancelled?.()) return;
    if (opts.gate) await opts.gate();
    const { dir, depth } = stack.pop()!;
    let handle;
    try {
      handle = await opendir(dir, { bufferSize: 128 });
    } catch {
      continue;
    }
    try {
      for await (const d of handle) {
        // Check per entry so cancelling a huge directory takes effect promptly.
        if (opts.cancelled?.()) return;
        const name = d.name;
        if (opts.exclude(name)) continue;
        const full = join(dir, name);
        if (d.isSymbolicLink()) continue;
        if (d.isDirectory()) {
          if (depth < maxDepth) stack.push({ dir: full, depth: depth + 1 });
          if (opts.includeDirs) {
            try {
              const st = await stat(full);
              yield { path: full, name, ext: '', isDir: true, size: 0, mtime: Math.floor(st.mtimeMs) };
            } catch {
              /* vanished */
            }
          }
        } else if (d.isFile()) {
          const ext = extname(name).slice(1).toLowerCase();
          if (opts.fileFilter && !opts.fileFilter(ext)) continue;
          try {
            const st = await stat(full);
            yield { path: full, name, ext, isDir: false, size: st.size, mtime: Math.floor(st.mtimeMs) };
          } catch {
            /* vanished or permission denied */
          }
        }
      }
    } catch {
      /* directory became unreadable mid-iteration */
    }
  }
}
