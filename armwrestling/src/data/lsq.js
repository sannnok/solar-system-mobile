/**
 * Small nonlinear least squares for the solvers that pose rigs: the lock
 * (match.js) and the free arm on its peg (peg.js).
 */

/**
 * Damped least squares (Levenberg–Marquardt) with a finite-difference
 * Jacobian. `residual(x)` must leave the rigs posed at x.
 */
export function leastSquares(x0, residual, iterations = 40) {
  let x = [...x0];
  let r = residual(x);
  let lambda = 1e-2;
  const norm = (v) => v.reduce((a, b) => a + b * b, 0);
  for (let iter = 0; iter < iterations; iter++) {
    const J = r.map(() => new Array(x.length).fill(0));
    x.forEach((_, j) => {
      const xp = [...x];
      xp[j] += 1e-4;
      const rp = residual(xp);
      rp.forEach((v, i) => (J[i][j] = (v - r[i]) / 1e-4));
    });
    const A = x.map((_, a) => x.map((_, b) => J.reduce((s, row) => s + row[a] * row[b], 0) + (a === b ? lambda : 0)));
    const g = x.map((_, a) => -J.reduce((s, row, i) => s + row[a] * r[i], 0));
    const delta = solveLinear(A, g);
    const next = x.map((v, i) => v + delta[i]);
    const rn = residual(next);
    if (norm(rn) < norm(r)) {
      x = next;
      r = rn;
      lambda *= 0.3;
      if (Math.hypot(...delta) < 1e-6) break;
    } else {
      lambda *= 10;
      if (lambda > 1e8) break;
    }
  }
  residual(x); // leave the rigs at the accepted point
  return x;
}

/** Gaussian elimination with partial pivoting for the small normal equations. */
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let k = r + 1; k < n; k++) sum -= M[r][k] * x[k];
    x[r] = sum / M[r][r];
  }
  return x;
}
