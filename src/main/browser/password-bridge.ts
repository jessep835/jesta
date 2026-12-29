// Main-process side of the web-page password helper (src/preload/web.ts).
// Every request is tied to the frame that sent it: the site is taken from that frame's own URL,
// passwords are only handed to a frame on the exact same origin, and nothing here is reachable
// from JESTA's own UI or from any session other than the web-browsing ones.

import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron';
import type { PasswordOffer } from '../../shared/ipc';
import type { SettingsStore } from '../services/settings';
import { loginOrigin, type PasswordStore } from '../services/passwords';

interface Pending { origin: string; username: string; password: string; at: number; tabWc: number }

export class PasswordBridge {
  private pending = new Map<string, Pending>();

  constructor(
    private store: PasswordStore,
    private settings: SettingsStore,
    private sessions: Session[],
    private isUi: (wc: WebContents) => boolean,
    /** Find the window and tab that own a web page, or null. */
    private route: (wc: WebContents) => { isPrivate: boolean; tabId: string | null; send: (offer: PasswordOffer) => void } | null,
  ) {}

  private originOf(e: IpcMainInvokeEvent | IpcMainEvent): string | null {
    if (this.isUi(e.sender) || !this.sessions.includes(e.sender.session)) return null;
    const frame = e.senderFrame;
    if (!frame || frame.isDestroyed()) return null;
    return loginOrigin(frame.url);
  }

  attach(): void {
    ipcMain.handle('jesta-pw:query', (e) => {
      const origin = this.originOf(e);
      const none = { logins: [], autofill: false, generate: false };
      if (!origin || !this.store.available()) return none;
      const autofill = this.settings.get('passwords.autofill');
      return {
        logins: autofill ? this.store.forOrigin(origin).map(({ id, username }) => ({ id, username })) : [],
        autofill,
        generate: this.settings.get('passwords.offerSave') && !this.route(e.sender)?.isPrivate,
      };
    });

    ipcMain.handle('jesta-pw:fill', (e, id: unknown) => {
      const origin = this.originOf(e);
      if (!origin || typeof id !== 'string' || !this.settings.get('passwords.autofill')) return null;
      const login = this.store.forOrigin(origin).find((l) => l.id === id);
      if (!login) return null;
      this.store.touch(login.id);
      return { username: login.username, password: this.store.reveal(login.id) ?? '' };
    });

    ipcMain.on('jesta-pw:submitted', (e, payload: unknown) => {
      const origin = this.originOf(e);
      if (!origin || !this.settings.get('passwords.offerSave') || !this.store.available()) return;
      const p = payload as { username?: unknown; password?: unknown } | null;
      if (!p || typeof p.password !== 'string' || !p.password || p.password.length > 1000) return;
      const username = typeof p.username === 'string' ? p.username.slice(0, 300) : '';
      if (this.store.isNever(origin)) return;
      // The tab's top-level page owns the prompt, even when the form was in an iframe.
      const tabWc = e.sender;
      const target = this.route(tabWc);
      if (!target || target.isPrivate || !target.tabId) return;
      const existing = this.store.find(origin, username);
      if (existing && this.store.reveal(existing.id) === p.password) return;
      this.pending.set(target.tabId, { origin, username, password: p.password, at: Date.now(), tabWc: tabWc.id });
      target.send({ tabId: target.tabId, origin, username, update: !!existing });
    });
  }

  respond(tabId: string, action: 'save' | 'never' | 'dismiss'): 'added' | 'updated' | 'same' | null {
    const p = this.pending.get(tabId);
    this.pending.delete(tabId);
    if (!p || Date.now() - p.at > 10 * 60_000) return null;
    if (action === 'never') this.store.setNever(p.origin, true);
    if (action !== 'save') return null;
    return this.store.save(p.origin, p.username, p.password);
  }
}
