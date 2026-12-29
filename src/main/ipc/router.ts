// Typed, validated IPC router. Every handler:
//  1. verifies the sender is a JESTA UI WebContents (never a website tab),
//  2. verifies the sending frame is the top-level JESTA UI document,
//  3. validates the payload against the channel's schema,
// before any privileged code runs.

import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { requests, type Channel, type Req, type Responses } from '../../shared/ipc';
import { ValidationError } from '../../shared/validate';

export interface HandlerContext { sender: WebContents; event: IpcMainInvokeEvent }
export type Handler<C extends Channel> = (req: Req<C>, ctx: HandlerContext) => Responses[C] | Promise<Responses[C]>;

export class IpcRouter {
  private uiContents = new Set<number>();
  private registered = new Set<string>();

  constructor(private isTrustedUrl: (url: string) => boolean) {}

  trust(wc: WebContents): void {
    this.uiContents.add(wc.id);
    wc.once('destroyed', () => this.uiContents.delete(wc.id));
  }

  isUi(wc: WebContents): boolean {
    return this.uiContents.has(wc.id);
  }

  handle<C extends Channel>(channel: C, handler: Handler<C>): void {
    if (this.registered.has(channel)) throw new Error(`Duplicate IPC handler for ${channel}`);
    this.registered.add(channel);
    const schema = requests[channel];
    ipcMain.handle(channel, async (event, payload: unknown) => {
      if (!this.uiContents.has(event.sender.id)) throw new Error('IPC rejected: untrusted sender');
      const frame = event.senderFrame;
      if (!frame || frame.parent !== null || !this.isTrustedUrl(frame.url)) throw new Error('IPC rejected: untrusted frame');
      let req: Req<C>;
      try {
        req = schema.parse(payload) as Req<C>;
      } catch (e) {
        if (e instanceof ValidationError) throw new Error(`Invalid request for ${channel}: ${e.message}`);
        throw e;
      }
      return handler(req, { sender: event.sender, event });
    });
  }

  /** Channels that exist in the contract but have no handler (checked at startup). */
  missing(): string[] {
    return (Object.keys(requests) as Channel[]).filter((c) => !this.registered.has(c));
  }
}
