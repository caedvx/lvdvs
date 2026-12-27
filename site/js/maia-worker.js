importScripts('../vendor/ort/ort.wasm.min.js');
ort.env.wasm.wasmPaths = new URL('../vendor/ort/', self.location.href).href;
ort.env.wasm.numThreads = 1;

// The model is stored in two parts: Cloudflare Pages takes 25 MB per file at most.
// It is kept on the device after the first download. Raise the number in STORE when the model changes.
const STORE = 'lvdvs-maia-1', SIZES = [24000000, 21683801], QUIET = 30000;
const got = [0, 0];
let told = 0;
function progress(i, bytes) {
  got[i] = bytes;
  const part = Math.min(1, (got[0] + got[1]) / (SIZES[0] + SIZES[1]));
  if (part === 1 || Date.now() - told > 150) { told = Date.now(); postMessage({ part }); }
}

async function part(i) {
  const url = new URL(`../vendor/maia/maia3.onnx.${i}`, self.location.href).href;
  const store = await caches.open(STORE).catch(() => null);
  const kept = await store?.match(url).then(r => r?.arrayBuffer()).catch(() => null);
  if (kept?.byteLength === SIZES[i]) { progress(i, SIZES[i]); return new Uint8Array(kept); }

  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), QUIET);
  try {
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok) throw 0;
    const bytes = new Uint8Array(SIZES[i]), reader = r.body.getReader();
    let at = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), QUIET);
      bytes.set(value, at);
      at += value.length;
      progress(i, at);
    }
    if (at !== SIZES[i]) throw 0;
    await store?.put(url, new Response(bytes)).catch(() => {});
    return bytes;
  } catch {
    throw new Error('The opponent could not be downloaded. Check your connection.');
  } finally { clearTimeout(timer); }
}

async function model() {
  got.fill(0);
  const parts = await Promise.all([part(0), part(1)]);
  const whole = new Uint8Array(SIZES[0] + SIZES[1]);
  whole.set(parts[0]);
  whole.set(parts[1], SIZES[0]);
  return whole;
}

let session = null;
const start = () => (session ??= model().then(bytes => ort.InferenceSession.create(bytes)).then(s => { postMessage({ ready: true }); return s; }, e => { session = null; postMessage({ failed: true }); throw e; }));

onmessage = async ({ data }) => {
  if (data.load) return void start().catch(() => {});
  try {
    const out = await (await start()).run({
      tokens: new ort.Tensor('float32', data.tokens, [1, 64, 12]),
      elo_self: new ort.Tensor('float32', Float32Array.of(data.rating), [1]),
      elo_oppo: new ort.Tensor('float32', Float32Array.of(data.against), [1]),
    });
    postMessage({ id: data.id, logits: out.logits_move.data });
  } catch (e) {
    postMessage({ id: data.id, error: String(e.message ?? e) });
  }
};
