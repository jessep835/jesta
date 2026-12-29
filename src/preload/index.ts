// Preload: exposes a minimal, explicitly enumerated API to the JESTA UI.
// No Node.js or Electron objects cross the bridge — only `invoke` for declared channels
// and `on` for declared events. Payloads are validated again in the main process.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { channels, eventNames, type Channel, type EventName, type JestaApi } from '../shared/ipc';

const allowedChannels = new Set<string>(channels);
const allowedEvents = new Set<string>(eventNames);

const api: JestaApi = {
  invoke(channel: Channel, ...args: unknown[]) {
    if (!allowedChannels.has(channel)) return Promise.reject(new Error(`Unknown channel ${channel}`));
    return ipcRenderer.invoke(channel, args[0]);
  },
  on(event: EventName, listener: (payload: never) => void) {
    if (!allowedEvents.has(event)) throw new Error(`Unknown event ${event}`);
    const wrapped = (_e: IpcRendererEvent, payload: unknown) => listener(payload as never);
    ipcRenderer.on(event, wrapped);
    return () => ipcRenderer.removeListener(event, wrapped);
  },
  platform: process.platform,
} as JestaApi;

contextBridge.exposeInMainWorld('jesta', api);
