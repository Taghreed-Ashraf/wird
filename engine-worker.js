// Speech engine (Web Worker). Streaming loop adapted from the Quran Muaalem
// web demo by obadx (QML 1.0, see LICENSE-QML.txt). Changes: runs in a worker,
// keeps per-frame probabilities, one recognizer per breath/pause segment.
const CORE_URL = "https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/+esm";
const WASM_URL = new URL("./vendor/litert/", self.location.href).href;
const PROC = "fastconformer_streaming_processor_f32.tflite";
const ASR = "fastconformer_streaming_int8.tflite";
const SIZES = { [PROC]: 1187284, [ASR]: 120192384 };
const MODEL_CACHE = "wird-model-v2";
const HOP = 160, FRONT_PAD = 120, PC = 8560, PO = 240, PS = 8680, PF = 55;
const FIRST = 49, CHUNK = 52, OVER = 5, MF = 57, WARM = 8, EF = 13;
const PH_HEAD = 4, HEADS = 11, V = 44;
let core, processor, model, cacheDetails, threads = 1;

// The model is fetched in small pieces. Each finished piece is stored at once, so a
// dropped connection or a closed app continues from there instead of restarting.
const PIECE = 4 * 1024 * 1024, TRIES = 8, STALL_MS = 25000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPiece(url, from, to, onBytes) {
  const ctl = new AbortController(), want = to - from;
  let timer; const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), STALL_MS); };
  let got = 0;
  try {
    alive();
    const resp = await fetch(url, { headers: { Range: `bytes=${from}-${to - 1}` }, signal: ctl.signal, cache: "no-store" });
    if (resp.status !== 206 && !(resp.status === 200 && from === 0)) throw new Error("HTTP " + resp.status);
    const out = new Uint8Array(want), reader = resp.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      const part = value.subarray(0, want - got);
      out.set(part, got); got += part.length; onBytes(part.length);
      if (got === want) { reader.cancel().catch(() => {}); break; }
    }
    if (got !== want) throw new Error("connection dropped");
    return out;
  } catch (e) { onBytes(-got); throw e; } finally { clearTimeout(timer); }
}

async function getBytes(base, file, onProgress) {
  const url = base + file, size = SIZES[file], n = Math.ceil(size / PIECE);
  let cache = null;
  try { cache = await caches.open(MODEL_CACHE); } catch {}
  const bytes = new Uint8Array(size), key = (i) => `${url}?piece=${i}`, todo = [];
  let have = 0;
  for (let i = 0; i < n; i++) {
    const from = i * PIECE, to = Math.min(size, from + PIECE);
    const hit = cache && (await cache.match(key(i)));
    const b = hit && new Uint8Array(await hit.arrayBuffer());
    if (b && b.length === to - from) { bytes.set(b, from); have += b.length; } else todo.push([i, from, to]);
  }
  const report = (d) => { have += d; onProgress(have, size); };
  if (todo.length) report(0);
  let failed = null;
  const lane = async () => {
    while (todo.length && !failed) {
      const [i, from, to] = todo.shift();
      for (let t = 1; ; t++) {
        try {
          const b = await fetchPiece(url, from, to, report);
          bytes.set(b, from);
          if (cache) await cache.put(key(i), new Response(b)).catch((e) => console.warn("piece not stored", e));
          break;
        } catch (e) {
          if (t >= TRIES || failed) { failed = failed || e; return; }
          await sleep(Math.min(10000, 600 * 2 ** (t - 1)));
        }
      }
    }
  };
  await Promise.all([lane(), lane()]);
  if (failed) throw new Error("download: " + failed.message);
  return bytes;
}

// Inside a worker the runtime cannot find its own files, so point it at them.
const runtimeAt = () => {
  self.Module = { locateFile: (f) => WASM_URL + f };
};

async function init(base) {
  core = await import(CORE_URL);
  let mt = false;
  if (self.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined") {
    try { mt = (await core.supportsFeature("threads")) && (await core.supportsFeature("relaxedSimd")); } catch {}
  }
  if (mt) {
    runtimeAt();
    try { await core.loadLiteRt(WASM_URL, { threads: true }); }
    catch (e) { console.warn("threads failed", e); mt = false; }
  }
  if (!mt) {
    runtimeAt();
    await core.loadLiteRt(WASM_URL, { threads: false });
  }
  threads = mt ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 1)) : 1;
  const compile = (bytes, n) => core.loadAndCompile(bytes, { accelerator: "wasm", cpuOptions: { numThreads: n } });
  processor = await compile(await getBytes(base, PROC, () => {}), 1);
  const bytes = await getBytes(base, ASR, (got, total) => postMessage({ type: "progress", got, total }));
  postMessage({ type: "compiling" });
  try { model = await compile(bytes, threads); }
  catch (e) { if (threads === 1) throw e; threads = 1; model = await compile(bytes, 1); }
  cacheDetails = model.getInputDetails().slice(1);
  await transcribe(new Float32Array(16000)); // warm up
  return { threads };
}

const newCaches = () => cacheDetails.map((d) => {
  const n = d.shape.reduce((a, b) => a * b, 1);
  return new core.Tensor(d.dtype === "int32" ? new Int32Array(n) : new Float32Array(n), Array.from(d.shape));
});

class Recognizer {
  constructor() {
    this.audio = new Float32Array(16000 * 20); this.n = 0;
    this.chunks = 0; this.mel = []; this.step = 0; this.frames = [];
    this.caches = newCaches();
  }
  append(s) {
    if (this.n + s.length > this.audio.length) {
      const g = new Float32Array(Math.max(this.audio.length * 2, this.n + s.length));
      g.set(this.audio.subarray(0, this.n)); this.audio = g;
    }
    this.audio.set(s, this.n); this.n += s.length;
  }
  offset() { return this.step === 0 ? 0 : FIRST - OVER + CHUNK * (this.step - 1); }
  async feed(s) {
    this.append(s);
    while (this.n > this.chunks * (PC - PO) + PC) await this.melChunk(false);
    while (this.offset() + (this.step === 0 ? FIRST : MF) <= this.mel.length) await this.asrStep();
  }
  async finish() {
    const iters = Math.max(1, Math.floor((this.n - PC) / (PC - PO)) + 2);
    while (this.chunks < iters) await this.melChunk(true);
    const total = Math.floor((this.n + FRONT_PAD) / HOP) + 1;
    if (this.mel.length > total) this.mel.length = total;
    while (this.offset() < this.mel.length) await this.asrStep();
    this.dispose();
    const valid = Math.min(this.frames.length, Math.floor((Math.floor(total / 2) + 1) / 2) + 1);
    const logp = new Float32Array(valid * V);
    for (let t = 0; t < valid; t++) logp.set(this.frames[t], t * V);
    return { T: valid, logp };
  }
  dispose() { if (this.caches) this.caches.forEach((t) => t.delete()); this.caches = null; }
  async melChunk(last) {
    const start = this.chunks * (PC - PO), avail = Math.min(PC, this.n - start);
    const input = new Float32Array(PS);
    if (avail > 0) input.set(this.audio.subarray(start, start + avail), FRONT_PAD);
    const a = new core.Tensor(input, [1, PS]), l = new core.Tensor(new Int32Array([PS]), [1]);
    let outs;
    try { outs = await processor.run([a, l]); } finally { a.delete(); l.delete(); }
    const data = await outs[0].data();
    const first = this.chunks === 0, final = last && start + PC >= this.n;
    for (let t = first ? 0 : 2; t < (!first && final ? PF : PF - 1); t++) {
      const f = new Float32Array(80);
      for (let b = 0; b < 80; b++) f[b] = data[b * PF + t];
      this.mel.push(f);
    }
    outs.forEach((o) => o.delete());
    this.chunks++;
  }
  async asrStep() {
    const off = this.offset(), warm = this.step === 0 ? WARM : 0;
    const mel = new Float32Array(80 * MF);
    for (let t = warm; t < MF; t++) {
      const f = this.mel[off + t - warm];
      if (f) for (let b = 0; b < 80; b++) mel[b * MF + t] = f[b];
    }
    const m = new core.Tensor(mel, [1, 80, MF]), old = this.caches;
    let outs;
    try { outs = await model.run([m, ...old]); } finally { m.delete(); old.forEach((c) => c.delete()); }
    const lg = await outs[PH_HEAD].data();
    for (let t = 0; t < EF; t++) {
      const row = new Float32Array(V);
      let mx = -Infinity, sum = 0;
      for (let v = 0; v < V; v++) mx = Math.max(mx, lg[t * V + v]);
      for (let v = 0; v < V; v++) sum += Math.exp(lg[t * V + v] - mx);
      const ls = Math.log(sum) + mx;
      for (let v = 0; v < V; v++) row[v] = lg[t * V + v] - ls;
      this.frames.push(row);
    }
    for (let i = 0; i <= HEADS; i++) outs[i].delete();
    this.caches = outs.slice(HEADS + 1, HEADS + 4);
    this.step++;
  }
}

async function transcribe(wav) { const r = new Recognizer(); await r.feed(wav); return r.finish(); }

// The threaded runtime starts its helper threads by re-running THIS script
// under the name "em-pthread"; those copies must only load the runtime.
if (self.name === "em-pthread") {
  importScripts(WASM_URL + "litert_wasm_threaded_internal.js");
} else {
  let cur = null, queue = Promise.resolve();
  onmessage = ({ data: m }) => {
    queue = queue.then(async () => {
      if (m.type === "init") postMessage({ type: "ready", ...(await init(m.base)) });
      else if (m.type === "feed") { cur = cur || new Recognizer(); await cur.feed(m.samples); }
      else if (m.type === "end") {
        const r = cur; cur = null;
        const out = r ? await r.finish() : { T: 0, logp: new Float32Array(0) };
        postMessage({ type: "segment", id: m.id, ...out }, [out.logp.buffer]);
      } else if (m.type === "cancel") { if (cur) cur.dispose(); cur = null; }
    }).catch((e) => { cur = null; postMessage({ type: "error", during: m.type, id: m.id, message: String((e && e.message) || e) }); });
  };
}
