// Audio -> pause segments -> phonemes -> comparison -> confidence.
import { V, greedy, ctcScore } from "./ctc.js";

/** Splits live audio at pauses, because the correct ending of a word depends on stopping. */
export class PauseSplitter {
  constructor(onAudio, onCut) {
    this.onAudio = onAudio; this.onCut = onCut;
    this.rest = new Float32Array(0); this.floor = 0.004; this.level = 0.03;
    this.quiet = 0; this.speech = 0; this.open = false; this.pre = [];
  }
  push(x) {
    const H = 320; // 20 ms
    const b = new Float32Array(this.rest.length + x.length); b.set(this.rest); b.set(x, this.rest.length);
    let i = 0;
    for (; i + H <= b.length; i += H) this.hop(b.slice(i, i + H));
    this.rest = b.slice(i);
  }
  hop(h) {
    let e = 0; for (const v of h) e += v * v; const rms = Math.sqrt(e / h.length);
    this.floor = rms < this.floor ? this.floor * 0.8 + rms * 0.2 : Math.min(this.floor * 1.002 + 1e-7, 0.02);
    const loud = rms > Math.max(0.0025, this.floor * 2.2, this.level * 0.07);
    if (loud) this.level = Math.max(this.level * 0.998, rms);
    if (!this.open) {
      this.pre.push(h); if (this.pre.length > 15) this.pre.shift();
      this.speech = loud ? this.speech + 1 : 0;
      if (this.speech >= 3) { this.open = true; this.quiet = 0; this.pre.forEach((p) => this.onAudio(p)); this.pre = []; }
      return;
    }
    this.onAudio(h);
    this.quiet = loud ? 0 : this.quiet + 1;
    if (this.quiet >= 20) this.cut(); // 400 ms
  }
  cut() { if (this.open) { this.open = false; this.speech = 0; this.pre = []; this.onCut(); } }
  flush() { this.cut(); }
}

// Thresholds on the log-likelihood ratio (heard vs. correct), measured on 159
// teacher-labelled learner recordings (one verse) and expert recitations.
export function judge(e, llr) {
  const madd = /_MADD$/.test(e.rule);
  // Leen may be left unextended; a stop madd may be 2 to 6 counts.
  if (e.rule === "LEEN_MADD" && e.got && e.op !== "delete") return null;
  if (e.rule === "AARED_MADD") {
    if (e.op !== "delete" && e.got && new Set(e.got).size === 1 && e.got.length >= 2 && e.got.length <= 6) return null;
  }
  if (!Number.isFinite(llr)) return null;
  let lo = 2, hi = 8;
  if (e.type !== "tajweed" || e.rule === "NORMAL_MADD" || e.rule === "TASHDEED" || /WASL/.test(e.rule)) { lo = 3; hi = 10; }
  if (llr < lo) return null;
  if (madd && e.exp_len > 0 && e.got_len > 0 && Math.abs(e.exp_len - e.got_len) < 2) return "review";
  return llr >= hi ? "sure" : "review";
}

export class Checker {
  constructor(vocab, quran) {
    this.ids = vocab; this.chars = Object.fromEntries(Object.entries(vocab).map(([k, v]) => [v, k])); this.quran = quran;
  }
  enc(s) { const o = []; for (const c of s) if (c in this.ids) o.push(this.ids[c]); return o; }
  text(logp, T) { return greedy(logp, T).map((i) => this.chars[i]).join(""); }
  async segment({ logp, T }, pointer) {
    const pred = this.text(logp, T);
    const r = await this.quran.check(pred, pointer);
    if (r.status !== "ok") return { ...r, pred };
    const errors = []; let unclear = false;
    for (let k = 0; k < r.parts.length; k++) {
      const p = r.parts[k];
      if (p.dist > Math.max(4, 0.4 * p.ref.length)) { unclear = true; p.unclear = true; continue; }
      if (!p.errors.length) continue;
      const pre = this.enc(r.parts.slice(0, k).map((x) => x.pred).join("")), post = this.enc(r.parts.slice(k + 1).map((x) => x.pred).join(""));
      const score = (s) => ctcScore(logp, T, [...pre, ...this.enc(s), ...post]);
      const base = score(p.ref);
      for (const e of p.errors) {
        e.llr = score(p.ref.slice(0, e.ph0) + e.got + p.ref.slice(e.ph1)) - base;
        e.level = judge(e, e.llr);
        if (e.level) errors.push(e);
      }
    }
    return { ...r, errors, unclear };
  }
}
