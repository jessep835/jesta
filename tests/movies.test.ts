import { describe, expect, it } from 'vitest';
import { parseLength, pickSubtitles, pickVideo, srtToVtt, isArchiveId, downloadUrl } from '../src/main/movies/archive';
import { Movies, parseCatalog } from '../src/main/movies/movies';
import { parseIntent } from '../src/shared/intents';
import { locate } from '../src/renderer/lib/movie-time';
import { tempDb } from './helpers';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const f = (name: string, format: string, height: number, length: number, original?: string) => ({ name, format, height: String(height), length: String(length), original });

describe('choosing what to play from an Internet Archive item', () => {
  it('picks the best full-length encoding, not every file', () => {
    const meta = {
      files: [
        f('Night_512kb.mp4', '512Kb MPEG4', 240, 5752, 'Night.mkv'),
        f('Night.mp4', 'h.264', 480, 5752, 'Night.mkv'),
        f('Night_PS3.mp4', 'h.264 MPEG4', 1080, 5752),
        f('Night_iPod.mp4', 'h.264 MPEG4', 240, 5752),
        f('Night_4k.mp4', 'h.264 MPEG4', 2160, 5752),
        f('Night-trailer.mp4', 'h.264', 720, 120),
      ],
    };
    const pick = pickVideo(meta, 96 * 60)!;
    expect(pick.parts.map((p) => p.name)).toEqual(['Night_PS3.mp4']);
    expect(pick.height).toBe(1080);
  });

  it('plays reels in order when no single file is the whole film', () => {
    const meta = { files: [f('film_reel10.mp4', 'h.264', 480, 600), f('film_reel2.mp4', 'h.264', 480, 600), f('film_reel1.mp4', 'h.264', 480, 600)] };
    expect(pickVideo(meta, 30 * 60)!.parts.map((p) => p.name)).toEqual(['film_reel1.mp4', 'film_reel2.mp4', 'film_reel10.mp4']);
  });

  it('rejects clips, dark items and items without playable video', () => {
    expect(pickVideo({ files: [f('clip.mp4', 'h.264', 480, 300)] }, 90 * 60)).toBeNull();
    expect(pickVideo({ is_dark: true, files: [f('a.mp4', 'h.264', 480, 5000)] })).toBeNull();
    expect(pickVideo({ files: [{ name: 'a.avi', format: 'Cinepack' }] })).toBeNull();
    expect(pickVideo(null)).toBeNull();
  });

  it('reads lengths, subtitles and ids safely', () => {
    expect(parseLength('1:31:44')).toBe(5504);
    expect(parseLength('5504.5')).toBe(5504.5);
    expect(parseLength('nonsense')).toBe(0);
    const subs = pickSubtitles({ files: [{ name: 'x.asr.srt' }, { name: 'x.en.srt' }, { name: 'x.txt' }] });
    expect(subs.map((s) => s.label)).toEqual(['English', 'English (automatic)']);
    expect(srtToVtt('1\r\n00:00:01,500 --> 00:00:02,000\r\n<font color="red">Hi</font> <i>there</i>\r\n')).toBe('WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000\nHi <i>there</i>\n');
    expect(srtToVtt('1\n0:01:01,95 --> 0:01:08,9\nHi\n')).toBe('WEBVTT\n\n1\n00:01:01.950 --> 00:01:08.900\nHi\n');
    expect(isArchiveId('his_girl_friday')).toBe(true);
    expect(isArchiveId('../etc')).toBe(false);
    expect(downloadUrl('a b', 'dir/x y.mp4')).toBe('https://archive.org/download/a%20b/dir/x%20y.mp4');
  });
});

describe('the film catalog', () => {
  it('drops malformed entries instead of trusting them', () => {
    const { films } = parseCatalog({
      films: [
        { id: 'Q1', title: 'Good', sources: ['good_id'], poster: 'https://upload.wikimedia.org/x.jpg', imdb: 'tt0001' },
        { id: 'Q1', title: 'Duplicate', sources: ['x'] },
        { id: 'bad', title: 'Bad id', sources: ['x'] },
        { id: 'Q2', title: 'No sources', sources: ['../../etc'] },
        { id: 'Q3', title: 'Unsafe poster', sources: ['y'], poster: 'javascript:alert(1)', imdb: 'nope' },
      ],
    });
    expect(films.map((x) => x.id)).toEqual(['Q1', 'Q3']);
    expect(films[1].poster).toBeNull();
    expect(films[1].imdb).toBeNull();
  });

  it('remembers progress, finishes near the end, and keeps a list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jesta-mv-'));
    const path = join(dir, 'catalog.json');
    writeFileSync(path, JSON.stringify({ films: [{ id: 'Q5', title: 'Film', minutes: 90, sources: ['film_a', 'film_b'] }] }));
    const calls: string[] = [];
    const m = new Movies(path, tempDb().db, async (url) => {
      calls.push(url);
      return url.endsWith('film_a') ? {} : { files: [f('film_b.mp4', 'h.264', 480, 5400), { name: 'film_b.asr.srt' }] };
    });
    const pb = await m.playback('Q5');
    expect(pb.source).toBe('film_b');
    expect(pb.parts[0].url).toBe('https://archive.org/download/film_b/film_b.mp4');
    expect(pb.subtitles).toEqual([{ name: 'film_b.asr.srt', label: 'English (automatic)' }]);
    expect(calls).toHaveLength(2);
    await m.playback('Q5');
    expect(calls).toHaveLength(2);

    m.setProgress('Q5', 0, 600, 5400, 600);
    expect(m.state().progress.Q5).toMatchObject({ position: 600, finished: false });
    m.setProgress('Q5', 0, 5300, 5400, 5300);
    expect(m.state().progress.Q5).toMatchObject({ position: 0, finished: true });
    m.setProgress('Q404', 0, 1, 2, 1);
    expect(m.state().progress.Q404).toBeUndefined();
    m.setListed('Q5', true);
    expect(m.state().list).toEqual(['Q5']);
    m.setListed('Q5', false);
    m.forgetProgress();
    expect(m.state()).toEqual({ progress: {}, list: [] });
    await expect(m.subtitle('Q5', 'film_b', 'not-listed.srt')).rejects.toThrow('Unknown subtitle');
  });

  it('maps a position across parts', () => {
    const parts = [{ seconds: 600 }, { seconds: 600 }, { seconds: 300 }];
    expect(locate(parts, 0)).toEqual({ part: 0, offset: 0 });
    expect(locate(parts, 700)).toEqual({ part: 1, offset: 100 });
    expect(locate(parts, 5000)).toEqual({ part: 2, offset: 300 });
  });

  it('understands "watch …"', () => {
    expect(parseIntent('watch the general')).toEqual({ kind: 'watch', what: 'the general' });
    expect(parseIntent('watch the movie nosferatu')).toEqual({ kind: 'watch', what: 'nosferatu' });
  });
});
