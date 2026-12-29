// Renders the JESTA mark to build/icon.png (512px) and build/icon.ico (16–256px, PNG-compressed entries).
// Run with: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const { writeFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none">
  <rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="#1c1d21" stroke="#34363c" stroke-width="0.6"/>
  <path d="M14.25 6.25v7.25a3.75 3.75 0 0 1-7.5 0" stroke="#E2A55B" stroke-width="2.3" stroke-linecap="round"/>
  <rect x="16.6" y="5.1" width="2.6" height="2.6" rx="0.7" fill="#EDEBE7"/>
</svg>`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const out = join(__dirname, '..', 'build');
  mkdirSync(out, { recursive: true });
  const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
  const pngs = {};
  const w = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  const htmlPath = join(app.getPath('temp'), 'jesta-icon.html');
  writeFileSync(htmlPath, `<html><body style="margin:0;background:transparent;overflow:hidden">${svg(512)}</body></html>`);
  await w.loadFile(htmlPath);
  await new Promise((r) => setTimeout(r, 300));
  const big = await w.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  w.destroy();
  for (const size of sizes) pngs[size] = (size === 512 ? big : big.resize({ width: size, height: size, quality: 'best' })).toPNG();
  writeFileSync(join(out, 'icon.png'), pngs[512]);
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(icoSizes.length, 4);
  const entries = [];
  let offset = 6 + 16 * icoSizes.length;
  for (const s of icoSizes) {
    const e = Buffer.alloc(16);
    e.writeUInt8(s >= 256 ? 0 : s, 0);
    e.writeUInt8(s >= 256 ? 0 : s, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[s].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += pngs[s].length;
    entries.push(e);
  }
  writeFileSync(join(out, 'icon.ico'), Buffer.concat([header, ...entries, ...icoSizes.map((s) => pngs[s])]));
  console.log('icon written', pngs[512].length, 'bytes');
  app.quit();
});
