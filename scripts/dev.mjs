// Development runner: Vite dev server + esbuild watch + Electron.
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electronPath from 'electron';

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls.local[0];
const builder = spawn(process.execPath, ['scripts/build-electron.mjs', '--watch'], { stdio: 'inherit' });
await new Promise((r) => setTimeout(r, 1500));
const app = spawn(electronPath, ['.'], { stdio: 'inherit', env: { ...process.env, JESTA_RENDERER_URL: url } });
app.on('exit', async () => { builder.kill(); await server.close(); process.exit(0); });
