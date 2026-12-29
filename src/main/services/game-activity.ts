// Tracks running games so the UI can show "Starting…" and "Playing", and records play
// sessions. Steam reports its running game in the registry; other games are recognised by
// their executable names in the Windows process list. Games launched from JESTA are checked
// every few seconds; a slower background check notices games started some other way.

import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import type { GameState, LibraryItem } from '../../shared/types';

export type { GameState } from '../../shared/types';

const POLL_MS = 3000;
const WATCH_MS = 30_000;
/** Executables too generic to identify a game on their own when JESTA didn't launch it. */
const GENERIC = new Set(['javaw.exe', 'java.exe', 'unitycrashhandler64.exe', 'unitycrashhandler32.exe', 'crashreportclient.exe', 'launcher.exe', 'game.exe', 'start.exe', 'setup.exe', 'uninstall.exe']);
/** Steam may need to sign in or update first, so give launches a generous window. */
const LAUNCH_TIMEOUT_MS = 3 * 60_000;

interface Tracked { item: LibraryItem; state: GameState; since: number }

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : stdout));
  });
}

/** Steam's RunningAppID registry value as a decimal string, or null. */
export function parseRunningAppId(regOutput: string): string | null {
  const m = /RunningAppID\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(regOutput);
  if (!m) return null;
  const id = parseInt(m[1], 16);
  return id > 0 ? String(id) : null;
}

/** Lower-case image names from `tasklist /FO CSV /NH`. */
export function parseTasklist(csv: string): Set<string> {
  const out = new Set<string>();
  for (const line of csv.split(/\r?\n/)) {
    const m = /^"([^"]+)"/.exec(line);
    if (m) out.add(m[1].toLowerCase());
  }
  return out;
}

export function processNamesFor(item: LibraryItem): string[] {
  const names = Array.isArray(item.meta.processNames) ? item.meta.processNames.filter((x): x is string => typeof x === 'string') : [];
  if (!names.length && /\.exe$/i.test(item.path)) names.push(basename(item.path).toLowerCase());
  return names;
}

export class GameActivity {
  private tracked = new Map<number, Tracked>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  private watcher: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly emit: (states: Record<number, GameState>) => void,
    private readonly onSession: (item: LibraryItem, startedAt: number, endedAt: number) => void = () => undefined,
  ) {}

  /** When each tracked game started running (ms), for "Playing · 25 min". */
  runningSince(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [id, t] of this.tracked) if (t.state === 'running') out[id] = t.since;
    return out;
  }

  /** Background check for games started outside JESTA (Steam, shortcuts, the Xbox app…). */
  watch(games: () => LibraryItem[], enabled: () => boolean): void {
    if (this.watcher) clearInterval(this.watcher);
    const tick = async () => {
      if (!enabled()) return;
      const list = games().filter((g) => g.kind === 'game' && !this.tracked.has(g.id));
      if (!list.length) return;
      const [reg, tasks] = await Promise.all([run('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID']), run('tasklist.exe', ['/FO', 'CSV', '/NH'])]);
      const steamApp = parseRunningAppId(reg);
      const procs = parseTasklist(tasks);
      let found = false;
      for (const g of list) {
        const running = g.source === 'steam' ? !!steamApp && steamApp === String(g.meta.appId ?? '') : processNamesFor(g).some((n) => !GENERIC.has(n) && procs.has(n));
        if (!running) continue;
        this.tracked.set(g.id, { item: g, state: 'running', since: Date.now() });
        found = true;
      }
      if (found) {
        this.emit(this.states());
        if (!this.timer) this.timer = setInterval(() => void this.poll(), POLL_MS);
      }
    };
    this.watcher = setInterval(() => void tick().catch(() => undefined), WATCH_MS);
    this.watcher.unref?.();
  }

  states(): Record<number, GameState> {
    const out: Record<number, GameState> = {};
    for (const [id, t] of this.tracked) out[id] = t.state;
    return out;
  }

  started(item: LibraryItem): void {
    if (item.kind !== 'game') return;
    const cur = this.tracked.get(item.id);
    if (cur?.state === 'running') return;
    this.tracked.set(item.id, { item, state: 'launching', since: Date.now() });
    this.emit(this.states());
    if (!this.timer) this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const needSteam = [...this.tracked.values()].some((t) => t.item.source === 'steam');
      const needProcs = [...this.tracked.values()].some((t) => t.item.source !== 'steam');
      const [reg, tasks] = await Promise.all([
        needSteam ? run('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID']) : Promise.resolve(''),
        needProcs ? run('tasklist.exe', ['/FO', 'CSV', '/NH']) : Promise.resolve(''),
      ]);
      const steamApp = parseRunningAppId(reg);
      const procs = parseTasklist(tasks);
      let changed = false;
      const now = Date.now();
      for (const [id, t] of this.tracked) {
        const running = t.item.source === 'steam' ? steamApp === String(t.item.meta.appId ?? '') : processNamesFor(t.item).some((n) => procs.has(n));
        if (running && t.state === 'launching') {
          this.tracked.set(id, { ...t, state: 'running', since: now });
          changed = true;
        } else if (!running && (t.state === 'running' || now - t.since > LAUNCH_TIMEOUT_MS)) {
          this.tracked.delete(id);
          if (t.state === 'running') this.onSession(t.item, t.since, now);
          changed = true;
        }
      }
      if (changed) this.emit(this.states());
      if (!this.tracked.size && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    } finally {
      this.polling = false;
    }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.watcher) clearInterval(this.watcher);
    this.timer = null;
    this.watcher = null;
    // JESTA is closing while a game runs: keep the time played so far.
    const now = Date.now();
    for (const t of this.tracked.values()) if (t.state === 'running') this.onSession(t.item, t.since, now);
    this.tracked.clear();
  }
}
