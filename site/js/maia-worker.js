importScripts('../vendor/ort/ort.wasm.min.js');
ort.env.wasm.wasmPaths = new URL('../vendor/ort/', self.location.href).href;
ort.env.wasm.numThreads = 1;

// The model is stored in two parts: Cloudflare Pages takes 25 MB per file at most.
async function model() {
  const parts = await Promise.all([0, 1].map(async i => {
    const r = await fetch(new URL(`../vendor/maia/maia3.onnx.${i}`, self.location.href));
    if (!r.ok) throw new Error('The opponent could not be downloaded.');
    return new Uint8Array(await r.arrayBuffer());
  }));
  const whole = new Uint8Array(parts[0].length + parts[1].length);
  whole.set(parts[0]);
  whole.set(parts[1], parts[0].length);
  return whole;
}
let session = null;

onmessage = async ({ data }) => {
  try {
    session ??= model().then(bytes => ort.InferenceSession.create(bytes));
    const out = await (await session).run({
      tokens: new ort.Tensor('float32', data.tokens, [1, 64, 12]),
      elo_self: new ort.Tensor('float32', Float32Array.of(data.rating), [1]),
      elo_oppo: new ort.Tensor('float32', Float32Array.of(data.against), [1]),
    });
    postMessage({ id: data.id, logits: out.logits_move.data });
  } catch (e) {
    session = null;
    postMessage({ id: data.id, error: String(e.message ?? e) });
  }
};
