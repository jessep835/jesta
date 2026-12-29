// Local audio playback. A single <audio> element streams tracks through the
// jesta-media protocol; queue, shuffle, repeat and position persist via the main process.
// Integrates with the OS media controls through the Media Session API.

import { create } from 'zustand';
import { invoke } from '../lib/api';
import type { Track } from '@shared/types';

export interface PlayerState {
  queue: number[];
  /** Index into `order` (which maps to queue indices; differs from identity when shuffled). */
  pos: number;
  order: number[];
  current: Track | null;
  playing: boolean;
  buffering: boolean;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  error: string | null;
  tracks: Map<number, Track>;

  playTracks(tracks: Track[], startIndex?: number, opts?: { shuffle?: boolean }): Promise<void>;
  enqueue(tracks: Track[], next?: boolean): void;
  toggle(): void;
  next(manual?: boolean): void;
  previous(): void;
  seek(sec: number): void;
  setVolume(v: number): void;
  toggleMute(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  jumpTo(queueIndex: number): void;
  removeFromQueue(queueIndex: number): void;
  clearQueue(): void;
  restore(): Promise<void>;
}

const audio = new Audio();
audio.preload = 'auto';
let playRecorded = false;
let saveTimer: number | null = null;

function shuffled(n: number, first: number): number[] {
  const rest = [...Array(n).keys()].filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return first >= 0 ? [first, ...rest] : rest;
}

export const usePlayer = create<PlayerState>((set, get) => {
  const save = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const s = get();
      // Only library tracks are restored after a restart; streams are fetched fresh each time.
      const curId = s.queue[s.order[s.pos] ?? -1];
      const local = s.queue.filter((id) => id > 0).slice(0, 20000);
      const index = curId !== undefined && curId > 0 ? local.indexOf(curId) : -1;
      invoke('media:savePlayback', { queue: local, index, position: index >= 0 ? audio.currentTime || 0 : 0, shuffle: s.shuffle, repeat: s.repeat, volume: s.volume }).catch(() => undefined);
    }, 800);
  };

  const load = async (autoplay: boolean, startAt = 0) => {
    const s = get();
    const qi = s.order[s.pos];
    const id = s.queue[qi];
    if (id === undefined) {
      audio.pause();
      audio.removeAttribute('src');
      set({ current: null, playing: false, position: 0, duration: 0 });
      return;
    }
    let track = s.tracks.get(id);
    if (!track && id > 0) {
      const [t] = await invoke('media:tracks', { ids: [id] });
      if (t) {
        track = t;
        s.tracks.set(id, t);
      }
    }
    if (!track) {
      set({ error: 'Track is no longer in the library' });
      return;
    }
    playRecorded = false;
    set({ current: track, error: null, position: startAt, duration: track.duration || 0, buffering: autoplay });
    audio.src = track.remote ? track.remote.streamUrl : `jesta-media://track/${track.id}`;
    if (!track.remote?.live) audio.currentTime = startAt;
    if (track.remote?.provider === 'radio') invoke('radio:played', { stationId: track.remote.sourceId }).catch(() => undefined);
    updateSession(track);
    if (autoplay) await audio.play().catch((e) => set({ error: String(e?.message ?? e), playing: false, buffering: false }));
    save();
  };

  const sessionState = (st: MediaSessionPlaybackState) => {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = st;
  };
  audio.addEventListener('play', () => {
    set({ playing: true });
    sessionState('playing');
  });
  audio.addEventListener('pause', () => {
    set({ playing: false });
    sessionState('paused');
  });
  audio.addEventListener('playing', () => set({ buffering: false }));
  audio.addEventListener('waiting', () => set({ buffering: true }));
  audio.addEventListener('loadedmetadata', () => set({ duration: Number.isFinite(audio.duration) ? audio.duration : get().current?.duration || 0 }));
  audio.addEventListener('timeupdate', () => {
    set({ position: audio.currentTime });
    const cur = get().current;
    if (cur && cur.id > 0 && !playRecorded && audio.currentTime > Math.min(15, (audio.duration || 30) / 2)) {
      playRecorded = true;
      invoke('media:recordPlay', { trackId: cur.id }).catch(() => undefined);
    }
    if ('mediaSession' in navigator && Number.isFinite(audio.duration) && audio.duration > 0) {
      try {
        navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 });
      } catch {
        /* ignore */
      }
    }
  });
  audio.addEventListener('ended', () => {
    if (get().repeat === 'one') {
      audio.currentTime = 0;
      audio.play();
    } else get().next(false);
  });
  audio.addEventListener('error', () => {
    const cur = get().current;
    const why = cur?.remote ? (cur.remote.live ? 'the station may be offline' : 'the stream is unavailable right now') : 'the file may be missing or in an unsupported format';
    set({ error: cur ? `Can’t play “${cur.title}” — ${why}.` : 'Playback error', playing: false, buffering: false });
  });

  const updateSession = (t: Track) => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist,
      album: t.album,
      artwork: t.remote?.artUrl ? [{ src: t.remote.artUrl, sizes: '480x480' }] : t.artKey ? [{ src: `jesta-media://art/${t.artKey}`, sizes: '512x512' }] : [],
    });
  };
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => get().toggle());
    navigator.mediaSession.setActionHandler('pause', () => get().toggle());
    navigator.mediaSession.setActionHandler('nexttrack', () => get().next(true));
    navigator.mediaSession.setActionHandler('previoustrack', () => get().previous());
    navigator.mediaSession.setActionHandler('seekto', (d) => d.seekTime !== undefined && get().seek(d.seekTime));
  }

  return {
    queue: [],
    pos: 0,
    order: [],
    current: null,
    playing: false,
    buffering: false,
    position: 0,
    duration: 0,
    volume: 0.8,
    muted: false,
    shuffle: false,
    repeat: 'off',
    error: null,
    tracks: new Map(),

    async playTracks(tracks, startIndex = 0, opts = {}) {
      if (!tracks.length) return;
      const s = get();
      for (const t of tracks) s.tracks.set(t.id, t);
      const shuffle = opts.shuffle ?? s.shuffle;
      const start = opts.shuffle && startIndex === 0 ? Math.floor(Math.random() * tracks.length) : startIndex;
      const order = shuffle ? shuffled(tracks.length, start) : [...tracks.keys()];
      set({ queue: tracks.map((t) => t.id), order, pos: shuffle ? 0 : start, shuffle });
      await load(true);
    },
    enqueue(tracks, next = false) {
      const s = get();
      for (const t of tracks) s.tracks.set(t.id, t);
      const base = s.queue.length;
      const queue = [...s.queue, ...tracks.map((t) => t.id)];
      const added = tracks.map((_, i) => base + i);
      const order = [...s.order];
      if (next) order.splice(s.pos + 1, 0, ...added);
      else order.push(...added);
      set({ queue, order });
      if (!s.current) {
        set({ pos: 0 });
        load(true);
      }
      save();
    },
    toggle() {
      const s = get();
      if (!s.current) {
        if (s.queue.length) load(true, s.position);
        return;
      }
      if (audio.paused) {
        // A paused live stream would resume from stale buffered audio; reconnect instead.
        if (s.current.remote?.live) {
          audio.src = s.current.remote.streamUrl;
        }
        audio.play().catch(() => undefined);
      } else audio.pause();
    },
    next(manual = true) {
      const s = get();
      if (!s.order.length) return;
      if (s.pos + 1 < s.order.length) set({ pos: s.pos + 1 });
      else if (s.repeat === 'all' || manual) set({ pos: 0, order: s.shuffle ? shuffled(s.queue.length, -1) : s.order });
      else {
        audio.pause();
        audio.currentTime = 0;
        return;
      }
      load(true);
    },
    previous() {
      const s = get();
      if (audio.currentTime > 3 || s.pos === 0) {
        audio.currentTime = 0;
        return;
      }
      set({ pos: s.pos - 1 });
      load(true);
    },
    seek(sec) {
      if (!Number.isFinite(sec) || get().current?.remote?.live) return;
      audio.currentTime = Math.max(0, Math.min(sec, audio.duration || sec));
      set({ position: audio.currentTime });
      save();
    },
    setVolume(v) {
      const vol = Math.max(0, Math.min(1, v));
      audio.volume = vol;
      audio.muted = false;
      set({ volume: vol, muted: false });
      save();
    },
    toggleMute() {
      audio.muted = !audio.muted;
      set({ muted: audio.muted });
    },
    toggleShuffle() {
      const s = get();
      const curQi = s.order[s.pos] ?? 0;
      if (s.shuffle) set({ shuffle: false, order: [...s.queue.keys()], pos: curQi });
      else set({ shuffle: true, order: shuffled(s.queue.length, curQi), pos: 0 });
      save();
    },
    cycleRepeat() {
      const r = get().repeat;
      set({ repeat: r === 'off' ? 'all' : r === 'all' ? 'one' : 'off' });
      save();
    },
    jumpTo(queueIndex) {
      const s = get();
      const p = s.order.indexOf(queueIndex);
      if (p < 0) return;
      set({ pos: p });
      load(true);
    },
    removeFromQueue(queueIndex) {
      const s = get();
      const curQi = s.order[s.pos];
      if (queueIndex === curQi) return;
      const queue = s.queue.filter((_, i) => i !== queueIndex);
      const order = s.order.filter((i) => i !== queueIndex).map((i) => (i > queueIndex ? i - 1 : i));
      const newCur = curQi > queueIndex ? curQi - 1 : curQi;
      set({ queue, order, pos: Math.max(0, order.indexOf(newCur)) });
      save();
    },
    clearQueue() {
      audio.pause();
      audio.removeAttribute('src');
      set({ queue: [], order: [], pos: 0, current: null, playing: false, position: 0, duration: 0 });
      save();
    },
    async restore() {
      const st = await invoke('media:getPlayback').catch(() => null);
      if (!st) return;
      audio.volume = st.volume;
      const valid = await invoke('media:tracks', { ids: st.queue.slice(0, 5000) });
      const map = get().tracks;
      for (const t of valid) map.set(t.id, t);
      const queue = valid.map((t) => t.id);
      const curId = st.queue[st.index];
      const qi = Math.max(0, queue.indexOf(curId));
      const order = st.shuffle ? shuffled(queue.length, qi) : [...queue.keys()];
      set({ queue, order, pos: st.shuffle ? 0 : qi, shuffle: st.shuffle, repeat: st.repeat, volume: st.volume });
      if (queue.length) await load(false, curId === queue[qi] ? st.position : 0);
    },
  };
});

export function setInitialVolume(v: number) {
  audio.volume = v;
  usePlayer.setState({ volume: v });
}
