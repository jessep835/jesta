import { describe, expect, it, vi } from 'vitest';
import { PlayStore } from '../src/main/services/playtime';
import { GameActivity } from '../src/main/services/game-activity';
import type { LibraryItem } from '../src/shared/types';
import { tempDb } from './helpers';

const MIN = 60_000;

describe('play time', () => {
  it('sums sessions, counts this week, and ignores blips', () => {
    const store = new PlayStore(tempDb().db);
    const now = Date.UTC(2026, 11, 20);
    expect(store.add(7, now - 30 * 86_400_000, now - 30 * 86_400_000 + 90 * MIN)).toBe(true);
    expect(store.add(7, now - 2 * 86_400_000, now - 2 * 86_400_000 + 45 * MIN)).toBe(true);
    expect(store.add(7, now - MIN, now - MIN + 20_000)).toBe(false);
    expect(store.summary(now).get(7)).toEqual({ totalMinutes: 135, weekMinutes: 45, lastPlayed: now - 2 * 86_400_000 + 45 * MIN, sessions: 2 });
  });

  it('counts only the part of a session inside the last week', () => {
    const store = new PlayStore(tempDb().db);
    const now = Date.UTC(2026, 11, 20);
    const weekAgo = now - 7 * 86_400_000;
    store.add(1, weekAgo - 60 * MIN, weekAgo + 30 * MIN);
    expect(store.summary(now).get(1)?.weekMinutes).toBe(30);
  });

  it('records a session for a game still running when JESTA closes', () => {
    const sessions: [number, number][] = [];
    const g = { id: 3, kind: 'game', source: 'manual', path: 'C:\\\\g\\\\game.exe', meta: {} } as unknown as LibraryItem;
    const a = new GameActivity(() => undefined, (_item, s, e) => sessions.push([s, e]));
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    a.started(g);
    (a as unknown as { tracked: Map<number, { item: LibraryItem; state: string; since: number }> }).tracked.set(3, { item: g, state: 'running', since: 1_000_000 });
    vi.setSystemTime(1_000_000 + 10 * MIN);
    a.dispose();
    vi.useRealTimers();
    expect(sessions).toEqual([[1_000_000, 1_000_000 + 10 * MIN]]);
  });
});
