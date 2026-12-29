// Runs in every frame of a web tab, in an isolated world the page's own scripts can't reach.
// Its only job is password help:
//  - when a login form is focused and JESTA has logins for this exact site, show a small
//    chooser; the password is fetched from the main process only after a real click on it,
//  - on sign-up forms, offer a strong generated password,
//  - when a form with a password is submitted, tell JESTA so it can offer to save it.
// The main process decides which site this frame belongs to from the frame itself, never
// from anything this script sends, so a page can't ask for another site's passwords.

import { ipcRenderer } from 'electron';

interface LoginHint { id: string; username: string }
interface QueryReply { logins: LoginHint[]; autofill: boolean; generate: boolean }

let state: QueryReply | null = null;
let querying = false;
let host: HTMLElement | null = null;
let lastSent = '';

const visible = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};
const passwordFields = () => [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')].filter((el) => !el.disabled && !el.readOnly && visible(el));
const isUserField = (node: Element): node is HTMLInputElement => {
  if (node.tagName !== 'INPUT') return false;
  const el = node as HTMLInputElement;
  return ['text', 'email', 'tel', ''].includes(el.type) && (/user|email|login|account|phone/i.test(`${el.name} ${el.id} ${el.autocomplete} ${el.placeholder} ${el.getAttribute('aria-label') ?? ''}`) || el.autocomplete === 'username');
};

/** The username input that goes with a password input: the closest text-like input before it. */
function usernameFor(pw: HTMLInputElement): HTMLInputElement | null {
  const scope = pw.form ?? document;
  const inputs = [...scope.querySelectorAll<HTMLInputElement>('input')].filter((el) => visible(el) || el.autocomplete === 'username');
  const i = inputs.indexOf(pw);
  const before = inputs.slice(0, i < 0 ? inputs.length : i).reverse();
  return before.find((el) => el.autocomplete === 'username') ?? before.find(isUserField) ?? before.find((el) => ['text', 'email'].includes(el.type)) ?? null;
}

const isNewPassword = (pw: HTMLInputElement) => pw.autocomplete === 'new-password' || (pw.form ? pw.form.querySelectorAll('input[type="password"]').length >= 2 : false) || /new|confirm|create|register|sign.?up/i.test(`${pw.name} ${pw.id}`);

function setValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  el.focus();
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function strongPassword(): string {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_.!@#'];
  const all = sets.join('');
  const pick = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  const chars = sets.map(pick);
  while (chars.length < 18) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function query(): Promise<QueryReply | null> {
  if (state || querying) return state;
  querying = true;
  try {
    state = (await ipcRenderer.invoke('jesta-pw:query')) as QueryReply;
  } catch {
    state = { logins: [], autofill: false, generate: false };
  } finally {
    querying = false;
  }
  return state;
}

function closeChooser() {
  host?.remove();
  host = null;
}

function openChooser(field: HTMLInputElement) {
  const pw = field.type === 'password' ? field : (field.form ?? document).querySelector<HTMLInputElement>('input[type="password"]');
  if (!pw || !state) return;
  const newPw = isNewPassword(pw);
  const items: { label: string; sub: string; run: () => Promise<void> }[] = [];
  if (state.autofill && !newPw) {
    for (const l of state.logins.slice(0, 6)) {
      items.push({
        label: l.username || '(no username)',
        sub: 'Saved in JESTA',
        run: async () => {
          const r = (await ipcRenderer.invoke('jesta-pw:fill', l.id)) as { username: string; password: string } | null;
          if (!r) return;
          const user = usernameFor(pw);
          if (user && r.username) setValue(user, r.username);
          setValue(pw, r.password);
        },
      });
    }
  }
  if (state.generate && newPw) {
    items.push({
      label: 'Use a strong password',
      sub: 'JESTA will offer to save it when you submit',
      run: async () => {
        const p = strongPassword();
        const scope = pw.form ?? document;
        for (const el of scope.querySelectorAll<HTMLInputElement>('input[type="password"]')) setValue(el, p);
      },
    });
  }
  if (!items.length) return;
  closeChooser();
  host = document.createElement('jesta-passwords');
  const root = host.attachShadow({ mode: 'closed' });
  const r = field.getBoundingClientRect();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  root.innerHTML = `<style>
    :host { all: initial; position: fixed; z-index: 2147483647; left: ${Math.round(r.left)}px; top: ${Math.round(r.bottom + 4)}px; }
    .box { min-width: ${Math.max(220, Math.round(r.width))}px; max-width: 360px; background: ${dark ? '#1d1f24' : '#fff'}; color: ${dark ? '#e8e9ec' : '#1b1c1f'}; border: 1px solid ${dark ? '#34363d' : '#d9dbe0'}; border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.28); padding: 4px; font: 13px/1.3 "Segoe UI", system-ui, sans-serif; }
    button { all: unset; box-sizing: border-box; display: flex; flex-direction: column; width: 100%; padding: 7px 10px; border-radius: 7px; cursor: pointer; }
    button:hover, button:focus-visible { background: ${dark ? '#2a2c33' : '#f0f1f4'}; }
    small { opacity: .6; font-size: 11px; }
    .head { padding: 6px 10px 4px; font-size: 11px; opacity: .55; letter-spacing: .02em; }
  </style><div class="box" role="listbox"><div class="head">JESTA Passwords</div></div>`;
  const box = root.querySelector('.box')!;
  for (const it of items) {
    const b = document.createElement('button');
    b.setAttribute('role', 'option');
    const strong = document.createElement('span');
    strong.textContent = it.label;
    const small = document.createElement('small');
    small.textContent = it.sub;
    b.append(strong, small);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      // Only a real click from the user fills anything in.
      if (!e.isTrusted) return;
      closeChooser();
      void it.run();
    });
    box.append(b);
  }
  document.documentElement.append(host);
}

function report(scope: ParentNode) {
  const pw = [...scope.querySelectorAll<HTMLInputElement>('input[type="password"]')].find((el) => el.value);
  if (!pw) return;
  const username = usernameFor(pw)?.value.trim() ?? '';
  const key = `${username}\n${pw.value}`;
  if (key === lastSent) return;
  lastSent = key;
  ipcRenderer.send('jesta-pw:submitted', { username: username.slice(0, 300), password: pw.value.slice(0, 1000) });
}

const isInput = (t: EventTarget | null): t is HTMLInputElement => !!t && (t as Element).tagName === 'INPUT';

function start() {
  // Listen on the window, not the document: this script can run before the page's real
  // document exists, and listeners on that early document would be lost.
  window.addEventListener('focusin', async (e) => {
    const t = e.target;
    if (!isInput(t) || !e.isTrusted) return;
    if (t.type !== 'password' && !(isUserField(t) && (t.form ?? document).querySelector('input[type="password"]'))) return;
    if (await query()) openChooser(t);
  }, true);
  window.addEventListener('mousedown', (e) => {
    if (host && e.target !== host) closeChooser();
  }, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeChooser();
    if (e.key === 'Enter' && isInput(e.target) && e.isTrusted) report(e.target.form ?? document);
  }, true);
  window.addEventListener('scroll', closeChooser, true);
  window.addEventListener('submit', (e) => {
    if ((e.target as Element | null)?.tagName === 'FORM') report(e.target as HTMLFormElement);
  }, true);
  // Sites that sign in with JavaScript instead of a form submit: watch clicks on buttons near a password.
  window.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const btn = (e.target as Element | null)?.closest?.('button, input[type="submit"], [role="button"]');
    if (!btn || !passwordFields().length) return;
    report((btn as HTMLButtonElement).form ?? document);
  }, true);
  window.addEventListener('pagehide', () => report(document));
}

if (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.hostname.endsWith('.localhost')) start();
