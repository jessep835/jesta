// Built-in ad and tracker blocking, using Ghostery's open-source filter engine
// (EasyList, EasyPrivacy and friends, prebuilt by Ghostery and cached on disk).
//
// JESTA owns the session's request listener (only one is allowed per session), so this
// service exposes a `check` function the shared listener calls, rather than hooking the
// session itself. Cosmetic filtering (hiding leftover ad boxes) runs through a small frame
// preload that only asks the main process which CSS to apply to its own page.

import { app, ipcMain, net, type IpcMainInvokeEvent, type Session } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import { parse } from 'tldts-experimental';
import type { SettingsStore } from './settings';

const CACHE_MAX_AGE = 4 * 86400_000;

export interface BlockStats { total: number; perTab: Map<number, number> }

/** Hostname without a leading "www.". */
export const siteOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
};

export class AdBlocker {
  private engine: FiltersEngine | null = null;
  private loading: Promise<void> | null = null;
  readonly stats: BlockStats = { total: 0, perTab: new Map() };
  private readonly cache: string;

  constructor(private readonly settings: SettingsStore, private readonly onBlocked: (webContentsId: number, count: number) => void) {
    this.cache = join(app.getPath('userData'), 'adblock-engine.bin');
  }

  get ready(): boolean {
    return !!this.engine;
  }

  enabled(): boolean {
    return this.settings.get('privacy.blockAds');
  }

  allowedOn(site: string): boolean {
    return !!site && this.settings.get('privacy.adblockAllowlist').includes(site);
  }

  /** Load the engine from cache, refreshing the filter lists in the background when stale. */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      if (existsSync(this.cache)) {
        try {
          this.engine = FiltersEngine.deserialize(new Uint8Array(await readFile(this.cache)));
        } catch {
          this.engine = null;
        }
      }
      const stale = !existsSync(this.cache) || Date.now() - statSync(this.cache).mtimeMs > CACHE_MAX_AGE;
      if (!this.engine || stale) await this.refresh();
    })();
    return this.loading;
  }

  async refresh(): Promise<boolean> {
    try {
      const fetchImpl = ((url: string) => net.fetch(url, { signal: AbortSignal.timeout(30000) } as RequestInit)) as unknown as typeof fetch;
      const fresh = await FiltersEngine.fromPrebuiltAdsAndTracking(fetchImpl);
      this.engine = fresh;
      await writeFile(this.cache, fresh.serialize());
      return true;
    } catch (e) {
      console.warn('[adblock] filter lists could not be updated:', (e as Error).message);
      return false;
    }
  }

  /** Decide a sub-resource request. Main-frame navigations are never blocked. */
  check(details: Electron.OnBeforeRequestListenerDetails): { cancel?: boolean; redirectURL?: string } | null {
    if (!this.engine || !this.enabled() || details.resourceType === 'mainFrame') return null;
    const top = details.webContents?.getURL() || details.referrer || '';
    if (this.allowedOn(siteOf(top))) return null;
    const request = Request.fromRawDetails({ requestId: String(details.id), url: details.url, sourceUrl: top || details.referrer, type: (details.resourceType || 'other') as never, tabId: details.webContentsId });
    if (request.type === 'other') request.guessTypeOfRequest();
    const { redirect, match } = this.engine.match(request);
    if (!redirect && !match) return null;
    const id = details.webContentsId ?? -1;
    const n = (this.stats.perTab.get(id) ?? 0) + 1;
    this.stats.perTab.set(id, n);
    this.stats.total++;
    this.onBlocked(id, n);
    return redirect ? { redirectURL: redirect.dataUrl } : { cancel: true };
  }

  /** Extra Content-Security-Policy some filter rules ask for (e.g. to stop inline ad scripts). */
  headers(details: Electron.OnHeadersReceivedListenerDetails): Record<string, string[]> | null {
    if (!this.engine || !this.enabled() || (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame')) return null;
    if (this.allowedOn(siteOf(details.webContents?.getURL() || details.url))) return null;
    const csp = this.engine.getCSPDirectives(Request.fromRawDetails({ url: details.url, type: details.resourceType as never, requestId: String(details.id) }));
    if (!csp) return null;
    const headers = { ...(details.responseHeaders ?? {}) };
    const policies = csp.split(';').map((s) => s.trim());
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === 'content-security-policy') {
        policies.push(...headers[name]);
        delete headers[name];
      }
    }
    headers['content-security-policy'] = [policies.join(';')];
    return headers;
  }

  resetTab(webContentsId: number): void {
    this.stats.perTab.delete(webContentsId);
  }

  /** Cosmetic filtering for web tabs: register the frame preload and answer its requests. */
  attachCosmetics(sessions: Session[], preloadPath: string): void {
    if (!existsSync(preloadPath)) return;
    for (const s of sessions) s.registerPreloadScript({ type: 'frame', filePath: preloadPath });
    ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', () => this.enabled() && !!this.engine);
    ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event: IpcMainInvokeEvent, url: unknown, msg?: { classes?: string[]; hrefs?: string[]; ids?: string[]; lifecycle?: string }) => {
      if (!this.engine || !this.enabled() || typeof url !== 'string') return;
      // Only for frames inside JESTA's web sessions, and never for allowlisted sites.
      if (!sessions.includes(event.sender.session)) return;
      if (this.allowedOn(siteOf(event.sender.getURL()))) return;
      const parsed = parse(url);
      const first = msg === undefined;
      const { active, styles, scripts } = this.engine.getCosmeticsFilters({
        url,
        hostname: parsed.hostname || '',
        domain: parsed.domain || '',
        classes: msg?.classes,
        hrefs: msg?.hrefs,
        ids: msg?.ids,
        getBaseRules: first,
        getInjectionRules: first,
        getExtendedRules: false,
        getRulesFromHostname: first,
        getRulesFromDOM: !first,
        callerContext: { frameId: event.frameId, processId: event.processId, lifecycle: msg?.lifecycle },
      });
      if (active === false) return;
      if (styles.length) event.sender.insertCSS(styles, { cssOrigin: 'user' }).catch(() => undefined);
      for (const script of scripts) event.sender.executeJavaScript(script, true).catch(() => undefined);
    });
  }
}
