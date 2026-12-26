// Promise wrappers around the two workers.
export class Quran {
  constructor() {
    this.w = new Worker("quran-worker.js"); this.n = 0; this.wait = new Map();
    this.w.onmessage = ({ data: m }) => { const p = this.wait.get(m.id); this.wait.delete(m.id); m.error ? p[1](new Error(m.error)) : p[0](m.out); };
    this.w.onerror = (e) => { for (const p of this.wait.values()) p[1](new Error(e.message || "quran worker")); this.wait.clear(); };
  }
  call(fn, ...args) { return new Promise((a, b) => { const id = ++this.n; this.wait.set(id, [a, b]); this.w.postMessage({ id, fn, args }); }); }
  init() { return this.call("init"); }
  start(...a) { return this.call("start", ...a); }
  check(pred, ptr) { return this.call("check", pred, ptr); }
}
export class Engine {
  constructor(onState = () => {}) {
    this.w = new Worker("engine-worker.js"); this.n = 0; this.wait = new Map();
    this.w.onmessage = ({ data: m }) => {
      if (m.type === "ready") this.readyCb[0](m);
      else if (m.type === "segment") { this.wait.get(m.id)?.[0](m); this.wait.delete(m.id); }
      else if (m.type === "error") {
        const err = new Error(m.message);
        if (m.during === "init") this.readyCb[1](err);
        else if (m.id && this.wait.has(m.id)) { this.wait.get(m.id)[1](err); this.wait.delete(m.id); }
      } else onState(m);
    };
    this.w.onerror = (e) => { this.readyCb?.[1](new Error(e.message || "engine worker")); };
  }
  init(base) { return new Promise((a, b) => { this.readyCb = [a, b]; this.w.postMessage({ type: "init", base }); }); }
  feed(samples) { this.w.postMessage({ type: "feed", samples }); }
  end() { return new Promise((a, b) => { const id = ++this.n; this.wait.set(id, [a, b]); this.w.postMessage({ type: "end", id }); }); }
}
