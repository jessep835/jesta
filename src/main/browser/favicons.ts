// Fetches page favicons in the main process and converts them to compact data URLs,
// so the UI never makes network requests on a site's behalf.

import { nativeImage, type Session } from 'electron';

const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();
const MAX = 800;

export async function fetchFavicon(session: Session, url: string): Promise<string | null> {
  if (!/^https?:|^data:image\//i.test(url)) return null;
  if (url.startsWith('data:')) return url.length < 150_000 ? url : null;
  const hit = cache.get(url);
  if (hit) return hit;
  const pending = inflight.get(url);
  if (pending) return pending;
  const p = (async () => {
    try {
      const res = await session.fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      const type = res.headers.get('content-type') ?? '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 512_000) return null;
      let dataUrl: string;
      if (/svg/i.test(type) || url.toLowerCase().endsWith('.svg')) {
        dataUrl = `data:image/svg+xml;base64,${buf.toString('base64')}`;
      } else {
        const img = nativeImage.createFromBuffer(buf);
        if (img.isEmpty()) {
          // .ico and other formats nativeImage may not decode — pass through if small
          if (buf.length > 80_000) return null;
          dataUrl = `data:${type || 'image/x-icon'};base64,${buf.toString('base64')}`;
        } else {
          const size = img.getSize();
          const out = size.width > 64 ? img.resize({ width: 64, quality: 'best' }) : img;
          dataUrl = out.toDataURL();
        }
      }
      if (cache.size > MAX) cache.delete(cache.keys().next().value!);
      cache.set(url, dataUrl);
      return dataUrl;
    } catch {
      return null;
    } finally {
      inflight.delete(url);
    }
  })();
  inflight.set(url, p);
  return p;
}
