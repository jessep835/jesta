// Time helpers for the film player (kept free of DOM imports so they can be unit-tested).

export function clock(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Elapsed seconds across all parts → which part and where in it. */
export function locate(parts: { seconds: number }[], at: number): { part: number; offset: number } {
  let left = Math.max(0, at);
  for (let i = 0; i < parts.length; i++) {
    const len = parts[i].seconds || Infinity;
    if (left < len || i === parts.length - 1) return { part: i, offset: Math.min(left, len) };
    left -= len;
  }
  return { part: 0, offset: 0 };
}
