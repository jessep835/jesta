// Bundles the Electron main process, preload script and worker threads with esbuild.
import { build, context } from 'esbuild';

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
  { ...common, entryPoints: { preload: 'src/preload/index.ts' }, outdir: 'dist/preload' },
];

if (watch) {
  for (const c of configs) (await context(c)).watch();
} else {
  await Promise.all(configs.map((c) => build(c)));
}
