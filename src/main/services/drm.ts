// Protected content (Widevine DRM), used by Netflix, Spotify, Disney+, Prime Video and others.
// JESTA ships castlabs' Electron build, which includes Chromium's component updater. On first
// use it downloads Google's Widevine module, exactly as Chrome does; it is kept up to date the
// same way. The "Play protected content" setting decides whether sites may use it at all.

import { components } from 'electron';

export interface DrmStatus { supported: boolean; state: 'off' | 'installing' | 'ready' | 'error'; version: string | null; error: string | null }

let state: DrmStatus['state'] = 'off';
let error: string | null = null;
let starting: Promise<void> | null = null;

const api = (): typeof components | null => (typeof components === 'object' && components ? components : null);

export function drmSupported(): boolean {
  return !!api()?.WIDEVINE_CDM_ID;
}

export function startDrm(onChange: () => void): Promise<void> {
  const c = api();
  if (!c || !c.WIDEVINE_CDM_ID) return Promise.resolve();
  if (starting) return starting;
  state = 'installing';
  error = null;
  onChange();
  starting = c
    .whenReady([c.WIDEVINE_CDM_ID])
    .then(() => {
      state = 'ready';
    })
    .catch((e: Error & { errors?: { errorCode?: number; message?: string }[] }) => {
      state = 'error';
      error = e.errors?.map((x) => x.message).filter(Boolean).join('; ') || e.message || 'The Widevine module could not be installed.';
      starting = null;
    })
    .finally(onChange);
  return starting;
}

export function drmStatus(): DrmStatus {
  const c = api();
  if (!c || !c.WIDEVINE_CDM_ID) return { supported: false, state: 'off', version: null, error: null };
  let version: string | null = null;
  try {
    version = c.status()[c.WIDEVINE_CDM_ID]?.version ?? null;
  } catch {
    /* not ready */
  }
  return { supported: true, state, version, error };
}
