// `jesta-media://` — a read-only protocol for the JESTA UI only (registered on the UI's default
// session; website tabs use separate partitions and cannot reach it). Every request resolves
// an ID through the database; arbitrary filesystem paths are never accepted.
//
//   jesta-media://icon/<itemId>          application / file icon
//   jesta-media://thumb/<itemId>         shell thumbnail for images, videos, documents
//   jesta-media://game/<itemId>/<kind>   game artwork: cover | hero | logo | header | icon
//   jesta-media://art/<key>              album artwork extracted by the indexer
//   jesta-media://track/<trackId>        audio stream (supports HTTP range requests)

import { app, nativeImage, net, protocol } from 'electron';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { AppContext } from './context';
import { STEAM_CDN } from './services/steam';

const ALLOWED_ART_HOST = /(^|\.)(epicgames\.com|unrealengine\.com|epicgames\.net)$/;
const safeHost = (u: string): string => {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' ? url.hostname : '';
  } catch {
    return '';
  }
};

export const MEDIA_SCHEME = 'jesta-media';

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: false, bypassCSP: false } },
  ]);
}

const MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
};

const notFound = () => new Response(null, { status: 404 });
const pngResponse = (buf: Buffer | Uint8Array) => new Response(new Uint8Array(buf), { headers: { 'content-type': 'image/png', 'cache-control': 'max-age=3600' } });

async function fileResponse(path: string): Promise<Response> {
  try {
    const buf = await readFile(path);
    return new Response(new Uint8Array(buf), { headers: { 'content-type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'max-age=86400' } });
  } catch {
    return notFound();
  }
}

function streamFile(path: string, range: string | null): Response {
  const size = statSync(path).size;
  const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream';
  const m = range ? /bytes=(\d*)-(\d*)/.exec(range) : null;
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, Math.min(start, size - 1));
    end = Math.max(start, Math.min(end, size - 1));
    const stream = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
    return new Response(stream, { status: 206, headers: { 'content-type': type, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes' } });
  }
  const stream = Readable.toWeb(createReadStream(path)) as ReadableStream;
  return new Response(stream, { headers: { 'content-type': type, 'content-length': String(size), 'accept-ranges': 'bytes' } });
}

export class IconService {
  private mem = new Map<string, Buffer>();
  constructor(private ctx: AppContext) {}

  private remember(key: string, buf: Buffer): Buffer {
    if (this.mem.size > 600) this.mem.delete(this.mem.keys().next().value!);
    this.mem.set(key, buf);
    return buf;
  }

  async icon(itemId: number): Promise<Buffer | null> {
    const key = `icon:${itemId}`;
    const hit = this.mem.get(key);
    if (hit) return hit;
    const item = this.ctx.library.get(itemId);
    if (!item || item.source === 'uwp') return null;
    const disk = join(this.ctx.paths.icons, `${createHash('sha1').update(item.path.toLowerCase()).digest('hex').slice(0, 20)}.png`);
    if (existsSync(disk)) return this.remember(key, await readFile(disk));
    if (!existsSync(item.path)) return null;
    try {
      const img = await app.getFileIcon(item.path, { size: 'large' });
      if (img.isEmpty()) return null;
      const png = img.toPNG();
      await mkdir(this.ctx.paths.icons, { recursive: true });
      await writeFile(disk, png);
      return this.remember(key, png);
    } catch {
      return null;
    }
  }

  async thumb(itemId: number): Promise<Buffer | null> {
    const item = this.ctx.library.get(itemId);
    if (!item || item.kind === 'app') return this.icon(itemId);
    const key = `thumb:${itemId}:${item.mtime}`;
    const hit = this.mem.get(key);
    if (hit) return hit;
    const disk = join(this.ctx.paths.thumbs, `${createHash('sha1').update(`${item.path.toLowerCase()}|${item.mtime}`).digest('hex').slice(0, 24)}.png`);
    if (existsSync(disk)) return this.remember(key, await readFile(disk));
    if (!existsSync(item.path)) return null;
    try {
      const img = await nativeImage.createThumbnailFromPath(item.path, { width: 320, height: 320 });
      if (img.isEmpty()) return this.icon(itemId);
      const png = img.toPNG();
      await mkdir(this.ctx.paths.thumbs, { recursive: true });
      await writeFile(disk, png);
      return this.remember(key, png);
    } catch {
      return this.icon(itemId);
    }
  }

  /** Game artwork: custom → Steam local cache → Steam CDN (cached to disk) → none. */
  async game(itemId: number, kind: string): Promise<Response> {
    const item = this.ctx.library.get(itemId);
    if (!item || item.kind !== 'game') return notFound();
    const meta = item.meta;
    if ((kind === 'cover' || kind === 'icon') && typeof meta.customCover === 'string' && existsSync(meta.customCover)) return fileResponse(meta.customCover);
    const localKey = kind === 'cover' || kind === 'icon' ? 'coverPath' : kind === 'hero' ? 'heroPath' : kind === 'logo' ? 'logoPath' : 'headerPath';
    const local = meta[localKey];
    if (typeof local === 'string' && existsSync(local)) return fileResponse(local);
    if (item.source === 'steam' && typeof meta.appId === 'string' && /^\d+$/.test(meta.appId)) {
      const file = kind === 'cover' || kind === 'icon' ? 'library_600x900.jpg' : kind === 'hero' ? 'library_hero.jpg' : kind === 'logo' ? 'logo.png' : 'header.jpg';
      const cached = join(this.ctx.paths.covers, `${meta.appId}_${file}`);
      const missing = `${cached}.missing`;
      if (existsSync(cached)) return fileResponse(cached);
      if (existsSync(missing) && Date.now() - statSync(missing).mtimeMs < 7 * 86400_000) {
        if (kind === 'cover' && typeof meta.headerPath === 'string' && existsSync(meta.headerPath)) return fileResponse(meta.headerPath);
        return notFound();
      }
      try {
        const res = await net.fetch(STEAM_CDN(meta.appId, file), { signal: AbortSignal.timeout(8000) } as RequestInit);
        await mkdir(this.ctx.paths.covers, { recursive: true });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          await writeFile(cached, buf);
          return fileResponse(cached);
        }
        await writeFile(missing, '');
      } catch {
        /* offline */
      }
      if (kind === 'cover' && typeof meta.headerPath === 'string' && existsSync(meta.headerPath)) return fileResponse(meta.headerPath);
    }
    // Launchers that record artwork links (Epic's catalog cache): fetch once, cache on disk.
    const urlKey = kind === 'cover' ? 'coverUrl' : kind === 'hero' || kind === 'header' ? 'heroUrl' : kind === 'logo' ? 'logoUrl' : null;
    const remote = urlKey ? meta[urlKey] : null;
    if (typeof remote === 'string' && ALLOWED_ART_HOST.test(safeHost(remote))) {
      const cached = join(this.ctx.paths.covers, `${createHash('sha1').update(remote).digest('hex').slice(0, 24)}${extname(new URL(remote).pathname).toLowerCase() === '.png' ? '.png' : '.jpg'}`);
      if (existsSync(cached)) return fileResponse(cached);
      try {
        const res = await net.fetch(remote, { signal: AbortSignal.timeout(10000) } as RequestInit);
        if (res.ok && /^image\//.test(res.headers.get('content-type') ?? '')) {
          await mkdir(this.ctx.paths.covers, { recursive: true });
          await writeFile(cached, Buffer.from(await res.arrayBuffer()));
          return fileResponse(cached);
        }
      } catch {
        /* offline: fall through to the program icon */
      }
    }
    if (item.source !== 'steam' && (kind === 'icon' || kind === 'cover')) {
      const icon = await this.icon(itemId);
      if (icon) return pngResponse(icon);
    }
    return notFound();
  }
}

export function handleMediaProtocol(ctx: AppContext, icons: IconService): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return notFound();
    }
    const parts = url.pathname.split('/').filter(Boolean);
    const id = Number(parts[0]);
    switch (url.hostname) {
      case 'icon': {
        if (!Number.isInteger(id)) return notFound();
        const b = await icons.icon(id);
        return b ? pngResponse(b) : notFound();
      }
      case 'thumb': {
        if (!Number.isInteger(id)) return notFound();
        const b = await icons.thumb(id);
        return b ? pngResponse(b) : notFound();
      }
      case 'game':
        if (!Number.isInteger(id)) return notFound();
        return icons.game(id, parts[1] ?? 'cover');
      case 'art': {
        const key = parts[0] ?? '';
        if (!/^[a-f0-9]{24}\.(jpg|png)$/.test(key)) return notFound();
        return fileResponse(join(ctx.paths.art, key));
      }
      case 'track': {
        if (!Number.isInteger(id)) return notFound();
        const t = ctx.media.get(id);
        if (!t || !existsSync(t.path)) return notFound();
        return streamFile(t.path, request.headers.get('range'));
      }
      default:
        return notFound();
    }
  });
}
