// CTC helpers. logp: Float32Array T*V of log-probabilities.
export const V = 44;
export function greedy(logp, T) {
  const out = []; let prev = -1;
  for (let t = 0; t < T; t++) {
    let b = 0, bv = -Infinity;
    for (let v = 0; v < V; v++) { const x = logp[t * V + v]; if (x > bv) { bv = x; b = v; } }
    if (b !== prev && b > 1) out.push(b);
    prev = b;
  }
  return out;
}
const lse = (a, b) => (a === -Infinity ? b : b === -Infinity ? a : a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b)));
/** log P(label sequence | audio) summed over every alignment. */
export function ctcScore(logp, T, ids) {
  const S = ids.length * 2 + 1;
  if (T === 0) return -Infinity;
  let p = new Float64Array(S).fill(-Infinity), q = new Float64Array(S);
  p[0] = logp[0]; if (S > 1) p[1] = logp[ids[0]];
  for (let t = 1; t < T; t++) {
    const o = t * V;
    for (let s = 0; s < S; s++) {
      let a = p[s]; if (s > 0) a = lse(a, p[s - 1]);
      const lab = s & 1 ? ids[s >> 1] : 0;
      if (s > 2 && s & 1 && ids[(s >> 1) - 1] !== lab) a = lse(a, p[s - 2]);
      else if (s === 1) { /* covered by s-1 */ }
      q[s] = a + logp[o + lab];
    }
    [p, q] = [q, p];
  }
  return S > 1 ? lse(p[S - 1], p[S - 2]) : p[0];
}
