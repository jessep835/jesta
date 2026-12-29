// Typed client for the preload bridge.

import type { Channel, EventName, Events, JestaApi, Req, Responses } from '@shared/ipc';

declare global {
  interface Window {
    jesta: JestaApi;
  }
}

export function invoke<C extends Channel>(channel: C, ...args: Req<C> extends void ? [] : [Req<C>]): Promise<Responses[C]> {
  return window.jesta.invoke(channel, ...args);
}

export function on<E extends EventName>(event: E, listener: (payload: Events[E]) => void): () => void {
  return window.jesta.on(event, listener);
}

export const isPrivateWindow = new URLSearchParams(location.search).get('private') === '1';
