// Website permission handling. Sensitive permissions prompt the user through the JESTA UI;
// decisions can be remembered per origin (site_settings table).

import type { Session, WebContents } from 'electron';
import type { AppContext } from '../context';
import { newId } from '../services/ids';
import type { PermissionPrompt, SitePermission } from '../../shared/types';

const ALWAYS_ALLOW = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'window-management', 'speaker-selection', 'storage-access', 'top-level-storage-access', 'persistent-storage', 'background-sync']);
const PROMPTABLE = new Set(['media', 'geolocation', 'notifications', 'midi', 'midiSysex', 'clipboard-read', 'display-capture', 'idle-detection', 'local-fonts', 'openExternal', 'hid', 'serial', 'usb', 'screen-wake-lock', 'sensors']);

interface Pending { prompt: PermissionPrompt; resolve: (allow: boolean) => void; timer: NodeJS.Timeout; key: string; remember: boolean }

export class PermissionManager {
  private pending = new Map<string, Pending>();

  constructor(
    private ctx: AppContext,
    private route: (wc: WebContents) => { send: (prompt: PermissionPrompt) => void; tabId: string | null } | null,
  ) {}

  private key(permission: string, mediaTypes?: string[]): string {
    if (permission === 'media' && mediaTypes?.length) return `perm:media:${[...mediaTypes].sort().join('+')}`;
    return `perm:${permission}`;
  }

  stored(origin: string, key: string): 'allow' | 'deny' | null {
    const r = this.ctx.db.get<{ value: string }>('SELECT value FROM site_settings WHERE origin = ? AND key = ?', origin, key);
    return r?.value === 'allow' || r?.value === 'deny' ? r.value : null;
  }

  attach(session: Session, remember: boolean): void {
    session.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (ALWAYS_ALLOW.has(permission)) return callback(true);
      if (permission === 'mediaKeySystem') return callback(this.ctx.settings.get('browser.protectedContent'));
      if (!PROMPTABLE.has(permission)) return callback(false);
      let origin = '';
      try {
        origin = new URL(details.requestingUrl ?? wc.getURL()).origin;
      } catch {
        return callback(false);
      }
      const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes as string[] | undefined) : undefined;
      const key = this.key(permission, mediaTypes);
      const saved = remember ? this.stored(origin, key) : null;
      if (saved) return callback(saved === 'allow');
      const target = this.route(wc);
      if (!target) return callback(false);
      const label = permission === 'media' ? (mediaTypes?.includes('video') ? (mediaTypes.includes('audio') ? 'camera and microphone' : 'camera') : 'microphone') : permission === 'openExternal' ? `open ${'externalURL' in details && details.externalURL ? new URL(String(details.externalURL)).protocol : 'an external'} link in another app` : permission;
      const prompt: PermissionPrompt = { requestId: newId('q'), tabId: target.tabId, origin, permission: label };
      const timer = setTimeout(() => this.respond(prompt.requestId, false, false), 120_000);
      this.pending.set(prompt.requestId, { prompt, timer, key, remember, resolve: (allow) => callback(allow) });
      target.send(prompt);
    });

    session.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
      if (ALWAYS_ALLOW.has(permission)) return true;
      if (permission === 'mediaKeySystem') return this.ctx.settings.get('browser.protectedContent');
      if (!remember) return false;
      const mediaType = 'mediaType' in details ? (details.mediaType as string | undefined) : undefined;
      if (permission === 'media' && mediaType) {
        return this.stored(requestingOrigin, `perm:media:${mediaType}`) === 'allow' || this.stored(requestingOrigin, 'perm:media:audio+video') === 'allow';
      }
      return this.stored(requestingOrigin, `perm:${permission}`) === 'allow';
    });
  }

  respond(requestId: string, allow: boolean, rememberChoice: boolean): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(requestId);
    if (rememberChoice && p.remember) {
      this.ctx.db.run(
        'INSERT INTO site_settings(origin, key, value) VALUES (?,?,?) ON CONFLICT(origin, key) DO UPDATE SET value = excluded.value',
        p.prompt.origin, p.key, allow ? 'allow' : 'deny',
      );
    }
    p.resolve(allow);
  }

  list(): SitePermission[] {
    return this.ctx.db
      .all<{ origin: string; key: string; value: string }>("SELECT origin, key, value FROM site_settings WHERE key LIKE 'perm:%' ORDER BY origin")
      .map((r) => ({ origin: r.origin, permission: r.key.slice(5), value: r.value === 'allow' ? 'allow' : 'deny' }));
  }

  forOrigin(origin: string): SitePermission[] {
    return this.list().filter((p) => p.origin === origin);
  }

  clear(origin: string, permission?: string): void {
    if (permission) this.ctx.db.run('DELETE FROM site_settings WHERE origin = ? AND key = ?', origin, `perm:${permission}`);
    else this.ctx.db.run("DELETE FROM site_settings WHERE origin = ? AND key LIKE 'perm:%'", origin);
  }
}
