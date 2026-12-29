// Worker thread: turns text into 384-number "meaning" vectors with all-MiniLM-L6-v2, running on
// ONNX Runtime's WebAssembly engine. Everything stays on this PC.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { WordPiece } from '../ml/wordpiece';

interface Init { ortDir: string; modelPath: string; vocabPath: string }
export type EmbedRequest = { id: number; texts: string[] };
export type EmbedReply = { id: number; vectors?: Float32Array[]; error?: string };

type Ort = typeof import('onnxruntime-web');
const init = workerData as Init;
let ready: Promise<{ ort: Ort; session: import('onnxruntime-web').InferenceSession; wp: WordPiece }> | null = null;

function load() {
  if (ready) return ready;
  ready = (async () => {
    const dir = pathToFileURL(init.ortDir + '/').href;
    const ort = (await import(/* @vite-ignore */ `${dir}ort.wasm.min.mjs`)) as Ort;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = dir;
    const session = await ort.InferenceSession.create(readFileSync(init.modelPath), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { ort, session, wp: new WordPiece(readFileSync(init.vocabPath, 'utf8')) };
  })();
  return ready;
}

async function embed(texts: string[]): Promise<Float32Array[]> {
  const { ort, session, wp } = await load();
  const out: Float32Array[] = [];
  for (const text of texts) {
    const { ids, mask } = wp.encode(text, 128);
    const t = (a: number[]) => new ort.Tensor('int64', BigInt64Array.from(a, (x) => BigInt(x)), [1, a.length]);
    const res = await session.run({ input_ids: t(ids), attention_mask: t(mask), token_type_ids: t(ids.map(() => 0)) });
    const h = res[session.outputNames[0]];
    const [, n, d] = h.dims as number[];
    const data = h.data as Float32Array;
    const v = new Float32Array(d);
    for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) v[j] += data[i * d + j];
    let norm = 0;
    for (let j = 0; j < d; j++) norm += v[j] * v[j];
    norm = Math.sqrt(norm) || 1;
    for (let j = 0; j < d; j++) v[j] /= norm;
    out.push(v);
  }
  return out;
}

parentPort?.on('message', async (m: EmbedRequest) => {
  try {
    const vectors = await embed(m.texts);
    parentPort!.postMessage({ id: m.id, vectors } satisfies EmbedReply, vectors.map((v) => v.buffer as ArrayBuffer));
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: (e as Error).message } satisfies EmbedReply);
  }
});
