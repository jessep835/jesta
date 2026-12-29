// Reading Internet Archive item metadata (https://archive.org/metadata/<id>) to find what
// JESTA's player can stream. Used by the app at play time and by the catalog builder.

export interface ArchiveFile { name: string; format?: string; original?: string; height?: string | number; length?: string | number; size?: string | number; source?: string }
export interface ArchiveMeta { files?: ArchiveFile[]; is_dark?: boolean; metadata?: Record<string, unknown> }
export interface VideoPart { name: string; height: number; seconds: number }
export interface VideoPick { parts: VideoPart[]; height: number; seconds: number }
export interface SubtitleFile { name: string; label: string; auto: boolean }

const ID_RE = /^[A-Za-z0-9._-]{1,120}$/;
export const isArchiveId = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id);

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

/** Archive "length" may be seconds ("5504.5") or a clock ("1:31:44"). */
export function parseLength(v: unknown): number {
  const s = String(v ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/.exec(s);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

/**
 * The best way to play an item. Files in one item are either alternate encodings of the
 * whole film (1080p, DVD, iPod…) or consecutive parts (reel 1, reel 2…). A version that runs
 * close to the full length wins (highest resolution up to 1080p); otherwise the parts are
 * played in order.
 */
export function pickVideo(meta: ArchiveMeta | null | undefined, expectedSeconds = 0): VideoPick | null {
  if (!meta || !Array.isArray(meta.files) || meta.is_dark) return null;
  const vids = meta.files.filter((f) => typeof f.name === 'string' && /\.mp4$/i.test(f.name) && /mpeg4|h\.264/i.test(f.format ?? '') && !/trailer|sample|preview|teaser/i.test(f.name));
  if (!vids.length) return null;
  const byStem = new Map<string, VideoPart>();
  for (const f of vids) {
    const stem = (f.original ?? f.name).replace(/\.[^.]+$/, '').replace(/_512kb$/i, '');
    const height = num(f.height) || (/512kb/i.test(f.name) ? 240 : 360);
    if (height > 1080) continue;
    const cur = byStem.get(stem);
    const part = { name: f.name, height, seconds: parseLength(f.length) };
    if (!cur || height > cur.height || (height === cur.height && part.seconds > cur.seconds)) byStem.set(stem, part);
  }
  const versions = [...byStem.values()];
  if (!versions.length) return null;
  const longest = Math.max(...versions.map((v) => v.seconds));
  const expected = expectedSeconds || longest;
  const full = versions.filter((v) => v.seconds >= expected * 0.75 || (!v.seconds && versions.length === 1));
  if (full.length) {
    const best = full.sort((a, b) => b.height - a.height || b.seconds - a.seconds)[0];
    return { parts: [best], height: best.height, seconds: best.seconds };
  }
  const parts = versions.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const seconds = parts.reduce((s, p) => s + p.seconds, 0);
  if (expectedSeconds && seconds < expectedSeconds * 0.6) return null;
  return { parts, height: Math.min(...parts.map((p) => p.height)), seconds };
}

/** Subtitle files in an item. Archive-made ".asr." files are automatic speech recognition. */
export function pickSubtitles(meta: ArchiveMeta | null | undefined): SubtitleFile[] {
  if (!meta || !Array.isArray(meta.files)) return [];
  const out: SubtitleFile[] = [];
  for (const f of meta.files) {
    if (typeof f.name !== 'string' || !/\.(srt|vtt)$/i.test(f.name)) continue;
    const auto = /\.asr\.(srt|vtt)$/i.test(f.name);
    const lang = /[._-](en|eng|english)[._-]/i.test(f.name) ? 'English' : /[._-](es|spa|spanish)[._-]/i.test(f.name) ? 'Spanish' : /[._-](fr|fre|french)[._-]/i.test(f.name) ? 'French' : 'Subtitles';
    out.push({ name: f.name, label: auto ? 'English (automatic)' : lang, auto });
  }
  return out.sort((a, b) => Number(a.auto) - Number(b.auto)).slice(0, 6);
}

/** SubRip → WebVTT, so a <track> element can show it. */
export function srtToVtt(srt: string): string {
  const body = srt
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    // Some files write short fractions ("00:01:01,95"); WebVTT needs hh:mm:ss.mmm exactly.
    .replace(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/g, (_m, h: string, mi: string, s: string, f: string) => `${h.padStart(2, '0')}:${mi}:${s}.${f.padEnd(3, '0')}`)
    .replace(/<(?!\/?(?:i|b|u)>)[^>]*>/g, '');
  return body.startsWith('WEBVTT') ? body : `WEBVTT\n\n${body}`;
}

export const downloadUrl = (id: string, file: string): string => `https://archive.org/download/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`;
