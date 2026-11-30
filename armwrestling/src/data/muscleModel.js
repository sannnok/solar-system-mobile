/**
 * The muscle layer: an arm that holds a load with its muscles, not with
 * independent joint maxima.
 *
 *   paths      each arm and shoulder muscle pulls along its path (anatomy.js);
 *              its moment arm about every joint is read off that path,
 *              r = −∂l/∂q, so a muscle that crosses two joints (the biceps:
 *              elbow and forearm) works at both at once.
 *   strengths  a prior strength per muscle, N (STRENGTH, the order of the
 *              upper-limb models' values — Holzbaur et al., 2005 — to be
 *              checked against the original), then scaled by group so that,
 *              at a neutral test pose, each action's maximum comes out as the
 *              athlete's own (calibrate). A muscle belongs to the group of the
 *              action it is tested by; it still helps in every other action
 *              its path gives it a moment arm for.
 *   sharing    the joints' torques must be met exactly by the muscles; how
 *              hard each works is chosen so that the hardest-working one works
 *              as little as possible — the min/max criterion (Rasmussen et al.,
 *              2001), a linear programme together with the pad, the trunk and
 *              the grip. The athlete's limit is where that muscle reaches 100%.
 *
 * Statics, so a muscle's force does not depend on speed; its dependence on
 * length is not modelled yet (the paths are stylised). No co-contraction:
 * min/max never activates an antagonist it does not need.
 */

import * as THREE from 'three';
import { MUSCLES } from './anatomy.js';
import { linprog } from './lp.js';
import { BODY_COORDS, PAD_FRICTION } from './mechanics.js';
import { ACTIONS } from './strength.js';

/**
 * The joints held by muscles: the elbow, the forearm's rotation and the wrist.
 * The shoulder stays on its action maxima for now — the stylised shoulder
 * paths give moment arms out of proportion (the anterior deltoid turns the
 * humerus more than it flexes it), so no set of strengths can match an
 * athlete's shoulder maxima (see the lint's calibration check).
 */
export const MUSCLE_COORDS = ['pron', 'flex', 'dev', 'elbow'];
/** The shoulder's coordinates, held by action maxima as in mechanics.js. */
export const SHOULDER_HELD = ['ir', 'sflex', 'hadd'];

/**
 * Prior strength (maximum isometric force, N) and the action that calibrates
 * each muscle. Orders of magnitude; the calibration fixes each group's total,
 * these only split it.
 */
export const STRENGTH = {
  biceps: { f0: 1060, group: 'elbowFlex' },
  brachialis: { f0: 990, group: 'elbowFlex' },
  brachioradialis: { f0: 260, group: 'elbowFlex' },
  triceps: { f0: 2050, group: 'elbowExt' },
  pronatorTeres: { f0: 570, group: 'pronation' },
  pronatorQuadratus: { f0: 100, group: 'pronation' },
  supinator: { f0: 480, group: 'supination' },
  fcr: { f0: 410, group: 'wristFlex' },
  fcu: { f0: 480, group: 'wristFlex' },
  fds: { f0: 600, group: 'wristFlex' },
  fdp: { f0: 700, group: 'wristFlex' },
  ecrl: { f0: 340, group: 'wristExt' },
  ecrb: { f0: 250, group: 'wristExt' },
  ecu: { f0: 190, group: 'wristExt' },
  ed: { f0: 180, group: 'wristExt' },
  apl: { f0: 120, group: 'radialDev' },
};
export const MODEL_MUSCLES = MUSCLES.filter((m) => STRENGTH[m.id]);
const PATHS = MODEL_MUSCLES.map((m) => ({ id: m.id, pts: m.pts.map(([frame, p]) => [frame, new THREE.Vector3(...p)]) }));
const REST = { pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, sflex: 0, hadd: 0, grip: 0.95 };
const EPS = 1e-3;
const DM = 0.1;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

function pathLength(rig, path) {
  let length = 0;
  rig.pointToWorld(path.pts[0][0], path.pts[0][1], _a);
  for (let i = 1; i < path.pts.length; i++) {
    rig.pointToWorld(path.pts[i][0], path.pts[i][1], _b);
    length += _a.distanceTo(_b);
    _a.copy(_b);
  }
  return length;
}

/**
 * Moment arms, m, of every model muscle about every muscle coordinate at a
 * pose: + means the muscle, shortening, drives that coordinate up. The body is
 * held where the pose has it, so a shoulder turn moves the elbow.
 */
export function momentArms(rig, pose) {
  const base = rig.withBody({ ...REST, ...pose });
  const lengths = (p) => {
    rig.update(p);
    return PATHS.map((path) => pathLength(rig, path));
  };
  const arms = Object.fromEntries(PATHS.map((p) => [p.id, {}]));
  for (const q of [...MUSCLE_COORDS, ...SHOULDER_HELD]) {
    const plus = lengths({ ...base, [q]: base[q] + EPS });
    const minus = lengths({ ...base, [q]: base[q] - EPS });
    PATHS.forEach((p, i) => (arms[p.id][q] = (-(plus[i] - minus[i]) / (2 * EPS)) * DM));
  }
  rig.update(base);
  return arms;
}

const ARM_ACTIONS = ACTIONS.filter((a) => MUSCLE_COORDS.includes(a.joint));
const GROUPS = [...new Set(Object.values(STRENGTH).map((s) => s.group))];
const cache = new Map();

/**
 * Each muscle's strength for an athlete, N: the priors scaled by group so the
 * actions' maxima at the neutral test pose come out as close to `caps` as the
 * shared muscles allow (least relative error, a linear programme). Returns
 * the strengths and, per action, the maximum the muscles give against the
 * one entered.
 */
export function calibrate(rig, caps) {
  const key = JSON.stringify([rig.size, ARM_ACTIONS.map((a) => caps[a.id] ?? a.typical)]);
  if (cache.has(key)) return cache.get(key);
  const arms = momentArms(rig, REST);
  const reach = (a, group) =>
    MODEL_MUSCLES.filter((m) => STRENGTH[m.id].group === group).reduce((sum, m) => sum + Math.max(0, a.sign * arms[m.id][a.joint]) * STRENGTH[m.id].f0, 0);
  // x = [scale per group, over per action, under per action]
  const G = GROUPS.length;
  const A = ARM_ACTIONS.length;
  const n = G + 2 * A;
  const rows = [];
  const rhs = [];
  ARM_ACTIONS.forEach((a, i) => {
    const target = caps[a.id] ?? a.typical;
    const row = GROUPS.map((g) => reach(a, g));
    for (const sign of [1, -1]) {
      const r = new Array(n).fill(0);
      row.forEach((v, j) => (r[j] = sign * v));
      r[G + i] = -sign; // over
      r[G + A + i] = sign; // under
      rows.push(r);
      rhs.push(sign * target);
    }
  });
  const cost = new Array(n).fill(0);
  ARM_ACTIONS.forEach((a, i) => {
    const target = caps[a.id] ?? a.typical;
    cost[G + i] = 1 / target;
    cost[G + A + i] = 1 / target;
  });
  const x = linprog(cost, rows, rhs) ?? new Array(n).fill(1);
  const scale = Object.fromEntries(GROUPS.map((g, j) => [g, x[j]]));
  const strengths = Object.fromEntries(MODEL_MUSCLES.map((m) => [m.id, STRENGTH[m.id].f0 * scale[STRENGTH[m.id].group]]));
  const fit = Object.fromEntries(
    ARM_ACTIONS.map((a) => {
      const got = MODEL_MUSCLES.reduce((sum, m) => sum + Math.max(0, a.sign * arms[m.id][a.joint]) * strengths[m.id], 0);
      return [a.id, { got, want: caps[a.id] ?? a.typical }];
    }),
  );
  const out = { strengths, fit, scale };
  cache.set(key, out);
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  return out;
}

const bodyAction = (q, sign) => ACTIONS.find((a) => a.joint === q && a.sign === sign);

/**
 * How far an athlete holds a load with his muscles. `pulls` are the load's
 * generalised forces per unit (wrenchTorques), `elbow` the elbow's motion per
 * coordinate (elbowMotion), `arms` the moment arms at this pose, `strengths`
 * from calibrate, `grip` the finger link's share per unit (0 with straps).
 * The pad force R is chosen together with the muscles. Returns the limit (the
 * scale of the load at which the hardest-working muscle, the finger link or a
 * trunk link reaches 100%), each muscle's activation there, and the pad force.
 */
export function holdWithMuscles({ pulls, elbow, arms, strengths, caps, grip = 0, friction = PAD_FRICTION }) {
  const ids = MODEL_MUSCLES.map((m) => m.id);
  const M = ids.length;
  // x = [a per muscle, Rx⁺, Rx⁻, Ry, Rz⁺, Rz⁻, t, slack⁺ per coordinate, slack⁻ per coordinate]
  const iR = M;
  const iT = M + 5;
  const iS = M + 6;
  const C = MUSCLE_COORDS.length;
  const n = iS + 2 * C;
  const rows = [];
  const rhs = [];
  const padded = (q) => elbow[q] !== undefined;
  const padRow = (q) => {
    const e = elbow[q].clone().multiplyScalar(DM);
    return [e.x, -e.x, e.y, e.z, -e.z];
  };
  // Every muscle coordinate: the muscles' torque plus the load's (and the pad's) is zero.
  MUSCLE_COORDS.forEach((q, k) => {
    for (const sign of [1, -1]) {
      const r = new Array(n).fill(0);
      ids.forEach((id, i) => (r[i] = sign * arms[id][q] * strengths[id]));
      if (padded(q)) padRow(q).forEach((v, j) => (r[iR + j] = sign * v));
      r[iS + k] = sign; // a coordinate no muscle can hold takes slack, at a price
      r[iS + C + k] = -sign;
      rows.push(r);
      rhs.push(-sign * pulls[q]);
    }
  });
  // The shoulder on its action maxima: each coordinate's load (with the pad's) at most t of its maximum.
  for (const q of SHOULDER_HELD) {
    const capOf = (sign) => {
      const a = bodyAction(q, sign);
      return caps[a.id] ?? a.typical;
    };
    for (const [sign, cap] of [[1, capOf(-1)], [-1, capOf(1)]]) {
      const r = new Array(n).fill(0);
      if (padded(q)) padRow(q).forEach((v, j) => (r[iR + j] = sign * v));
      r[iT] = -cap;
      rows.push(r);
      rhs.push(-sign * pulls[q]);
    }
  }
  // Every muscle at most t.
  ids.forEach((_, i) => {
    const r = new Array(n).fill(0);
    r[i] = 1;
    r[iT] = -1;
    rows.push(r);
    rhs.push(0);
  });
  // The trunk: its share of each axis at most t, the pad's force included.
  for (const q of BODY_COORDS) {
    const capOf = (sign) => {
      const a = bodyAction(q, sign);
      return caps[a.id] ?? a.typical;
    };
    for (const [sign, cap] of [[1, capOf(-1)], [-1, capOf(1)]]) {
      const r = new Array(n).fill(0);
      padRow(q).forEach((v, j) => (r[iR + j] = sign * v));
      r[iT] = -cap;
      rows.push(r);
      rhs.push(-sign * pulls[q]);
    }
  }
  // The fingers: their share at most t.
  {
    const r = new Array(n).fill(0);
    r[iT] = -1;
    rows.push(r);
    rhs.push(-grip);
  }
  // The pad pushes up and holds by friction (an eight-faced pyramid inside the cone).
  const mu = friction * Math.cos(Math.PI / 8);
  for (let k = 0; k < 8; k++) {
    const c = Math.cos((k * Math.PI) / 4);
    const s = Math.sin((k * Math.PI) / 4);
    const r = new Array(n).fill(0);
    r[iR] = c;
    r[iR + 1] = -c;
    r[iR + 2] = -mu;
    r[iR + 3] = s;
    r[iR + 4] = -s;
    rows.push(r);
    rhs.push(0);
  }
  const cost = new Array(n).fill(0);
  cost[iT] = 1;
  ids.forEach((_, i) => (cost[i] = 1e-3)); // among equals, the least total effort
  for (let k = 0; k < 2 * C; k++) cost[iS + k] = 1e3;
  const x = linprog(cost, rows, rhs);
  if (!x) return null;
  const t = Math.max(x[iT], 1e-12);
  const activations = Object.fromEntries(ids.map((id, i) => [id, x[i] / t]));
  const slack = MUSCLE_COORDS.map((q, k) => [q, x[iS + k] + x[iS + C + k]]).filter(([, v]) => v > 1e-9);
  const R = new THREE.Vector3(x[iR] - x[iR + 1], x[iR + 2], x[iR + 3] - x[iR + 4]);
  // Which of the other links is at the limit too: the shoulder's actions, the trunk's, the fingers.
  const shareOf = (q) => {
    const load = pulls[q] + (padded(q) ? DM * elbow[q].dot(R) : 0);
    const a = bodyAction(q, load < 0 ? 1 : -1);
    return { id: a.id, share: Math.abs(load) / (caps[a.id] ?? a.typical) / t };
  };
  const links = [...SHOULDER_HELD, ...BODY_COORDS].map(shareOf);
  if (grip > 0) links.push({ id: 'grip', share: grip / t });
  return {
    limit: 1 / t,
    activations,
    links: links.sort((a, b) => b.share - a.share),
    pad: new THREE.Vector3(x[iR] - x[iR + 1], x[iR + 2], x[iR + 3] - x[iR + 4]).divideScalar(t),
    unheld: Object.fromEntries(slack),
  };
}
