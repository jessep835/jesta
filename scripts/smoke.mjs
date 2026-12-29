// Smoke test: starts the built app on a throwaway profile, opens every screen and every
// Settings section, and fails if any of them throws or leaves the window blank.
//   npm run build && node scripts/smoke.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('electron');
const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), 'jesta-smoke-'));
const app = spawn(electron, ['.', `--remote-debugging-port=${port}`], { env: { ...process.env, JESTA_USER_DATA: profile }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.includes('renderer/index.html'));
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error('JESTA did not start');
}

const ws = new WebSocket(await connect());
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const run = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'script error');
  return r.result?.result?.value;
};
await send('Runtime.enable');

const check = async (label) => {
  await sleep(450);
  const blank = await run(`return !document.getElementById('root')?.children.length`);
  const fresh = errors.splice(0);
  // Network failures for remote content are expected offline; anything else is a bug.
  const real = fresh.filter((e) => !/net::|Failed to load resource|ERR_/.test(String(e)));
  if (blank || real.length) {
    failed = true;
    console.log(`FAIL ${label}${blank ? ' (blank window)' : ''}`);
    for (const e of real) console.log('   ', String(e).split('\n')[0]);
  } else console.log(`ok   ${label}`);
};

try {
  await run(`for (let i = 0; i < 40 && !window.jesta; i++) await new Promise((r) => setTimeout(r, 250)); await window.jesta.invoke('settings:set', { key: 'firstRun.completed', value: false }); return true`);
  await sleep(1500);
  await check('first run');
  for (let step = 2; step <= 5; step++) {
    const title = await run(`const b = [...document.querySelectorAll('.fr-foot button')].pop(); if (!b || /Start using/.test(b.innerText)) return null; b.click(); await new Promise((r) => setTimeout(r, 400)); return document.querySelector('.fr-body h2')?.innerText ?? ''`);
    if (title === null) break;
    await check(`first run step ${step}: ${title}`);
  }
  await run(`await window.jesta.invoke('settings:set', { key: 'firstRun.completed', value: true }); return true`);
  await sleep(800);
  const surfaces = ['Home', 'Browser', 'Library', 'Games', 'Movies', 'Media', 'Workspaces', 'Downloads', 'History', 'Bookmarks', 'Settings'];
  for (const s of surfaces) {
    await run(`const b = [...document.querySelectorAll('nav button, nav a, aside button')].find((x) => x.innerText.trim() === ${JSON.stringify(s)}); if (!b) throw new Error('no nav item ${s}'); b.click(); return true`);
    await check(`screen: ${s}`);
    if (s === 'Settings') {
      const n = await run(`return document.querySelectorAll('.set-nav-item').length`);
      for (let i = 0; i < n; i++) {
        const name = await run(`const b = document.querySelectorAll('.set-nav-item')[${i}]; b.click(); return b.innerText.trim()`);
        await check(`settings: ${name}`);
      }
    }
    if (s === 'Media') {
      const n = await run(`return document.querySelectorAll('.media-nav-item').length`);
      for (let i = 0; i < n; i++) {
        const name = await run(`const b = document.querySelectorAll('.media-nav-item')[${i}]; b.click(); return b.innerText.trim()`);
        await check(`media: ${name}`);
      }
    }
  }
  await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })); return true`);
  await check('command palette');
} catch (e) {
  failed = true;
  console.log('FAIL', e.message);
} finally {
  ws.close();
  app.kill();
  await sleep(1000);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* profile still locked; the OS cleans temp */
  }
}
console.log(failed ? '\nSmoke test FAILED' : '\nSmoke test passed');
process.exit(failed ? 1 : 0);
