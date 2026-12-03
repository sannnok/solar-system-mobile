/**
 * Joint loads by virtual work — shared by the app's "weak link" panel and by
 * scripts/check-armlab.mjs.
 *
 * For a force F applied at a point P of the hand, its generalised force on a
 * joint coordinate q is Q = F · ∂P/∂q: the torque F produces about that joint.
 * ∂P/∂q comes from finite differences on the real rig, so there are no axes or
 * sign conventions to get wrong. Rig units are decimetres and angles radians,
 * so for a force in newtons the torque in N·m is Q × 0.1 × F.
 *
 * Use a probe rig (new Rig({ probe: true })): it is posed many times per call.
 *
 * Coordinates: the arm's joints (JOINTS), the shoulder's swing (flexion and
 * horizontal adduction) and where the body holds the shoulder (bx, by, bz,
 * metres — so their generalised force comes out in newtons). The elbow sits on
 * its pad: the arm's joints never move it, the shoulder and the body do, and
 * the pad pushes back there (padLinks). The trunk's turns about the hips
 * (TRUNK_COORDS) are reported apart (trunkLoads), with the free hand on its
 * peg as a second support (peg.js), and decide nothing yet.
 */

import * as THREE from 'three';
import { HANDLE, TRUNK_COM } from '../render/rig.js';
import { linprog } from './lp.js';
import { ACTIONS } from './strength.js';

export const JOINTS = ['pron', 'flex', 'dev', 'elbow', 'ir'];
export const SHOULDER_COORDS = ['sflex', 'hadd'];
export const BODY_COORDS = ['bx', 'by', 'bz'];
/** Coordinates that move the elbow on its pad. */
export const PADDED = [...SHOULDER_COORDS, ...BODY_COORDS];
export const COORDS = [...JOINTS, ...PADDED];
/** The trunk's turns about the hips (render/rig.js, trunk()): radians, so their loads are N·m. */
export const TRUNK_COORDS = ['turn', 'bend', 'lean'];
/**
 * The upper body that leans on the hips: head, trunk and the other arm, 0.678
 * of the body's mass for the HAT segment less 0.050 for the arm on the table
 * (Winter 2009). The mass is a typical athlete's, an estimate: the app does not
 * ask for it.
 */
export const UPPER_BODY = { mass: 80, share: 0.628 };
const G = 9.81;
/**
 * The trunk's own isometric maxima about the hips, N·m: young men seated with
 * the shoulders and the pelvis held (Pan et al. 2025: 61 men, 24 years, 73 kg;
 * medians). These are the trunk's muscles alone — no legs, no other hand on
 * its peg — so in a match they understate what holds the trunk. By the way the
 * trunk turns to hold: '+' towards +q (turn left, bend left, flex forward),
 * '-' towards −q (turn right, bend right, extend).
 */
export const TRUNK_ALONE = {
  turn: { '+': 47.7, '-': 49.2 },
  bend: { '+': 71.3, '-': 63.2 },
  lean: { '+': 87.3, '-': 118.1 },
};
/** What it takes to hold a load L on a trunk turn: a load towards +q is held by turning towards −q. */
const aloneCap = (q, load) => TRUNK_ALONE[q][load > 0 ? '-' : '+'];
/** Elbow on the pad, skin on vinyl: an estimate, not a measurement. */
export const PAD_FRICTION = 0.5;
const EPS = 1e-3;
const DM = 0.1;
const _p = new THREE.Vector3();

/** Hand-local point where a resistance acts: a cable on the handle, or the opponent's grip. */
export function resistancePoint(resist) {
  return resist.kind === 'cable' ? HANDLE[resist.attach] : new THREE.Vector3(...resist.at);
}

/** Unit direction (rig space) of a resistance at the rig's current pose. */
export function resistanceDirection(rig, resist, target = new THREE.Vector3()) {
  if (resist.kind === 'cable') {
    rig.hand.localToWorld(_p.copy(resistancePoint(resist)));
    return target.set(...resist.anchor).sub(_p).normalize();
  }
  return target.set(...resist.dir).normalize();
}

/** Generalised force on every coordinate of a unit force with fixed `direction` at hand-local `point`. */
export function virtualWork(rig, pose, point, direction) {
  pose = rig.withBody(pose);
  const at = (p) => {
    rig.update(p);
    return rig.hand.localToWorld(point.clone());
  };
  const out = {};
  for (const q of COORDS) {
    const dP = at({ ...pose, [q]: pose[q] + EPS }).sub(at({ ...pose, [q]: pose[q] - EPS })).divideScalar(2 * EPS);
    out[q] = direction.dot(dP);
  }
  rig.update(pose);
  return out;
}

/** Generalised forces of a resistance at a pose (unit force). */
export function resistanceLoads(rig, pose, resist) {
  rig.update(pose);
  const direction = resistanceDirection(rig, resist);
  return virtualWork(rig, pose, resistancePoint(resist), direction);
}

/**
 * Joint torques (N·m, signed: the direction the resistance pulls each joint)
 * turned into what it takes to hold them: the action that must resist, the
 * torque, and that torque as a share of the athlete's maximum for that
 * action. Sorted, weakest link first.
 */
export function demandsFromTorques(torques, capacities, joints = JOINTS) {
  return joints.map((joint) => {
    const sign = torques[joint] < 0 ? 1 : -1; // pulled towards −q → hold with +q
    const action = ACTIONS.find((a) => a.joint === joint && a.sign === sign);
    const torque = Math.abs(torques[joint]);
    const max = capacities[action.id] ?? action.typical;
    return { joint, action, torque, max, share: torque / max };
  }).sort((a, b) => b.share - a.share);
}

/** What it takes to hold a pose against a resistance of `newtons`: arm, shoulder and trunk, the elbow on its pad. */
export function jointDemands(rig, pose, resist, newtons, capacities) {
  const Q = resistanceLoads(rig, pose, resist);
  const torques = Object.fromEntries(COORDS.map((q) => [q, Q[q] * DM * newtons]));
  const { demands } = padLinks(torques, elbowMotion(rig, pose), capacities);
  return [...demandsFromTorques(torques, capacities), ...demands].sort((a, b) => b.share - a.share);
}

/** How the elbow moves per unit of each coordinate that moves it (world, rig units). */
export function elbowMotion(rig, pose, coords = PADDED) {
  return pointMotion(rig, pose, (r) => r.forearm.getWorldPosition(new THREE.Vector3()), coords);
}

/**
 * How a world point carried by the chest (the torso's frame, as the other
 * shoulder and the arm hanging from it are) moves per unit of each trunk turn,
 * the body's hold on the shoulder kept: world dm per radian.
 */
export function chestMotion(rig, pose, point) {
  pose = rig.withBody(pose);
  rig.update(pose);
  const local = rig.torso.worldToLocal(point.clone());
  return pointMotion(rig, pose, (r) => r.torso.localToWorld(local.clone()), TRUNK_COORDS);
}

/** How a point the rig gives (`where(rig)`, world) moves per unit of each coordinate. */
function pointMotion(rig, pose, where, coords) {
  pose = rig.withBody(pose);
  const at = (p) => {
    rig.update(p);
    return where(rig);
  };
  const out = {};
  for (const q of coords) out[q] = at({ ...pose, [q]: (pose[q] ?? 0) + EPS }).sub(at({ ...pose, [q]: (pose[q] ?? 0) - EPS })).divideScalar(2 * EPS);
  rig.update(pose);
  return out;
}

/**
 * The trunk's turns about the hips (TRUNK_COORDS), N·m, signed like
 * wrenchTorques: + pulls towards +q (the chest to his left, a bend to his
 * left, a lean forward).
 *   arm     the opponent's wrench on the hand (F, newtons, world, at hand-local
 *           `point`; M, N·m) and the pad's push R on the elbow;
 *   weight  the upper body's own weight (UPPER_BODY) at its centre of mass;
 *   total   both: what the trunk's muscles, the legs and the other hand on its
 *           peg hold together.
 * The bodies of statics: the arm's loads pass through the shoulder into the
 * chest, and the chest stands on the hips. A report: nothing decides on it yet.
 */
export function trunkLoads(rig, pose, point, F, M, R, { mass = UPPER_BODY.mass } = {}) {
  const hand = wrenchTorques(handMotion(rig, pose, point, TRUNK_COORDS), F, M);
  const elbow = elbowMotion(rig, pose, TRUNK_COORDS);
  const com = pointMotion(rig, pose, (r) => r.torso.localToWorld(TRUNK_COM.clone()), TRUNK_COORDS);
  const weight = UPPER_BODY.share * mass * G;
  const out = { arm: {}, weight: {}, total: {}, alone: {} };
  for (const q of TRUNK_COORDS) {
    out.arm[q] = hand[q] + DM * elbow[q].dot(R);
    out.weight[q] = -DM * weight * com[q].y;
    out.total[q] = out.arm[q] + out.weight[q];
    out.alone[q] = Math.abs(out.total[q]) / aloneCap(q, out.total[q]);
  }
  return out;
}

/**
 * Where the trunk alone (TRUNK_ALONE) would give out: the scale of the
 * contested load at which its first turn reaches its maximum, with the arm's
 * part growing with the load (`loads` at scale `s`, trunkLoads) and the weight
 * fixed. The pad's push grows with the load as chosen without the trunk's
 * turns, so this is the most the trunk alone could matter. 0 if the weight
 * alone is too much.
 */
export function trunkAlone(loads, s) {
  let scale = Infinity;
  let link = null;
  for (const q of TRUNK_COORDS) {
    const a = loads.arm[q] / s;
    const g = loads.weight[q];
    const up = TRUNK_ALONE[q]['-'];
    const down = TRUNK_ALONE[q]['+'];
    const k = g > up || g < -down ? 0 : a > 1e-12 ? (up - g) / a : a < -1e-12 ? (down + g) / -a : Infinity;
    if (k < scale) [scale, link] = [k, q];
  }
  return { scale, link };
}

const UP = new THREE.Vector3(0, 1, 0);
const action = (joint, sign) => ACTIONS.find((a) => a.joint === joint && a.sign === sign);

/**
 * The shoulder and the trunk, with the elbow on its pad.
 *
 * `pulls` are the generalised forces of the load on every coordinate
 * (wrenchTorques or virtualWork, signed: + pulls towards +q). The pad pushes
 * the elbow with a force R — up, and sideways only as far as friction lets it
 * (|R_flat| ≤ μ·R_up) — which adds R·∂elbow/∂q to every coordinate that moves
 * the elbow. The arm's own joints do not move it, so they do not feel the pad.
 *
 * How hard the elbow leans on the pad is the athlete's choice, and it is not
 * determined by statics: the arm and the trunk close a loop through the
 * table. The athlete picks R so that the most loaded of these links is as
 * light as it can be — the same weakest-link rule as everywhere else — and
 * among those choices, the one that loads the rest least. A small linear
 * programme. `pad: false` takes the pad away (R = 0), to compare.
 *
 * Returns R (newtons, world, for the load given) and the demands, unsorted.
 */
export function padLinks(pulls, elbow, capacities, { friction = PAD_FRICTION, pad = true } = {}) {
  const cap = (q, sign) => {
    const a = action(q, sign);
    return capacities[a.id] ?? a.typical;
  };
  let R = new THREE.Vector3();
  if (pad) {
    // x = [Rx⁺, Rx⁻, Ry, Rz⁺, Rz⁻, t, u per coordinate]; R in world, Ry ≥ 0 is the pad's push.
    const n = 6 + PADDED.length;
    const A = [];
    const b = [];
    PADDED.forEach((q, k) => {
      const e = elbow[q].clone().multiplyScalar(DM);
      const r = [e.x, -e.x, e.y, e.z, -e.z];
      for (const [sign, capHold] of [[1, cap(q, -1)], [-1, cap(q, 1)]]) {
        // sign·(pull + e·R) ≤ cap·t, and the same with this coordinate's own u.
        for (const col of [5, 6 + k]) {
          const row = new Array(n).fill(0);
          r.forEach((v, i) => (row[i] = sign * v));
          row[col] = -capHold;
          A.push(row);
          b.push(-sign * pulls[q]);
        }
      }
    });
    // Friction pyramid, inscribed in the cone: eight faces.
    const mu = friction * Math.cos(Math.PI / 8);
    for (let k = 0; k < 8; k++) {
      const c = Math.cos((k * Math.PI) / 4);
      const s = Math.sin((k * Math.PI) / 4);
      const row = new Array(n).fill(0);
      row[0] = c;
      row[1] = -c;
      row[2] = -mu;
      row[3] = s;
      row[4] = -s;
      A.push(row);
      b.push(0);
    }
    const c = new Array(n).fill(0);
    c[5] = 1;
    for (let k = 0; k < PADDED.length; k++) c[6 + k] = 1e-4;
    const x = linprog(c, A, b);
    if (x) R = new THREE.Vector3(x[0] - x[1], x[2], x[3] - x[4]);
  }
  const loaded = Object.fromEntries(PADDED.map((q) => [q, pulls[q] + DM * elbow[q].dot(R)]));
  return { R, demands: demandsFromTorques(loaded, capacities, PADDED), up: R.dot(UP) };
}

// ── wrenches: force and torque through a grip ───────────────────────────────

const SPOKE = 0.5; // dm
const WORLD_AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

/**
 * How the hand moves when each joint turns, per radian: the world velocity of
 * a hand point and the hand's angular velocity. The angular velocity comes
 * from the velocities of three spokes around the point,
 *   ω = Σ rₖ × (vₖ − v₀) / (2e²),
 * so it is read off the actual motion — correct through mirrored parents,
 * where turning an axis vector would flip its sense.
 */
export function handMotion(rig, pose, point, coords = COORDS) {
  pose = rig.withBody(pose);
  rig.update(pose);
  const centre = rig.hand.localToWorld(point.clone());
  const locals = [point.clone(), ...WORLD_AXES.map((a) => rig.hand.worldToLocal(centre.clone().addScaledVector(a, SPOKE)))];
  const positions = (p) => {
    rig.update(p);
    return locals.map((l) => rig.hand.localToWorld(l.clone()));
  };
  const out = {};
  for (const q of coords) {
    const plus = positions({ ...pose, [q]: (pose[q] ?? 0) + EPS });
    const minus = positions({ ...pose, [q]: (pose[q] ?? 0) - EPS });
    const v = plus.map((p, i) => p.sub(minus[i]).divideScalar(2 * EPS));
    const w = new THREE.Vector3();
    WORLD_AXES.forEach((a, k) => w.add(a.clone().multiplyScalar(SPOKE).cross(v[k + 1].clone().sub(v[0]))));
    out[q] = { v: v[0], w: w.divideScalar(2 * SPOKE * SPOKE) };
  }
  rig.update(pose);
  return out;
}

/**
 * Generalised forces, in N·m, of a wrench on the hand: force F (N, world) at
 * the motion's point and torque M (N·m, world). Positive pulls the joint
 * towards +q.
 */
export function wrenchTorques(motion, F, M) {
  return Object.fromEntries(Object.keys(motion).map((q) => [q, DM * F.dot(motion[q].v) + M.dot(motion[q].w)]));
}
