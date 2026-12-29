// Bundles the Electron main process, preload script and worker threads with esbuild.
import { build, context } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

// The ad blocker's frame preload (cosmetic filtering) ships as-is next to JESTA's own preload.
mkdirSync('dist/preload', { recursive: true });
copyFileSync(createRequire(import.meta.url).resolve('@ghostery/adblocker-electron-preload'), 'dist/preload/adblock.cjs');

// Smart search runs ONNX Runtime's WebAssembly build in a worker; ship only the files it loads.
mkdirSync('dist/movies', { recursive: true });
copyFileSync('data/movies.json', 'dist/movies/catalog.json');
mkdirSync('dist/ml', { recursive: true });
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(`node_modules/onnxruntime-web/dist/${f}`, `dist/ml/${f}`);

const watch = process.argv.includes('--watch');
const common = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  sourcemap: true,
  // electron-updater stays a real dependency so electron-builder packs it with its own files.
  external: ['electron', 'electron-updater'],
  outExtension: { '.js': '.cjs' },
  logLevel: 'info',
  define: { 'process.env.JESTA_DEV': JSON.stringify(watch ? '1' : '') },
  alias: { '@shared': './src/shared' },
};

const configs = [
  { ...common, entryPoints: { index: 'src/main/index.ts' }, outdir: 'dist/main' },
  { ...common, entryPoints: { 'indexer-worker': 'src/main/workers/indexer-worker.ts' }, outdir: 'dist/main' },
  { ...common, entryPoints: { 'embed-worker': 'src/main/workers/embed-worker.ts' }, outdir: 'dist/main' },
  { ...common, entryPoints: { preload: 'src/preload/index.ts' }, outdir: 'dist/preload' },
  // Runs in web pages' isolated world (sandboxed): only `electron` may be required.
  { ...common, entryPoints: { web: 'src/preload/web.ts' }, outdir: 'dist/preload', sourcemap: false },
];

if (watch) {
  for (const c of configs) (await context(c)).watch();
} else {
  await Promise.all(configs.map((c) => build(c)));
}
