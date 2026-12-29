import { randomBytes } from 'node:crypto';

/** Short URL-safe random identifier, matching the IPC `id()` schema. */
export function newId(prefix = ''): string {
  return prefix + randomBytes(9).toString('base64url');
}
