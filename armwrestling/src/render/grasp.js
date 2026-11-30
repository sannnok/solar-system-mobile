/**
 * Two hands closing on each other. In a match the fingers do not hold the
 * training handle: they wrap the other athlete's hand, and the thumbs lock.
 *
 * Grasp closure, the way robot hands and animators close a grip: every hinge
 * of a digit bends a little at a time; when a phalanx touches the other hand,
 * it and every hinge before it stop, and the hinges after it keep curling
 * until they touch too, or reach their limit. Contact is tested between
 * capsules (the phalanges, at their skin radius) and spheres (the palm), all
 * in world space, so it works through the mirrored rigs.
 *
 * Both hands' fingers squeeze at once, a step at a time. Then the thumbs
 * lock: each thumb's pad is placed on the back of the other thumb's knuckle,
 * the way the rules want it, by a small least-squares fit over the thumb's
 * four angles that also pushes it out of anything it would pass through.
 */

import * as THREE from 'three';

const STEP = 0.05; // radians per closure step
const FINGER = { start: [-0.15, 0.05, 0.05], max: [1.6, 1.9, 1.2], rate: [1, 1.1, 0.8] };
const SLACK = 0.85; // contact at 85% of the skin radius: soft tissue gives a little
const OPEN = [0, -0.35, -0.7, -1.0]; // how much further a digit may open before it closes

// Palm as spheres, hand-local: rows from the heel to the knuckles, across the hand.
const PALM = [];
for (const [y, half, r] of [
  [0.22, 0.2, 0.15],
  [0.45, 0.24, 0.16],
  [0.7, 0.24, 0.16],
  [0.92, 0.22, 0.14],
]) {
  for (const z of [-half, 0, half]) PALM.push({ at: new THREE.Vector3(-0.02, y, z), r });
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d1 = new THREE.Vector3();
const _d2 = new THREE.Vector3();
const _r = new THREE.Vector3();

/**
 * World-space capsules of one digit as it is posed now. Each carries its
 * centre `m` and half-length `h`, so far-apart pairs are skipped cheaply.
 */
function capsules(digit, out = []) {
  digit.joints.forEach((joint, i) => {
    const a = new THREE.Vector3().setFromMatrixPosition(joint.matrixWorld);
    const b = new THREE.Vector3(0, digit.lens[i], 0).applyMatrix4(joint.matrixWorld);
    // A digit of a scaled hand (Rig.setSize) is that much thicker and longer.
    const k = digit.scale ?? 1;
    out.push({ a, b, r: digit.radii[i] * SLACK * k, m: a.clone().add(b).multiplyScalar(0.5), h: (digit.lens[i] / 2) * k });
  });
  return out;
}

function palm(rig) {
  return PALM.map((s) => ({ c: rig.hand.localToWorld(s.at.clone()), r: s.r * rig.k.hand }));
}

/** Squared distance from point p to segment ab. */
function pointSegment2(p, a, b) {
  _a.subVectors(b, a);
  const t = THREE.MathUtils.clamp(_b.subVectors(p, a).dot(_a) / Math.max(_a.lengthSq(), 1e-9), 0, 1);
  return _b.copy(a).addScaledVector(_a, t).distanceToSquared(p);
}

/** Squared distance between segments p1q1 and p2q2 (closest points, clamped). */
function segmentSegment2(p1, q1, p2, q2) {
  const d1 = _d1.subVectors(q1, p1);
  const d2 = _d2.subVectors(q2, p2);
  const r = _r.subVectors(p1, p2);
  const a = d1.lengthSq();
  const e = d2.lengthSq();
  const f = d2.dot(r);
  const c = d1.dot(r);
  const b = d1.dot(d2);
  const den = a * e - b * b;
  let s = den > 1e-9 ? THREE.MathUtils.clamp((b * f - c * e) / den, 0, 1) : 0;
  let t = (b * s + f) / Math.max(e, 1e-9);
  if (t < 0) {
    t = 0;
    s = THREE.MathUtils.clamp(-c / Math.max(a, 1e-9), 0, 1);
  } else if (t > 1) {
    t = 1;
    s = THREE.MathUtils.clamp((b - c) / Math.max(a, 1e-9), 0, 1);
  }
  // |(p1 + s·d1) − (p2 + t·d2)|² = |r + s·d1 − t·d2|²
  const x = r.x + s * d1.x - t * d2.x;
  const y = r.y + s * d1.y - t * d2.y;
  const z = r.z + s * d1.z - t * d2.z;
  return x * x + y * y + z * z;
}

/** Penetration depth of a capsule into a sphere or a capsule (0 when apart). */
function depthSphere(s, o) {
  const reach = s.h + s.r + o.r;
  if (s.m.distanceToSquared(o.c) > reach * reach) return 0;
  return Math.max(0, s.r + o.r - Math.sqrt(pointSegment2(o.c, s.a, s.b)));
}
function depthCapsule(s, o) {
  const reach = s.h + o.h + s.r + o.r;
  if (s.m.distanceToSquared(o.m) > reach * reach) return 0;
  return Math.max(0, s.r + o.r - Math.sqrt(segmentSegment2(s.a, s.b, o.a, o.b)));
}

const SPHERE = 0;
const CAPSULE = 1000;
/** The first phalanx touching any obstacle, or null. `ignore` holds pairs already touching at the start. */
function firstHit(segs, obstacles, ignore) {
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    for (let k = 0; k < obstacles.spheres.length; k++) {
      const key = i * 10000 + SPHERE + k;
      if (ignore?.size && ignore.has(key)) continue;
      if (depthSphere(s, obstacles.spheres[k]) > 0) return { i, key };
    }
    for (let k = 0; k < obstacles.capsules.length; k++) {
      const key = i * 10000 + CAPSULE + k;
      if (ignore?.size && ignore.has(key)) continue;
      if (depthCapsule(s, obstacles.capsules[k]) > 0) return { i, key };
    }
  }
  return null;
}

/** Everything that touches at the start pose: those pairs cannot be helped by closing, so they are ignored. */
function touching(segs, obstacles) {
  const keys = new Set();
  let hit;
  while ((hit = firstHit(segs, obstacles, keys))) keys.add(hit.key);
  return keys;
}

const obstaclesOf = (rig, { fingers = true, thumb = true } = {}) => {
  const out = { spheres: palm(rig), capsules: [] };
  rig.digits.forEach((d) => {
    const isThumb = d === rig.thumb;
    if ((isThumb && thumb) || (!isThumb && fingers)) capsules(d, out.capsules);
  });
  return out;
};

/**
 * Lock two posed rigs' hands on each other. Both hands squeeze at once, a
 * step at a time, each against the other as it is at that step. `reach` per
 * athlete (1 = a full grip) lets a breaking grip open. With `fingers: false`
 * a digit only stops on the other's palm and thumb, never on his fingers.
 */
export function graspEachOther(me, opp, { reachMe = 1, reachOpp = 1, fingers = true } = {}) {
  const hands = [
    { rig: me, other: opp, reach: reachMe },
    { rig: opp, other: me, reach: reachOpp },
  ];
  const digits = [];
  for (const h of hands) {
    h.rig.setDigit(h.rig.thumb, THUMB_OPEN);
    for (const d of h.rig.digits) {
      if (d === h.rig.thumb) continue;
      const spec = FINGER;
      const max = spec.max.map((m, i) => spec.start[i] + (m - spec.start[i]) * h.reach);
      const state = { hand: h, digit: d, spec, max, angles: [...spec.start], frozen: [false, false, false], ignore: null };
      h.rig.setDigit(d, state.angles);
      digits.push(state);
    }
  }
  const obstacles = (h) => obstaclesOf(h.other, { fingers });
  // A digit that starts inside the other hand opens further first, as a hand
  // opens to take a deep grip; pairs still touching then cannot be helped by
  // closing and are ignored.
  for (const st of digits) {
    const world = obstacles(st.hand);
    let best = null;
    for (const open of OPEN) {
      const start = st.angles.map((a, i) => (i === 0 ? st.spec.start[0] + open : a));
      st.hand.rig.setDigit(st.digit, start);
      const keys = touching(capsules(st.digit), world);
      if (!best || keys.size < best.keys.size) best = { start, keys };
      if (!keys.size) break;
    }
    st.angles = best.start;
    st.from = [...best.start];
    st.hand.rig.setDigit(st.digit, st.angles);
    st.ignore = best.keys;
  }

  for (let iter = 0; iter < 80; iter++) {
    let moved = false;
    for (const st of digits) {
      for (let j = 0; j < 3; j++) {
        if (st.frozen[j] || st.angles[j] >= st.max[j]) continue;
        st.angles[j] = Math.min(st.max[j], st.angles[j] + STEP * st.spec.rate[j]);
        moved = true;
      }
      st.hand.rig.setDigit(st.digit, st.angles);
    }
    if (!moved) break;
    const world = new Map(hands.map((h) => [h, obstacles(h)]));
    for (const st of digits) {
      const hit = firstHit(capsules(st.digit), world.get(st.hand), st.ignore);
      if (!hit) continue;
      // That phalanx touches: it and every hinge before it stay where they were.
      for (let j = 0; j <= hit.i; j++) {
        if (!st.frozen[j]) st.angles[j] = Math.max(st.from[j], st.angles[j] - STEP * st.spec.rate[j]);
        st.frozen[j] = true;
      }
      st.hand.rig.setDigit(st.digit, st.angles);
    }
  }
  const out = { me: [], opp: [] };
  for (const st of digits) out[st.hand.rig === me ? 'me' : 'opp'].push(st.angles);
  // Thumbs last, together: each one's pad on the back of the other's knuckle.
  const thumbs = lockThumbs(me, opp, reachMe, reachOpp);
  out.me[4] = thumbs.me;
  out.opp[4] = thumbs.opp;
  return out;
}

// The thumb's four angles: base flexion, knuckle, tip joint, base abduction.
const THUMB_OPEN = [-0.3, -0.2, -0.1, 0];
const THUMB_STARTS = [THUMB_OPEN, [0.3, 0.2, 0.2, 0.4], [0, 0.3, 0.5, -0.5], [-0.6, 0.5, 0.3, 0.3]];
const THUMB_RANGE = [
  [-0.9, 0.9],
  [-0.4, 1.0],
  [-0.3, 1.3],
  [-1.0, 1.0],
];

/** World direction out of the back of a thumb phalanx: away from the way its hinge bends it. */
function backOf(digit, i) {
  const local = new THREE.Vector3(0, 1, 0).cross(digit.axes[i]).normalize();
  return local.transformDirection(digit.joints[i].matrixWorld);
}

/** How far a set of capsules sinks into the obstacles, summed (decimetres). */
function sink(segs, obstacles) {
  let total = 0;
  for (const s of segs) {
    for (const o of obstacles.spheres) total += depthSphere(s, o);
    for (const o of obstacles.capsules) total += depthCapsule(s, o);
  }
  return total;
}


/** Where a thumb's pad is, and where on the other thumb it should rest. */
function padOf(t) {
  return new THREE.Vector3(0, t.lens[2] * 0.7, 0).applyMatrix4(t.joints[2].matrixWorld);
}
/**
 * How far a pad is from resting on the back of the other thumb, anywhere from
 * its base to its knuckle: [distance off contact, how far round on the wrong
 * (bending) side]. Both zero when it rests there, pressing in a little.
 */
function restOn(t, o, pad) {
  let best = null;
  for (const i of [0, 1]) {
    const a = new THREE.Vector3().setFromMatrixPosition(o.joints[i].matrixWorld);
    const b = new THREE.Vector3(0, o.lens[i], 0).applyMatrix4(o.joints[i].matrixWorld);
    const c = new THREE.Line3(a, b).closestPointToPoint(pad, true, new THREE.Vector3());
    const d = pad.clone().sub(c);
    const off = d.length() - (t.radii[2] * (t.scale ?? 1) + o.radii[i] * (o.scale ?? 1)) * 0.95;
    const wrong = Math.max(0, -d.normalize().dot(backOf(o, i)));
    const cost = off * off + wrong * wrong * 0.1;
    if (!best || cost < best.cost) best = { off, wrong, cost };
  }
  return [best.off, best.wrong];
}

/**
 * Lock both thumbs at once — each pad on the back of the other's knuckle,
 * nothing passing through anything — by damped Gauss–Newton over both
 * thumbs' four angles, kept in range. `reach` < 1 lets a thumb go.
 */
function lockThumbs(me, opp, reachMe, reachOpp) {
  const a = me.thumb;
  const b = opp.thumb;
  const obstaclesA = obstaclesOf(opp, { thumb: false });
  const obstaclesB = obstaclesOf(me, { thumb: false });
  const residual = (x) => {
    me.setDigit(a, x.slice(0, 4));
    opp.setDigit(b, x.slice(4));
    const [offA, wrongA] = restOn(a, b, padOf(a));
    const [offB, wrongB] = restOn(b, a, padOf(b));
    const segA = capsules(a);
    const segB = capsules(b);
    const through = sink(segA, obstaclesA) + sink(segB, obstaclesB) + sink(segA, { spheres: [], capsules: segB });
    return [offA * 10, wrongA * 0.5, offB * 10, wrongB * 0.5, through * 30, ...x.map((v) => v * 0.15)];
  };
  const range = [...THUMB_RANGE, ...THUMB_RANGE];
  const clamp = (x) => x.map((v, i) => THREE.MathUtils.clamp(v, range[i][0], range[i][1]));
  const n = 8;
  const norm = (v) => v.reduce((s2, v2) => s2 + v2 * v2, 0);
  const fit = (from) => {
  let x = clamp(from);
  let r = residual(x);
  let lambda = 0.05;
  for (let iter = 0; iter < 40; iter++) {
    const J = r.map(() => new Array(n).fill(0));
    for (let j = 0; j < n; j++) {
      const xp = [...x];
      xp[j] += 1e-3;
      residual(xp).forEach((v, i) => (J[i][j] = (v - r[i]) / 1e-3));
    }
    const idx = [...Array(n).keys()];
    const A = idx.map((p) => idx.map((q) => J.reduce((acc, row) => acc + row[p] * row[q], 0) + (p === q ? lambda : 0)));
    const g = idx.map((p) => -J.reduce((acc, row, i) => acc + row[p] * r[i], 0));
    const step = solve(A, g);
    const next = clamp(x.map((v, i) => v + step[i]));
    const rn = residual(next);
    if (norm(rn) < norm(r)) {
      x = next;
      r = rn;
      lambda *= 0.5;
      if (Math.hypot(...step) < 1e-4) break;
    } else lambda *= 4;
  }
  return { x, cost: norm(r.slice(0, 5)) };
  };
  // Start where the thumbs were last time (an animation moves them a little),
  // and from a few hand shapes if that does not lock them.
  let best = null;
  const starts = [me.thumbFit && opp.thumbFit ? [...me.thumbFit, ...opp.thumbFit] : null, ...THUMB_STARTS.map((s0) => [...s0, ...s0])];
  for (const from of starts) {
    if (!from) continue;
    const f = fit(from);
    if (!best || f.cost < best.cost) best = f;
    if (best.cost < 1e-3) break;
  }
  const x = best.x;
  me.thumbFit = x.slice(0, 4);
  opp.thumbFit = x.slice(4);
  // A grip that is giving way lets the thumb go too.
  const let_ = (part, reach) => part.map((v, i) => THUMB_OPEN[i] + (v - THUMB_OPEN[i]) * reach);
  const out = { me: let_(x.slice(0, 4), reachMe), opp: let_(x.slice(4), reachOpp) };
  me.setDigit(a, out.me);
  opp.setDigit(b, out.opp);
  return out;
}

/** Gaussian elimination for the thumbs' small normal equations. */
function solve(A, b) {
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

/**
 * How deep the two hands sink into each other (decimetres): `worst` is the
 * deepest single pair — a phalanx against a palm sphere or a phalanx of the
 * other hand — and `total` the sum over all pairs. Locked thumbs pressing into
 * each other's soft tissue by a few millimetres is a real grip, not a fault.
 */
export function interpenetration(me, opp) {
  let total = 0;
  let worst = 0;
  const add = (depth, share = 1) => {
    if (depth <= 0) return;
    total += depth * share;
    worst = Math.max(worst, depth);
  };
  for (const [a, b] of [
    [me, opp],
    [opp, me],
  ]) {
    const obstacles = obstaclesOf(b);
    for (const d of a.digits) {
      for (const s of capsules(d)) {
        for (const o of obstacles.spheres) add(depthSphere(s, o));
        for (const o of obstacles.capsules) add(depthCapsule(s, o), 0.5);
      }
    }
  }
  return { total, worst };
}
