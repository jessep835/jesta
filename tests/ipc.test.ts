import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError, id, rowId, v } from '../src/shared/validate';
import { channels, eventNames, requests } from '../src/shared/ipc';

// Capture handlers registered on ipcMain so the router can be exercised without Electron.
const handlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (ch: string, fn: (event: unknown, payload: unknown) => Promise<unknown>) => handlers.set(ch, fn) },
}));

describe('schema primitives', () => {
  it('validates strings, numbers and enums', () => {
    expect(v.string({ max: 3 }).parse('abc')).toBe('abc');
    expect(() => v.string({ max: 3 }).parse('abcd')).toThrow(ValidationError);
    expect(() => v.string().parse(5)).toThrow(ValidationError);
    expect(() => v.number({ int: true }).parse(1.5)).toThrow(ValidationError);
    expect(() => v.number().parse(Number.NaN)).toThrow(ValidationError);
    expect(v.enum(['a', 'b'] as const).parse('a')).toBe('a');
    expect(() => v.enum(['a', 'b'] as const).parse('c')).toThrow(ValidationError);
  });
  it('rejects unexpected object keys and missing required keys', () => {
    const s = v.object({ a: v.string(), b: v.optional(v.number()) });
    expect(s.parse({ a: 'x' })).toEqual({ a: 'x' });
    expect(() => s.parse({ a: 'x', evil: 1 })).toThrow(/evil/);
    expect(() => s.parse({})).toThrow(ValidationError);
    expect(() => s.parse(null)).toThrow(ValidationError);
  });
  it('bounds arrays and ids', () => {
    expect(() => v.array(v.number(), { max: 2 }).parse([1, 2, 3])).toThrow(ValidationError);
    expect(id().parse('t_abc-123')).toBe('t_abc-123');
    expect(() => id().parse('../etc')).toThrow(ValidationError);
    expect(() => id().parse('x'.repeat(65))).toThrow(ValidationError);
    expect(() => rowId().parse(0)).toThrow(ValidationError);
  });
});

describe('IPC contract', () => {
  it('every channel has a schema and channel names are namespaced', () => {
    expect(channels.length).toBeGreaterThan(100);
    for (const c of channels) expect(c).toMatch(/^[a-z]+:[a-zA-Z]+$/);
    expect(new Set(eventNames).size).toBe(eventNames.length);
  });
  it('validates representative requests', () => {
    expect(requests['tabs:navigate'].parse({ input: 'example.com' })).toEqual({ input: 'example.com' });
    expect(() => requests['tabs:navigate'].parse({ input: 'x', script: 'alert(1)' })).toThrow();
    expect(() => requests['tabs:command'].parse({ command: 'executeJavaScript' })).toThrow();
    expect(() => requests['library:open'].parse({ itemId: '1; DROP TABLE items' })).toThrow();
    expect(() => requests['library:addRoot'].parse({ path: 'C:\\x', kind: 'everything' })).toThrow();
    expect(() => requests['settings:set'].parse({ key: 'a'.repeat(65), value: 1 })).toThrow();
    expect(requests['app:info'].parse(undefined)).toBeUndefined();
  });
  it('limits JSON depth for free-form values', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 40; i++) deep = { a: deep };
    expect(() => requests['settings:set'].parse({ key: 'x', value: deep })).toThrow();
  });
});

describe('IpcRouter', () => {
  beforeEach(() => handlers.clear());
  const trustedUrl = 'file:///app/dist/renderer/index.html';
  const makeEvent = (senderId: number, url = trustedUrl, parent: unknown = null) => ({ sender: { id: senderId }, senderFrame: { url, parent } });

  it('accepts trusted senders with valid input and rejects everything else', async () => {
    const { IpcRouter } = await import('../src/main/ipc/router');
    const router = new IpcRouter((u) => u === trustedUrl);
    const wc = { id: 7, once: vi.fn() };
    router.trust(wc as never);
    const seen: unknown[] = [];
    router.handle('library:open', (req) => {
      seen.push(req);
      return true;
    });
    const fn = handlers.get('library:open')!;

    await expect(fn(makeEvent(7), { itemId: 3 })).resolves.toBe(true);
    expect(seen).toEqual([{ itemId: 3 }]);
    await expect(fn(makeEvent(8), { itemId: 3 })).rejects.toThrow(/untrusted sender/);
    await expect(fn(makeEvent(7, 'https://evil.example/'), { itemId: 3 })).rejects.toThrow(/untrusted frame/);
    await expect(fn(makeEvent(7, trustedUrl, {}), { itemId: 3 })).rejects.toThrow(/untrusted frame/);
    await expect(fn(makeEvent(7), { itemId: 'x' })).rejects.toThrow(/Invalid request/);
    expect(seen.length).toBe(1);
  });

  it('refuses duplicate handlers and reports missing ones', async () => {
    const { IpcRouter } = await import('../src/main/ipc/router');
    const router = new IpcRouter(() => true);
    router.handle('app:info', () => ({}) as never);
    expect(() => router.handle('app:info', () => ({}) as never)).toThrow(/Duplicate/);
    expect(router.missing()).not.toContain('app:info');
    expect(router.missing()).toContain('tabs:create');
  });
});
