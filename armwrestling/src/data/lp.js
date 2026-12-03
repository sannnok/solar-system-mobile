/**
 * A small linear programme: minimise c·x subject to A·x ≤ b and x ≥ 0.
 *
 * Two-phase simplex on a dense tableau with Bland's rule, which cannot cycle.
 * Built for the handful of variables the pad and the trunk need (a dozen
 * columns, a few dozen rows) — not for anything large. Returns x, or null
 * when the constraints cannot be met or the objective is unbounded.
 */

const EPS = 1e-11;
const PIVOT = 1e-9;

export function linprog(c, A, b, { maxIter = 400 } = {}) {
  const m = A.length;
  const n = c.length;
  const short = []; // rows whose right-hand side is negative: they start on an artificial variable
  for (let i = 0; i < m; i++) if (b[i] < 0) short.push(i);
  const N = n + m + short.length;
  const T = [];
  const basis = new Array(m);
  for (let i = 0; i < m; i++) {
    const row = new Float64Array(N + 1);
    const s = b[i] < 0 ? -1 : 1;
    for (let j = 0; j < n; j++) row[j] = s * A[i][j];
    row[n + i] = s; // slack
    row[N] = s * b[i];
    T.push(row);
    basis[i] = n + i;
  }
  short.forEach((i, k) => {
    T[i][n + m + k] = 1;
    basis[i] = n + m + k;
  });

  const pivot = (r, col) => {
    const pr = T[r];
    const pv = pr[col];
    for (let j = 0; j <= N; j++) pr[j] /= pv;
    for (let i = 0; i < m; i++) {
      if (i === r) continue;
      const f = T[i][col];
      if (f !== 0) for (let j = 0; j <= N; j++) T[i][j] -= f * pr[j];
    }
    basis[r] = col;
  };

  // Minimise cost·x over the columns `upTo` allows; false if unbounded.
  const run = (cost, upTo) => {
    for (let iter = 0; iter < maxIter; iter++) {
      let enter = -1;
      for (let j = 0; j < upTo && enter < 0; j++) {
        let d = cost[j];
        for (let i = 0; i < m; i++) d -= cost[basis[i]] * T[i][j];
        if (d < -EPS) enter = j;
      }
      if (enter < 0) return true;
      let leave = -1;
      let best = Infinity;
      for (let i = 0; i < m; i++) {
        const a = T[i][enter];
        // A pivot this small would blow the tableau up; a right-hand side a
        // rounding error below zero is zero.
        if (a <= PIVOT) continue;
        const ratio = Math.max(0, T[i][N]) / a;
        if (ratio < best - 1e-12 || (ratio <= best + 1e-12 && leave >= 0 && basis[i] < basis[leave])) {
          best = ratio;
          leave = i;
        }
      }
      if (leave < 0) return false;
      pivot(leave, enter);
    }
    return true;
  };

  if (short.length) {
    const phase1 = new Float64Array(N);
    for (let k = 0; k < short.length; k++) phase1[n + m + k] = 1;
    run(phase1, N);
    for (let i = 0; i < m; i++) {
      if (basis[i] < n + m) continue;
      if (T[i][N] > 1e-8) return null; // infeasible
      // An artificial left at zero: swap in any real column it touches.
      for (let j = 0; j < n + m; j++) {
        if (Math.abs(T[i][j]) > 1e-9) {
          pivot(i, j);
          break;
        }
      }
    }
  }
  const phase2 = new Float64Array(N);
  for (let j = 0; j < n; j++) phase2[j] = c[j];
  if (!run(phase2, n + m)) return null;
  const x = new Array(n).fill(0);
  for (let i = 0; i < m; i++) if (basis[i] < n) x[basis[i]] = T[i][N];
  return x;
}
