/**
 * From the gym to the model: what an athlete lifts or reads in a simple test
 * becomes the maximum of the action that test measures (strength.js).
 *
 *   lever   kg on the handle or cable × g × the lever arm — how far the load's
 *           line passes from the joint's axis. Where the app has the exercise,
 *           the default arm is read off the model: the largest torque the
 *           exercise's cable puts on that joint per newton over the rep, which
 *           is where the lift sticks. Otherwise it is a length of the rig: the
 *           forearm to the middle of the fist, or the wrist to it.
 *   direct  a reading: the hand dynamometer in kg, or for the trunk a luggage
 *           scale on a strap round the shoulder, in kg (turned into newtons).
 *   torque  N·m typed in — the shoulder's swing has no simple test here yet.
 *
 * Repetitions become a one-rep maximum by Epley's formula, kg × (1 + reps/30).
 * The model's maxima are isometric and a lift is not, so a lift understates
 * them somewhat; it does so for every action alike, so which link is weakest
 * still holds. The athlete's own lever (a longer handle, another pulley) can
 * be typed in instead of the default.
 */

import * as THREE from 'three';
import { HANDLE, Rig } from '../render/rig.js';
import { EXERCISES, RHYTHM, poseAt } from './exercises.js';
import { resistanceLoads } from './mechanics.js';
import { ACTIONS } from './strength.js';

export const G = 9.81;

const strap = (way) => `безмен на ремне через плечо: напарник тянет плечо ${way}, ты держишь в стойке у стола`;

export const TESTS = {
  radialDev: { kind: 'lever', exercise: 'rising', joint: 'dev', how: 'рукоять на тросе, как в упражнении «Подъём»' },
  ulnarDev: { kind: 'lever', exercise: 'rising', joint: 'dev', how: 'та же рукоять, трос тянет вверх, кисть уходит к мизинцу' },
  pronation: { kind: 'lever', exercise: 'pronation', joint: 'pron', how: 'ремень на рукояти, как в упражнении «Пронация»' },
  supination: { kind: 'lever', exercise: 'pronation', joint: 'pron', how: 'та же рукоять, ремень в другую сторону' },
  wristFlex: { kind: 'lever', exercise: 'cupping', joint: 'flex', how: 'трос на рукояти, как в упражнении «Капинг»' },
  wristExt: { kind: 'lever', length: 'hand', how: 'обратный кистевой сгиб: гантель в кисти, предплечье на скамье' },
  elbowFlex: { kind: 'lever', length: 'forearm', how: 'сгибание на бицепс одной рукой, локоть под 90°' },
  elbowExt: { kind: 'lever', length: 'forearm', how: 'разгибание на трицепс на блоке, локоть под 90°' },
  shoulderIR: { kind: 'lever', exercise: 'side', joint: 'ir', how: 'боковое давление на блоке, как в упражнении «Боковое»' },
  shoulderER: { kind: 'lever', length: 'forearm', how: 'ротация плеча наружу на блоке, локоть под 90°' },
  grip: { kind: 'direct', how: 'кистевой динамометр' },
  bodyBack: { kind: 'direct', newtons: true, how: strap('вперёд, через стол') },
  bodyFwd: { kind: 'direct', newtons: true, how: strap('назад, от стола') },
  bodyDown: { kind: 'direct', newtons: true, how: strap('вверх') },
  bodyUp: { kind: 'direct', newtons: true, how: 'напарник давит на плечо сверху через ремень с безменом, ты держишь' },
  bodyLeft: { kind: 'direct', newtons: true, how: strap('вправо') },
  bodyRight: { kind: 'direct', newtons: true, how: strap('влево') },
};

export const testOf = (id) => TESTS[id] ?? { kind: 'torque' };

/** Epley: the one-rep maximum from a set of `reps`. */
export const oneRepMax = (kg, reps = 1) => (reps > 1 ? kg * (1 + reps / 30) : kg);

let levers = null;
/** Default lever arms, metres, by action id (computed once on a probe rig). */
export function defaultLevers() {
  if (levers) return levers;
  const rig = new Rig({ probe: true });
  rig.update({ pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, grip: 0.95 });
  const handle = rig.hand.localToWorld(HANDLE.center.clone());
  const lengths = {
    forearm: rig.forearm.getWorldPosition(new THREE.Vector3()).distanceTo(handle) / 10,
    hand: rig.hand.getWorldPosition(new THREE.Vector3()).distanceTo(handle) / 10,
  };
  // The concentric half of the rep: start, lift, top.
  const samples = [0.02, RHYTHM.up, (RHYTHM.up + RHYTHM.top) / 2, RHYTHM.top];
  levers = {};
  for (const [id, t] of Object.entries(TESTS)) {
    if (t.kind !== 'lever') continue;
    if (t.length) {
      levers[id] = lengths[t.length];
      continue;
    }
    const ex = EXERCISES.find((e) => e.id === t.exercise);
    const cable = ex.variants.find((v) => v.resist.kind === 'cable').resist;
    // Per newton of cable, the generalised force in rig units (dm); × 0.1 is metres.
    levers[id] = Math.max(...samples.map((u) => Math.abs(resistanceLoads(rig, poseAt(ex, u).rad, cable)[t.joint]))) * 0.1;
  }
  return levers;
}

/**
 * An entry as the form keeps it: { kg, reps, lever (m) } for a lever test,
 * { kg } for a reading, { value } for N·m. Returns the maximum in the
 * action's own units (N·m; kg for the grip; N for the trunk).
 */
export function maxFromEntry(id, entry) {
  const t = testOf(id);
  if (t.kind === 'lever') return oneRepMax(entry.kg, entry.reps) * G * (entry.lever ?? defaultLevers()[id]);
  if (t.kind === 'direct') return t.newtons ? entry.kg * G : entry.kg;
  return entry.value;
}

/** The entry that gives a maximum: a single rep at the given (or default) lever. */
export function entryFromMax(id, max, lever = null) {
  const t = testOf(id);
  if (t.kind === 'lever') {
    const arm = lever ?? defaultLevers()[id];
    return { kg: max / (G * arm), reps: 1, lever: arm };
  }
  if (t.kind === 'direct') return { kg: t.newtons ? max / G : max };
  return { value: max };
}

/** How much more to lift (or read) in the test for the maximum to grow from `from` to `to`. */
export function gainInTest(id, from, to, lever = null) {
  const t = testOf(id);
  const action = ACTIONS.find((a) => a.id === id);
  if (t.kind === 'lever') {
    const arm = lever ?? defaultLevers()[id];
    return { amount: (to - from) / (G * arm), unit: 'кг', lever: arm, how: t.how };
  }
  if (t.kind === 'direct') return { amount: t.newtons ? (to - from) / G : to - from, unit: 'кг', how: t.how };
  return { amount: to - from, unit: action.unit ?? 'Н·м', how: null };
}
