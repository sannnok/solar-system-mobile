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
 *              at a neutral test pose, each action's test comes out as the
 *              athlete's own maximum (calibrate). A test drives one joint with
 *              every other one held still, by the same linear programme as the
 *              match, so a muscle that turns two joints is only as useful in a
 *              test as its partners can cancel its other action. A muscle
 *              belongs to the group of the action it is tested by; it still
 *              helps in every other action its line gives it a moment arm for.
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
import { musclePoints } from '../render/rig.js';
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
 * these only split it. Every arm action has a group, so every test is met:
 * the ECU, the wrist's main ulnar deviator, carries ulnar deviation.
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
  ecu: { f0: 190, group: 'ulnarDev' },
  ed: { f0: 180, group: 'wristExt' },
  apl: { f0: 120, group: 'radialDev' },
};
export const MODEL_MUSCLES = MUSCLES.filter((m) => STRENGTH[m.id]);
// Each muscle pulls along its line of action, wraps included (anatomy.js `line`).
const PATHS = MODEL_MUSCLES.map((m) => {
  const points = musclePoints({ pts: m.line ?? m.pts });
  return { id: m.id, points, P: points.map(() => new THREE.Vector3()) };
});
const REST = { pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, sflex: 0, hadd: 0, grip: 0.95 };
const EPS = 1e-3;
const DM = 0.1;

/** A muscle's length along its path, wraps over the joints included (Rig.resolvePath). */
function pathLength(rig, path) {
  return rig.resolvePath(path.points, path.P);
}

/** One model muscle's length along its line, dm, at the rig's current pose. */
export function pathLengthOf(rig, id) {
  return pathLength(rig, PATHS.find((p) => p.id === id));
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
 * The most the muscles turn the arm in a combined direction: `dir` gives the
 * moment wanted on some muscle coordinates (N·m per unit of it), every other
 * muscle coordinate is held still (no net moment) — a muscle that also turns
 * another joint needs a partner to cancel that. Returns the largest scale λ
 * for which λ·dir is reachable. A linear programme over the activations.
 */
export function combinedMax(arms, strengths, dir) {
  const ids = MODEL_MUSCLES.map((m) => m.id);
  const n = ids.length + 1; // activations, λ
  const rows = [];
  const rhs = [];
  for (const q of MUSCLE_COORDS) {
    for (const sign of [1, -1]) {
      const r = ids.map((id) => sign * arms[id][q] * strengths[id]);
      r.push(-sign * (dir[q] ?? 0));
      rows.push(r);
      rhs.push(0);
    }
  }
  ids.forEach((_, i) => {
    const r = new Array(n).fill(0);
    r[i] = 1;
    rows.push(r);
    rhs.push(1);
  });
  const cost = new Array(n).fill(0);
  cost[n - 1] = -1;
  const x = linprog(cost, rows, rhs);
  return x ? x[n - 1] : 0;
}

/** An action's test, N·m: its own coordinate as hard as the muscles can, the rest held still. */
const testMax = (arms, strengths, action) => combinedMax(arms, strengths, { [action.joint]: action.sign });

/** Rounds of the calibration's fixed point; it settles to 0.01% in well under this. */
const CAL_ROUNDS = 60;

/**
 * Each muscle's strength for an athlete, N: the priors scaled by group until
 * each group's own action, tested as testMax does, comes out as the athlete's
 * maximum (`caps`). The groups share muscles, so this is a fixed point: scale
 * each group by how far its test falls short, test again. Returns the
 * strengths and, per action, the maximum the muscles give against the one
 * entered — ulnar deviation has no group of its own, so it is what it comes to.
 */
export function calibrate(rig, caps) {
  const key = JSON.stringify([rig.size, ARM_ACTIONS.map((a) => caps[a.id] ?? a.typical)]);
  if (cache.has(key)) return cache.get(key);
  const arms = momentArms(rig, REST);
  const want = Object.fromEntries(ARM_ACTIONS.map((a) => [a.id, caps[a.id] ?? a.typical]));
  const scale = Object.fromEntries(GROUPS.map((g) => [g, 1]));
  const strengthsOf = () => Object.fromEntries(MODEL_MUSCLES.map((m) => [m.id, STRENGTH[m.id].f0 * scale[STRENGTH[m.id].group]]));
  const tests = (strengths) => Object.fromEntries(ARM_ACTIONS.map((a) => [a.id, testMax(arms, strengths, a)]));
  let strengths = strengthsOf();
  for (let round = 0; round < CAL_ROUNDS; round++) {
    const got = tests(strengths);
    let worst = 0;
    for (const g of GROUPS) {
      const ratio = want[g] / Math.max(got[g], 1e-9);
      scale[g] *= ratio;
      worst = Math.max(worst, Math.abs(ratio - 1));
    }
    strengths = strengthsOf();
    if (worst < 1e-4) break;
  }
  const got = tests(strengths);
  const fit = Object.fromEntries(ARM_ACTIONS.map((a) => [a.id, { got: got[a.id], want: want[a.id] }]));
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
