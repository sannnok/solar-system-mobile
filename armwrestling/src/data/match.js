/**
 * A match: two right arms locked in a grip across the table.
 *
 * The opponent is the same rig turned 180° about the vertical — not mirrored:
 * a mirror image of a right arm is a left arm. Both rigs are built in their
 * own (mirrored) rig space exactly as the visual ones are, so every number
 * here is in world space and both athletes share it.
 *
 * Statics, step by step:
 *  1. Lock. The grip is a lock, not a point: the two grip points meet and the
 *     palms face each other. All ten joints of both arms are solved together
 *     (damped least squares), each staying as close to its technique as it
 *     can. Two different techniques therefore meet halfway — a hooker and a
 *     toproller cannot both keep their own wrist rotation in one grip.
 *  2. Effort. Each technique pushes the other hand: a force (pull towards
 *     yourself, up, to your pad…) and twists through the athlete's own joints
 *     (supinate, pronate, cup, rise), as a torque along the hand's actual
 *     rotation for that joint. Per newton of pull.
 *  3. Contest. Through the grip, what one hand feels is minus what the other
 *     does (Newton's third law). The contested wrench on my hand is
 *     W = (E_opp − E_me) / 2: where both pull against each other it is the
 *     full pull, where they twist the same way it cancels — two hooks turn the
 *     grip in the same direction, so nobody fights over supination.
 *  4. Capacity. Virtual work gives each joint's torque per newton of W. The
 *     fingers are a link too: they hold whatever pulls the palms apart, slides
 *     the other hand out past the fingertips, or peels the grip open with a
 *     twist — and how much of the athlete's grip strength they can use depends
 *     on where the other hand sits in them. The largest W an athlete holds is
 *     limited by the first link to reach its maximum (strength.js). The weaker
 *     athlete breaks there; the other's ratio is the margin.
 *
 *  5. Shoulder and trunk. Each elbow stays on its pad; the shoulder swings
 *     and the body carries it. The pad pushes the elbow up and holds it by
 *     friction, and each athlete leans on it as suits his weakest link
 *     (mechanics.js, padLinks): what the pad does not take, the shoulder's
 *     flexors, extensors and adductors and the trunk do.
 *
 * It explains a lock-up, it does not predict a match: grip geometry, the
 * finger model and the trunk's maxima are estimates we have not calibrated,
 * and the start and fatigue are not in it.
 */

import * as THREE from 'three';
import { BASE_SIZE, Rig } from '../render/rig.js';
import { ELBOW_RIGHT, tableLayout, touchPadFromElbow } from '../render/stage.js';
import { JOINTS, SHOULDER_COORDS, TRUNK_COORDS, demandsFromTorques, elbowMotion, handMotion, padLinks, trunkAlone, trunkLoads, wrenchTorques } from './mechanics.js';
import { ACTIONS, ACTION_MUSCLES, TYPICAL } from './strength.js';
import { calibrate, holdWithMuscles, momentArms } from './muscleModel.js';
import { leastSquares } from './lsq.js';
import { FreeArm, pegLimit, pegLinks, pegSites } from './peg.js';

export const PAD_DISTANCE = 3.2; // dm, elbow to elbow along the table
/**
 * How far the opponent's elbow sits to my left, dm. On a WAF right-arm table
 * the elbow pads sit diagonally, each off the centre line to its athlete's
 * right; each elbow is on its pad's inner part, ELBOW_RIGHT of the centre line
 * (render/stage.js), so the elbows are 2 × ELBOW_RIGHT apart across the table.
 */
export const PAD_LATERAL = 2 * ELBOW_RIGHT;

/**
 * The touch pad the loser is pinned on — the winner's, to the winner's left —
 * from the winner's elbow: dm to his left and forward, and its top's height
 * (world y). WAF rules, 5.3.2: a pin is any part of the loser's hand from the
 * natural wrist line to the fingertips touching or going below the pad.
 */
const TOUCH = touchPadFromElbow(tableLayout(PAD_DISTANCE, PAD_LATERAL).elbowForward.me);
/** Where the grip is aimed in a pin: this far over the pad's top, dm, and then lower if it takes that. */
const PIN_ABOVE = 0.4;
/** Hand-local points from the wrist line to the curled fingers, dm: what may touch the pad. */
const HAND_POINTS = [];
for (const y of [0, 0.45, 0.9]) for (const x of [-0.12, 0.12]) for (const z of [-0.32, 0.32]) HAND_POINTS.push(new THREE.Vector3(x, y, z));
for (const z of [-0.3, 0, 0.3]) HAND_POINTS.push(new THREE.Vector3(-0.25, 1.05, z));
const DEG = Math.PI / 180;
const G = 9.81;
const GRIP_ACTION = ACTIONS.find((a) => a.id === 'grip');

/**
 * `pose` in degrees (sflex − puts the shoulder up over the arm, + down behind
 * it); `pull` in rig space (−z towards yourself, −x towards your pad, +y up);
 * `twist` in metres of torque per newton of pull, through the athlete's own
 * joints (+ pronation, flexion, radial deviation).
 */
export const TECHNIQUES = [
  {
    id: 'hook',
    label: 'Крюк',
    pose: { pron: -30, flex: 28, dev: 0, elbow: 8, ir: 6, sflex: 0, hadd: 0, grip: 0.95 },
    pull: [-0.45, -0.1, -1],
    twist: { pron: -0.025, flex: 0.02 },
  },
  {
    id: 'top',
    label: 'Верх',
    pose: { pron: 30, flex: 8, dev: 18, elbow: -6, ir: -6, sflex: 0, hadd: 0, grip: 0.95 },
    pull: [0.05, 0.6, -1],
    twist: { pron: 0.03, dev: 0.02, flex: 0.005 },
  },
  {
    id: 'side',
    label: 'Боковое',
    pose: { pron: -10, flex: 20, dev: 0, elbow: 0, ir: 12, sflex: 0, hadd: 0, grip: 0.95 },
    pull: [-1, -0.15, -0.25],
    twist: { flex: 0.015, pron: -0.01 },
  },
  {
    // The press (triceps or flop-wrist press): the shoulder goes up over the
    // hand and behind it (to the athlete's right, so the push to the pad runs
    // along the forearm's arc), the elbow opens, the wrist gives back, and the
    // triceps, the chest and the body's weight push the other hand down to the pad.
    id: 'press',
    label: 'Пресс',
    pose: { pron: 0, flex: -15, dev: 5, elbow: -20, ir: 20, sflex: -25, hadd: 20, grip: 0.95 },
    pull: [-1, -0.6, 0],
    twist: { pron: 0.01 },
  },
];

/**
 * The grip, as the athletes set it and fight for it.
 *   depth     0 = on the fingers … 1 = deep, palm in palm. The referee sets it.
 *   height    cm, + = your hand sits higher: you bear near his fingertips,
 *             a long lever on his wrist, and he holds you with his fingertips.
 *   rotation  where the locked hands are turned, as the mean rotation of the
 *             two forearms in degrees: − towards the hook (supination), + over
 *             the top (pronation). Two right forearms stand nearly upright and
 *             turn the same way about the vertical, so a locked grip has one
 *             rotation, not two — whoever wins it turns both. `null` lets the
 *             techniques settle it between them.
 *   straps    wrists strapped: the strap, not the fingers, holds the hands
 *             together, and the load passes near the wrists.
 */
export const DEFAULT_GRIP = { depth: 0.5, height: 0, rotation: null, straps: false };
export const GRIP_PARAMS = [
  { key: 'depth', label: 'Глубина', min: 0, max: 1, step: 0.05 },
  { key: 'height', label: 'Высота кисти', min: -3, max: 3, step: 0.25 },
  { key: 'rotation', label: 'Поворот замка', min: -40, max: 40, step: 2 },
];

// Where the other hand bears on yours, by how far along your hand (y, wrist 0,
// knuckles 1.0): off the palm (x, palm side −) and across it (z, thumb side −).
// The hands meet web to web — the crotch of one thumb in the crotch of the other —
// so the thumbs end up side by side over the top and lock, and each hand's
// fingers reach past the other hand to wrap its far edge. A shallow grip slides
// the meeting point out along the index finger; a deep one down into the heel.
const PROFILE = [
  [0.25, -0.1],
  [0.6, -0.3], // deep: webs jammed together, heels of the palms touching
  [0.8, -0.33], // middle
  [1.0, -0.42], // on the fingers: the index knuckle
  [1.15, -0.5], // fingertips
];
const WEB = [
  [0.25, -0.3],
  [0.6, -0.45],
  [0.8, -0.4],
  [1.0, -0.27],
  [1.15, -0.2],
];
// Where the force goes through: the centre of pressure, in the middle of the palm
// where the two palms overlap (and out on the fingers in a shallow grip). The webs
// say where the hands sit; this says where they push.
const BEAR = [
  [0.25, -0.05],
  [0.6, -0.16],
  [0.8, -0.25],
  [1.0, -0.42],
  [1.15, -0.5],
];
// Share of full grip strength the fingers can use, by where the other hand sits in them:
// wrapped all round it like a dynamometer handle, down to a fingertip pinch.
const HOLD = [
  [0.62, 1],
  [0.8, 0.8],
  [1.0, 0.5],
  [1.15, 0.3],
];
// Width of the contact (m) that a twist must be resisted across: a full palm or a strip of fingers.
const PATCH = [
  [0.62, 0.075],
  [1.0, 0.04],
  [1.15, 0.03],
];
const DEPTH_Y = [1.0, 0.6]; // depth 0 → 1
/**
 * Where the humerus is read, dm above the elbow along the shaft: the distal
 * third, where arm-wrestling fractures run and where Kruczyński et al. (2012)
 * found the peak stress of the torsional load (about 115 mm above the elbow).
 */
const HUMERUS_SECTION = 1.15;
const PINCH = 0.25; // key pinch as a share of the dynamometer grip
const STRAP_Y = 0.42;
const Y_RANGE = [0.25, 1.15];

const table = (rows, y) => {
  if (y <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) {
    if (y <= rows[i][0]) {
      const [y0, v0] = rows[i - 1];
      const [y1, v1] = rows[i];
      return v0 + ((v1 - v0) * (y - y0)) / (y1 - y0);
    }
  }
  return rows[rows.length - 1][1];
};

/** Hand-local points where the two hands meet, web to web, for each athlete. */
export function gripPoints(grip) {
  const base = grip.straps ? STRAP_Y : DEPTH_Y[0] + (DEPTH_Y[1] - DEPTH_Y[0]) * grip.depth;
  // One hand `height` cm above the other moves the meeting point half of that
  // along each hand, one towards the wrist and the other towards the fingers.
  const shift = 0.05 * grip.height; // cm → dm, half each
  const clamp = (y) => THREE.MathUtils.clamp(y, Y_RANGE[0], Y_RANGE[1]);
  const yMe = clamp(base - shift);
  const yOpp = clamp(base + shift);
  return {
    me: new THREE.Vector3(table(PROFILE, yMe), yMe, table(WEB, yMe)),
    opp: new THREE.Vector3(table(PROFILE, yOpp), yOpp, table(WEB, yOpp)),
    bearMe: new THREE.Vector3(table(BEAR, yMe), yMe, 0),
    bearOpp: new THREE.Vector3(table(BEAR, yOpp), yOpp, 0),
  };
}

/** Where the lock turns when nobody wins the rotation: halfway between the two techniques. */
export function naturalRotation(me, opp) {
  const a = TECHNIQUES.find((t) => t.id === me).pose.pron;
  const b = TECHNIQUES.find((t) => t.id === opp).pose.pron;
  return Math.round((a + b) / 2);
}

export const PROFILES = [
  { id: 'same', label: 'Как ты' },
  { id: 'typical', label: 'Типичный' },
  { id: 'toproller', label: 'Верховик', scale: { radialDev: 1.6, pronation: 1.5, wristFlex: 1.3, wristExt: 1.2, grip: 1.3 } },
  { id: 'hooker', label: 'Крюковой', scale: { elbowFlex: 1.4, supination: 1.4, wristFlex: 1.3, shoulderIR: 1.4 } },
  { id: 'stronger', label: 'Сильнее на 30%', all: 1.3 },
  { id: 'custom', label: 'Мой соперник' },
];

/** The opponent's maxima for a profile; `custom` is the one the athlete entered for a real opponent. */
export function profileCaps(id, mine, custom = null) {
  const p = PROFILES.find((x) => x.id === id) ?? PROFILES[0];
  if (p.id === 'same') return { ...mine };
  if (p.id === 'custom') return { ...TYPICAL, ...(custom ?? {}) };
  if (p.all) return Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, v * p.all]));
  const base = { ...TYPICAL };
  for (const [k, f] of Object.entries(p.scale ?? {})) base[k] *= f;
  return base;
}

const toRad = (pose) => Object.fromEntries(Object.entries(pose).map(([k, v]) => [k, k === 'grip' ? v : v * DEG]));
const toDeg = (pose) => Object.fromEntries(Object.entries(pose).map(([k, v]) => [k, k === 'grip' ? v : v / DEG]));

/** A probe rig placed the way main.js places the visual one. */
function place(opponent) {
  const rig = new Rig({ probe: true });
  const outer = new THREE.Group();
  const mirror = new THREE.Group();
  mirror.scale.x = -1;
  outer.add(mirror);
  mirror.add(rig.root);
  if (opponent) {
    outer.rotation.y = Math.PI;
    outer.position.set(PAD_LATERAL, 0, PAD_DISTANCE);
  }
  outer.updateMatrixWorld(true);
  return { rig, outer };
}

/**
 * One athlete's links per unit of the contested wrench, signed: the
 * generalised load on each arm coordinate (N·m) and, the pad's push taken as
 * the solve shares it, on the shoulder and trunk ones (N·m, N); and the
 * fingers' load against what they hold (N), or null with straps.
 */
function unitLoads(per, pad, finger, straps) {
  const loads = Object.fromEntries(JOINTS.map((q) => [q, per[q]]));
  for (const d of pad.demands) loads[d.joint] = -d.action.sign * d.torque;
  return { loads, grip: straps ? null : { load: finger.load, max: finger.max } };
}

/** The coordinates a lock can move: the arm's joints and the shoulder's swing (the body follows the elbow pin). */
const ARM = [...JOINTS, ...SHOULDER_COORDS];
/** How stiffly each technique keeps its own joint angles while the arms settle into one grip. */
const STIFF = { pron: 0.5, flex: 0.8, dev: 0.8, elbow: 0.6, ir: 0.6, sflex: 1.2, hadd: 1.2 };
const GAP = 10; // weight of a decimetre of gap against a radian of departure
const FACE = 6; // weight of the palms not facing each other
const TURN = 8; // weight of a radian off the set rotation of the lock
const GOAL = 3; // weight of a decimetre between the lock and where the winner drives it
/**
 * Weight of a decimetre of shoulder travel in a break or a pin. The elbow is
 * pinned on its pad, so the trunk carrying the shoulder would otherwise move
 * for free, and the solver would swing the whole arm about the elbow with the
 * shoulder (cheap horizontal adduction): the hand going one way and the trunk
 * the other. The loser's shoulder is held like this; the winner's on his
 * chest (the scapula) and in the world except along his drive, so his trunk
 * moves where it pushes and does not give ground.
 */
const TRUNK = 1;
const PALM = new THREE.Vector3(-1, 0, 0); // hand-local, out of the palm
const ALONG = new THREE.Vector3(0, 1, 0); // hand-local, wrist to fingers

/**
 * Signed angle between the two hands' long axes, measured in the plane of the
 * palms about the normal out of my palm: how the hands cross in the clasp.
 */
export function crossing(nMe, nOpp, uMe, uOpp) {
  const n = nMe.clone().sub(nOpp).normalize();
  const a = uMe.clone().addScaledVector(n, -uMe.dot(n));
  const b = uOpp.clone().addScaledVector(n, -uOpp.dot(n));
  return Math.atan2(a.clone().cross(b).dot(n), a.dot(b));
}
export const CLASP = { cross: null, weight: 3 };

/** Anatomical ranges, radians, in the rig's joint coordinates (see strength.js for signs). */
const LIMITS = {
  pron: [-85 * DEG, 85 * DEG],
  flex: [-70 * DEG, 80 * DEG],
  dev: [-35 * DEG, 25 * DEG],
  // +45° past the rest pose is 151° of flexion, about as far as the soft tissue lets
  // an elbow close; the muscles' lines of action are checked up to there.
  elbow: [-60 * DEG, 45 * DEG],
  ir: [-60 * DEG, 70 * DEG],
  sflex: [-45 * DEG, 45 * DEG],
  hadd: [-45 * DEG, 45 * DEG],
  // The trunk about the hips (rig.js), standing at the table: twist, side bend,
  // forward and back (thoracolumbar ranges, roughly).
  turn: [-40 * DEG, 40 * DEG],
  bend: [-30 * DEG, 30 * DEG],
  lean: [-25 * DEG, 45 * DEG],
};
const LIMIT = 20;

/** How far a link gives way in the break animation, radians. */
const YIELD = { pron: 45 * DEG, flex: 50 * DEG, dev: 35 * DEG, elbow: 40 * DEG, ir: 70 * DEG, sflex: 30 * DEG, hadd: 30 * DEG };
/** How far the trunk gives way when it is the weak link, dm: the shoulder is dragged along. */
const YIELD_BODY = 1.2;
const DRIVE = 2.2; // dm the winner drives the lock through the break
/**
 * How the winner shares the drive among his coordinates — the arm's and his
 * trunk's turns about the hips. A link that shortens is weaker the faster it
 * goes (Hill; data/bout.js), so the lock goes fastest when he moves with the
 * links that have room and keeps still the ones at his limit. A step's cost
 * per radian is DRIVE_COST over the coordinate's room: 1 less its link's
 * share of his most loaded one in the pose he is in (the trunk's turns with
 * his free hand on the peg, peg.js), never under DRIVE_ROOM. Only pushing:
 * the other way, giving ground, costs as at his limit (#driveCosts).
 */
const DRIVE_COST = 0.3;
const DRIVE_ROOM = 0.1;
const DRIVEN = [...ARM, ...TRUNK_COORDS];
const STILL = { turn: 0, bend: 0, lean: 0 };
const weigh = (c, dx) => (typeof c === 'function' ? c(dx) : c);

export class MatchSolver {
  constructor() {
    this.me = place(false);
    this.opp = place(true);
    // Each one's other arm, on his peg (peg.js): only for the trunk's report.
    this.me.free = new FreeArm(this.me.outer);
    this.opp.free = new FreeArm(this.opp.outer);
  }

  #point(side, pose, at) {
    side.rig.update(pose);
    return side.rig.hand.localToWorld(at.clone());
  }

  #palm(side) {
    return PALM.clone().transformDirection(side.rig.hand.matrixWorld);
  }

  /**
   * Bring the hands into one lock: grip points together, palms facing.
   * `free` lists the [pose, key] pairs that may move; each is pulled back
   * towards `target` (same pose shape) with `stiff` per radian (its
   * technique's stiffness unless given).
   */
  #lock(poseMe, poseOpp, atMe, atOpp, free, target, { face = true, rotation = null, goal = null, shoulders = [], stiff = (p, k) => STIFF[k], hold = GAP } = {}) {
    const residual = (x) => {
      free.forEach(([p, k], i) => (p[k] = x[i]));
      const out = [];
      // Shoulders carried to `at`: a trunk that gives way is dragged there
      // (GOAL); one that holds is kept near where it was (TRUNK) in the world;
      // one that drives, on his chest and in the world except along his drive.
      // Each rig is posed once, for its hand and its shoulders.
      const held = (side, pose) =>
        shoulders.forEach(({ side: who, at, chest, drive, weight }, i) => {
          if (who !== side) return;
          // `chest`: held where it was on the chest (#chest), which may turn about the hips.
          const off = chest ? this.#chest(side, pose).sub(chest) : side.rig.body.getWorldPosition(new THREE.Vector3()).sub(at);
          // `drive`: free to go that way (a unit vector), held every other way.
          if (drive) off.addScaledVector(drive, -Math.max(0, off.dot(drive)));
          out.splice(3 * i, 3, off.x * weight, off.y * weight, off.z * weight);
        });
      out.length = 3 * shoulders.length;
      const a = this.#point(this.me, poseMe, atMe);
      held(this.me, poseMe);
      const nMe = this.#palm(this.me);
      const uMe = ALONG.clone().transformDirection(this.me.rig.hand.matrixWorld);
      const b = this.#point(this.opp, poseOpp, atOpp);
      held(this.opp, poseOpp);
      const nOpp = this.#palm(this.opp);
      const uOpp = ALONG.clone().transformDirection(this.opp.rig.hand.matrixWorld);
      if (CLASP.cross !== null) out.push((crossing(nMe, nOpp, uMe, uOpp) - CLASP.cross) * CLASP.weight);
      if (goal) {
        const off = a.clone().sub(goal);
        out.push(off.x * GOAL, off.y * GOAL, off.z * GOAL);
      }
      const gap = a.sub(b);
      out.push(gap.x * hold, gap.y * hold, gap.z * hold);
      if (face) {
        const n = nMe.add(nOpp);
        out.push(n.x * FACE, n.y * FACE, n.z * FACE);
      }
      if (rotation !== null) out.push(((poseMe.pron + poseOpp.pron) / 2 - rotation) * TURN);
      free.forEach(([p, k], i) => out.push((x[i] - target(p)[k]) * stiff(p, k, x[i] - target(p)[k])));
      // A joint past its anatomical range pushes back hard.
      free.forEach(([, k], i) => out.push((Math.max(0, x[i] - LIMITS[k][1]) + Math.min(0, x[i] - LIMITS[k][0])) * LIMIT));
      return out;
    };
    leastSquares(
      free.map(([p, k]) => p[k]),
      residual,
    );
  }

  /**
   * What the humerus carries at HUMERUS_SECTION: everything distal to it — the
   * other hand's wrench on this hand (F, M at the contact point) and the pad's
   * push R at the elbow — taken about the section's centre on the shaft. The
   * twist about the shaft is the internal-rotation load itself; the rest of
   * the moment bends it. Newtons and newton-metres.
   */
  #humerus(side, pose, F, M, R, contact) {
    side.rig.update(side.rig.withBody(pose));
    const shoulder = side.rig.upper.getWorldPosition(new THREE.Vector3());
    const elbow = side.rig.forearm.getWorldPosition(new THREE.Vector3());
    const axis = elbow.clone().sub(shoulder).normalize();
    const at = elbow.clone().addScaledVector(axis, -HUMERUS_SECTION);
    const moment = M.clone()
      .add(contact.clone().sub(at).multiplyScalar(0.1).cross(F))
      .add(elbow.clone().sub(at).multiplyScalar(0.1).cross(R));
    const torsion = moment.dot(axis);
    const force = F.clone().add(R);
    const axial = force.dot(axis);
    return {
      at,
      torsion: Math.abs(torsion),
      bending: moment.clone().addScaledVector(axis, -torsion).length(),
      axial,
      shear: force.clone().addScaledVector(axis, -axial).length(),
    };
  }

  /** Effort wrench an athlete applies on the other's hand, per newton of pull. */
  #effort(side, tech, motion) {
    const F = new THREE.Vector3(...tech.pull).normalize().transformDirection(side.rig.root.matrixWorld);
    const M = new THREE.Vector3();
    for (const [q, k] of Object.entries(tech.twist)) M.addScaledVector(motion[q].w.clone().normalize(), k);
    return { F, M };
  }

  /**
   * What the fingers carry per newton of contest, and what they can carry.
   * The palms can only push; whatever pulls them apart, slides the other hand
   * out past the fingertips or peels the grip open is held by fingers. Both
   * athletes' fingers share the separation and the peel; the slide is each
   * one's own. The strap, when there is one, takes it all.
   */
  #fingers(W, poseMe, poseOpp, at, caps) {
    this.me.rig.update(poseMe);
    const nMe = this.#palm(this.me);
    const uMe = ALONG.clone().transformDirection(this.me.rig.hand.matrixWorld);
    this.opp.rig.update(poseOpp);
    const nOpp = this.#palm(this.opp);
    const uOpp = ALONG.clone().transformDirection(this.opp.rig.hand.matrixWorld);
    const n = nMe.clone().sub(nOpp).normalize(); // shared palm normal, out of my palm
    const separation = Math.max(0, W.F.dot(n));
    const peel = W.M.clone().addScaledVector(n, -W.M.dot(n)).length();
    const patch = table(PATCH, (at.me.y + at.opp.y) / 2);
    const side = (u, F, y, capKg) => {
      const flat = u.clone().addScaledVector(n, -u.dot(n)).normalize();
      const slide = Math.max(0, F.dot(flat));
      const load = 0.5 * separation + slide + (0.5 * peel) / patch;
      const hold = table(HOLD, y);
      const max = hold * (capKg ?? GRIP_ACTION.typical) * G;
      return { load, max, hold, slide };
    };
    const me = side(uMe, W.F, at.me.y, caps.me.grip);
    const opp = side(uOpp, W.F.clone().negate(), at.opp.y, caps.opp.grip);
    // The rest of the grip, per newton: the palms take what presses them
    // together; the thumbs and their webs take the slide into the crotch of the
    // thumb and the turn of one palm on the other.
    const flat = W.F.clone().addScaledVector(n, -W.F.dot(n)).length();
    const palm = Math.max(0, -W.F.dot(n));
    const thumbs = Math.max(0, flat - me.slide - opp.slide) + Math.abs(W.M.dot(n)) / patch;
    return { separation, peel, patch, me, opp, palm, thumbs };
  }

  /**
   * Solve a lock-up. `grip` is { depth, height, rotation, straps } (see
   * DEFAULT_GRIP); `pad: false` takes the elbow pads away, to compare;
   * `split` weighs the two intents in the contested direction (0.5: even);
   * `sizeMe`, `sizeOpp` are each athlete's lengths in cm (render/rig.js, BASE_SIZE);
   * `trunk: false` skips what the trunks hold about the hips (a report), for
   * the solves that only need the margin. Everything returned is in world space.
   */
  solve({ me, opp, grip = DEFAULT_GRIP, capsMe, capsOpp, pad = true, split = 0.5, sizeMe = null, sizeOpp = null, trunk = true }) {
    const techMe = TECHNIQUES.find((t) => t.id === me);
    const techOpp = TECHNIQUES.find((t) => t.id === opp);
    const g = { ...DEFAULT_GRIP, ...grip };
    const at = gripPoints(g);

    // 0. Each athlete's lengths. The elbows sit as far apart as the forearms and hands
    // reach, so a pair twice the size locks at the same angles.
    const sizes = { me: { ...BASE_SIZE, ...(sizeMe ?? {}) }, opp: { ...BASE_SIZE, ...(sizeOpp ?? {}) } };
    this.me.rig.setSize(sizes.me);
    this.opp.rig.setSize(sizes.opp);
    const reach = (z) => z.forearm + z.hand;
    const scale = (reach(sizes.me) + reach(sizes.opp)) / (2 * reach(BASE_SIZE));
    const elbows = PAD_DISTANCE * scale;

    // 1. Lock: both arms settle into one grip, then a tiny shift closes any rounding gap.
    this.opp.outer.position.set(PAD_LATERAL * scale, 0, elbows);
    this.opp.outer.updateMatrixWorld(true);
    const targetMe = toRad(techMe.pose);
    const targetOpp = toRad(techOpp.pose);
    const rotation = g.rotation === null ? null : g.rotation * DEG;
    const poseMe = { ...targetMe };
    const poseOpp = { ...targetOpp };
    if (rotation !== null) poseMe.pron = poseOpp.pron = rotation;
    const free = [...ARM.map((k) => [poseMe, k]), ...ARM.map((k) => [poseOpp, k])];
    this.#lock(poseMe, poseOpp, at.me, at.opp, free, (p) => (p === poseMe ? targetMe : targetOpp), { rotation });
    const dock = this.#point(this.me, poseMe, at.me);
    const mismatch = dock.clone().sub(this.#point(this.opp, poseOpp, at.opp));
    this.opp.outer.position.add(mismatch);
    this.opp.outer.updateMatrixWorld(true);
    this.me.rig.update(poseMe);
    const nMe = this.#palm(this.me);
    this.opp.rig.update(poseOpp);
    const facing = -nMe.dot(this.#palm(this.opp));

    const statics = this.#statics(poseMe, poseOpp, { techMe, techOpp, g, at, capsMe, capsOpp, pad, split, trunk });
    return {
      settings: { me, opp, capsMe, capsOpp, pad, split },
      grip: g,
      sizes,
      elbows,
      at,
      poses: { me: toDeg(poseMe), opp: toDeg(poseOpp), meRad: poseMe, oppRad: poseOpp },
      targets: { me: targetMe, opp: targetOpp },
      offset: this.opp.outer.position.clone(),
      mismatch: mismatch.length(),
      facing,
      rotation: (poseMe.pron + poseOpp.pron) / 2 / DEG,
      dock,
      ...statics,
    };
  }

  /**
   * The statics of a lock whose poses are given (the rigs' sizes and the
   * opponent's place already set): where the force goes, the contested
   * wrench, every link of both athletes per unit of it and at the limit, the
   * grip's zones, the pads and the humeri. solve() calls it at the settled
   * lock; boutPath() along the way a lock gives.
   */
  #statics(poseMe, poseOpp, { techMe, techOpp, g, at, capsMe, capsOpp, pad, split, trunk = false }) {
    // The force goes through one world point, the centre of pressure halfway
    // between the two palms' bearing points; each hand carries it at the spot of
    // its own that sits there.
    const contact = this.#point(this.me, poseMe, at.bearMe)
      .add(this.#point(this.opp, poseOpp, at.bearOpp))
      .multiplyScalar(0.5);
    this.me.rig.update(poseMe);
    const bear = { me: this.me.rig.hand.worldToLocal(contact.clone()) };
    this.opp.rig.update(poseOpp);
    bear.opp = this.opp.rig.hand.worldToLocal(contact.clone());

    // 2–3. Efforts and the contested wrench on my hand.
    const motionMe = handMotion(this.me.rig, poseMe, bear.me);
    const motionOpp = handMotion(this.opp.rig, poseOpp, bear.opp);
    const eMe = this.#effort(this.me, techMe, motionMe);
    const eOpp = this.#effort(this.opp, techOpp, motionOpp);
    // `split` is the opponent's share in setting the contested direction: 0.5 is
    // the even mix of the two intents, the hypothesis everything else rests on.
    const W = {
      F: eOpp.F.clone().multiplyScalar(split).addScaledVector(eMe.F, -(1 - split)),
      M: eOpp.M.clone().multiplyScalar(split).addScaledVector(eMe.M, -(1 - split)),
    };

    // 4. Every link per newton of W, and how far each athlete can go.
    const perMe = wrenchTorques(motionMe, W.F, W.M);
    const perOpp = wrenchTorques(motionOpp, W.F.clone().negate(), W.M.clone().negate());
    const fingers = this.#fingers(W, poseMe, poseOpp, at, { me: capsMe, opp: capsOpp });
    // 5. The shoulder and the trunk, each elbow on its pad (per newton: everything scales with W).
    const elbowMe = elbowMotion(this.me.rig, poseMe);
    const elbowOpp = elbowMotion(this.opp.rig, poseOpp);
    const padMe = padLinks(perMe, elbowMe, capsMe, { pad });
    const padOpp = padLinks(perOpp, elbowOpp, capsOpp, { pad });
    const links = (per, caps, finger, pad, s) => {
      const list = demandsFromTorques(
        Object.fromEntries(JOINTS.map((q) => [q, per[q] * s])),
        caps,
      );
      for (const d of pad.demands) list.push({ ...d, torque: d.torque * s, share: d.share * s });
      if (!g.straps) {
        const load = finger.load * s;
        list.push({ joint: 'grip', action: GRIP_ACTION, torque: load, max: finger.max, share: load / finger.max, unit: 'Н' });
      }
      return list.sort((a, b) => b.share - a.share);
    };
    const limit = (per, caps, finger, pad) => 1 / Math.max(links(per, caps, finger, pad, 1)[0].share, 1e-9);
    const sMe = limit(perMe, capsMe, fingers.me, padMe);
    const sOpp = limit(perOpp, capsOpp, fingers.opp, padOpp);
    const s = Math.min(sMe, sOpp);
    const margin = sMe / sOpp - 1;

    // Where the grip holds at that force, in newtons: palm on palm, each one's
    // fingers on the back of the other's hand (or the strap), the thumb lock.
    // The thumbs share theirs; each holds it with a pinch of about a quarter of
    // his grip — the lock loads their muscles but does not decide the match,
    // since a push into the crotch of the thumb goes into bone.
    const pinch = (caps) => PINCH * (caps.grip ?? GRIP_ACTION.typical) * G;
    const zones = {
      palm: fingers.palm * s,
      me: g.straps ? 0 : fingers.me.load * s,
      opp: g.straps ? 0 : fingers.opp.load * s,
      strap: g.straps ? (fingers.me.load + fingers.opp.load) * s : 0,
      thumbs: fingers.thumbs * s,
      thumbShare: {
        me: (0.5 * fingers.thumbs * s) / pinch(capsMe),
        opp: (0.5 * fingers.thumbs * s) / pinch(capsOpp),
      },
    };

    return {
      contact,
      bear,
      efforts: { me: eMe, opp: eOpp },
      wrench: W,
      fingers,
      zones,
      // The pad's push on each elbow at that force, newtons (world).
      pads: { me: padMe.R.clone().multiplyScalar(s), opp: padOpp.R.clone().multiplyScalar(s) },
      // What each humerus carries there, in its distal third.
      humerus: {
        me: this.#humerus(this.me, poseMe, W.F.clone().multiplyScalar(s), W.M.clone().multiplyScalar(s), padMe.R.clone().multiplyScalar(s), contact),
        opp: this.#humerus(this.opp, poseOpp, W.F.clone().multiplyScalar(-s), W.M.clone().multiplyScalar(-s), padOpp.R.clone().multiplyScalar(s), contact),
      },
      // s scales the contested wrench W, whose force part is shorter than a unit
      // where the two intents do not oppose fully; the hands press on each other
      // with s·|W.F|, and that is the force a match breaks at.
      newtons: s,
      contactN: s * W.F.length(),
      kg: (s * W.F.length()) / G,
      sMe,
      sOpp,
      // Per unit of the contested load, for the muscle layer (muscles()).
      unit: { per: { me: perMe, opp: perOpp }, elbow: { me: elbowMe, opp: elbowOpp } },
      // Every link per unit of W, for the bout (boutPath): signed generalised
      // loads of the arm, shoulder and trunk coordinates, and the fingers.
      perUnit: { me: unitLoads(perMe, padMe, fingers.me, g.straps), opp: unitLoads(perOpp, padOpp, fingers.opp, g.straps) },
      margin,
      winner: Math.abs(margin) < 0.03 ? 'even' : margin > 0 ? 'me' : 'opp',
      me: links(perMe, capsMe, fingers.me, padMe, s),
      opp: links(perOpp, capsOpp, fingers.opp, padOpp, s),
      // What each trunk holds about the hips at that force, N·m (mechanics.js,
      // trunkLoads): the arm's part, the upper body's weight and both, each as
      // a share of the trunk's own maxima, and the contact force (kg) at which
      // the trunk alone would give out. A report: the trunk's turns are not
      // links yet. For the settled lock (`trunk: true`), and for the winner
      // ('me' | 'opp') along a break, where it prices his steps (#driveCosts).
      trunk: trunk ? this.#trunks(poseMe, poseOpp, bear, W, s, padMe, padOpp, capsMe, capsOpp, trunk === true ? ['me', 'opp'] : [trunk]) : null,
    };
  }

  #trunks(poseMe, poseOpp, bear, W, s, padMe, padOpp, capsMe, capsOpp, who = ['me', 'opp']) {
    const kg = (scale) => (scale * W.F.length()) / G;
    // The table sits centred between the elbows; the pegs stand midway along it.
    const sites = pegSites(this.opp.outer.position);
    // `sign`: which way W acts on him, and which way his left and forward point (+1 me, −1 him).
    const side = (who, pose, sign, pad, caps) => {
      const loads = trunkLoads(this[who].rig, pose, bear[who], W.F.clone().multiplyScalar(sign * s), W.M.clone().multiplyScalar(sign * s), pad.R.clone().multiplyScalar(s));
      const { scale, link } = trunkAlone(loads, s);
      return { ...loads, aloneLimit: { newtons: scale, kg: kg(scale), link }, peg: this.#peg(who, pose, sign, loads, s, caps, sites[who], kg) };
    };
    return {
      me: who.includes('me') ? side('me', poseMe, 1, padMe, capsMe) : null,
      opp: who.includes('opp') ? side('opp', poseOpp, -1, padOpp, capsOpp) : null,
    };
  }

  /**
   * The free hand on its peg as the trunk's second support (peg.js): where
   * the arm holds it, the peg's push on the hand (`force`, N, world) and what
   * the hand does to the peg in his own frame (`hand`: towards himself, to
   * his left, down, N), every link's load and share with it — the trunk's
   * turns (N·m, the peg's part added) and the free arm's joints — and the
   * contact force at which the trunk with the peg would give out.
   */
  #peg(who, pose, sign, loads, s, caps, site, kg) {
    const reach = this[who].free.reach(this[who].rig, pose, site);
    const held = pegLinks(loads, reach, caps);
    const limit = pegLimit(loads, s, reach, caps);
    const hand = held.P.clone().negate();
    return {
      at: reach.at,
      shoulder: reach.shoulder,
      root: reach.root,
      pose: reach.pose,
      gap: reach.gap,
      tilt: reach.tilt,
      sink: reach.sink,
      force: held.P,
      hand: { back: -sign * hand.z, left: sign * hand.x, down: -hand.y },
      loads: held.loads,
      shares: held.shares,
      share: held.share,
      limit: { newtons: limit.scale, kg: kg(limit.scale), link: limit.link },
    };
  }

  /**
   * The same lock held by muscles instead of independent joint maxima
   * (muscleModel.js): each athlete's muscles calibrated to his maxima, their
   * moment arms at his pose in the lock, the load shared by min/max with the
   * pad, the trunk and the fingers. Returns each one's limit (the scale of W
   * he holds), every muscle's activation at it, how well the calibration met
   * his maxima, and the margin.
   */
  muscles(result, { capsMe, capsOpp }) {
    const out = {};
    for (const side of ['me', 'opp']) {
      const rig = this[side].rig;
      const caps = { ...TYPICAL, ...(side === 'me' ? capsMe : capsOpp) };
      rig.setSize(result.sizes[side]);
      const { strengths, fit } = calibrate(rig, caps);
      const arms = momentArms(rig, result.poses[`${side}Rad`]);
      const finger = result.fingers[side];
      const grip = result.grip.straps ? 0 : finger.load / finger.max;
      const hold = holdWithMuscles({ pulls: result.unit.per[side], elbow: result.unit.elbow[side], arms, strengths, caps, grip });
      out[side] = { ...hold, fit, strengths, grip: grip * (hold?.limit ?? 0) };
    }
    out.margin = out.me && out.opp ? out.me.limit / out.opp.limit - 1 : null;
    return out;
  }

  /**
   * What I would need to win: the smallest rise in my maxima, link by link,
   * that lets me hold the force the opponent breaks at (and a `target` margin
   * on top). Everything is linear in the force, so a link that is at k × 100%
   * there needs k times its maximum. The pad and the trunk share their load
   * by how strong each link is, so after raising them the lock is solved again
   * and anything still short is raised too. The opponent is left as he is.
   * Returns [{ action, from, to }] (the action's own units), largest first,
   * and the result with the raised maxima.
   */
  needs(settings, { target = 0.031, rounds = 6 } = {}) {
    const start = { ...TYPICAL, ...settings.capsMe };
    const caps = { ...start };
    let result = this.solve({ ...settings, capsMe: caps, trunk: false });
    for (let i = 0; i < rounds && result.margin < target; i++) {
      const k = (result.sOpp * (1 + target)) / result.newtons; // from the solved force to the one I must hold
      for (const d of result.me) {
        const need = d.share * k;
        if (need > 1) caps[d.action.id] = (caps[d.action.id] ?? d.action.typical) * need * 1.002;
      }
      result = this.solve({ ...settings, capsMe: caps, trunk: false });
    }
    const list = ACTIONS.filter((a) => caps[a.id] > start[a.id] * 1.0001)
      .map((action) => ({ action, from: start[action.id], to: caps[action.id] }))
      .sort((a, b) => b.to / b.from - a.to / a.from);
    return { list, result };
  }

  /**
   * The margin across one grip parameter, everything else held: what the
   * grip slider's curve shows. `values` default to the parameter's range.
   */
  sweep(settings, key, count = 13) {
    const p = GRIP_PARAMS.find((x) => x.id === key || x.key === key);
    const values = Array.from({ length: count }, (_, i) => p.min + ((p.max - p.min) * i) / (count - 1));
    const margins = values.map((v) => this.solve({ ...settings, grip: { ...settings.grip, [key]: v }, trunk: false }).margin);
    return { key, values, margins };
  }

  /**
   * How the lock-up breaks, as keyframes from the lock (t = 0) to the break
   * (t = 1). The athlete who reaches 100% first gives way at that link: the
   * joint turns the way it is being pushed and the two arms stay locked
   * through it, or — when it is the fingers — the grip opens and the other
   * hand pulls out. `loser` picks the side that gives (the weaker by default).
   */
  breakdown(result, count = 16, loser = result.sMe <= result.sOpp ? 'me' : 'opp') {
    const winner = loser === 'me' ? 'opp' : 'me';
    const link = result[loser][0];
    this.me.rig.setSize(result.sizes.me);
    this.opp.rig.setSize(result.sizes.opp);
    this.opp.outer.position.copy(result.offset);
    this.opp.outer.updateMatrixWorld(true);
    // The trunks' turns start at zero, which leaves the rigs as they were.
    const start = { me: { ...result.poses.meRad, ...STILL }, opp: { ...result.poses.oppRad, ...STILL } };
    const poses = { me: { ...start.me }, opp: { ...start.opp } };
    const frames = [];
    const ctx = this.#context(result);
    const cost = this.#driveCosts(result.trunk ? result : this.#statics(start.me, start.opp, { ...ctx, trunk: winner }), winner);

    if (link.joint === 'grip') {
      // The fingers open; the winner's hand pulls out along his own pull.
      const pull = result.efforts[winner].F.clone();
      const side = this[winner];
      const at = result.at[winner];
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const goal = result.dock.clone().addScaledVector(pull, 1.3 * t);
        const pose = poses[winner];
        const free = ARM.map((k) => [pose, k]);
        leastSquares(
          free.map(([p, k]) => p[k]),
          (x) => {
            free.forEach(([p, k], j) => (p[k] = x[j]));
            const gap = this.#point(side, pose, at).sub(goal);
            return [
              gap.x * GAP,
              gap.y * GAP,
              gap.z * GAP,
              ...free.map(([, k], j) => (x[j] - start[winner][k]) * weigh(cost[k], x[j] - start[winner][k])),
              ...free.map(([, k], j) => (Math.max(0, x[j] - LIMITS[k][1]) + Math.min(0, x[j] - LIMITS[k][0])) * LIMIT),
            ];
          },
          25,
        );
        poses[loser].grip = start[loser].grip - 0.6 * t;
        frames.push({ me: { ...poses.me }, opp: { ...poses.opp } });
      }
      return { loser, link, frames };
    }

    // A joint gives way the direction it is pushed, and the winner drives the
    // lock through it along his own pull, with his arm and his trunk (each
    // coordinate as far as its link has room); the loser's arm holds on.
    // When it is the trunk, nothing is pinned: the loser's shoulder is dragged
    // the way it is pulled and his arm swings about the elbow on the pad.
    const q = link.joint;
    const body = !(q in YIELD);
    const drive = result.efforts[winner].F.clone();
    const dir = -link.action.sign;
    const turn = (start.me.pron + start.opp.pron) / 2;
    const pinned = body ? [null, null] : [poses[loser], q];
    // The winner drives with his arm and his trunk's turns about the hips; the loser's arm follows.
    const free = [...DRIVEN.map((k) => [poses[winner], k]), ...ARM.map((k) => [poses[loser], k])].filter(
      ([p, k]) => !(p === pinned[0] && k === pinned[1]),
    );
    const side = this[loser];
    const held = this.#shoulders(start);
    const along = new THREE.Vector3(q === 'bx' ? 1 : 0, q === 'by' ? 1 : 0, q === 'bz' ? 1 : 0).transformDirection(side.rig.root.matrixWorld);
    const chest = this.#chest(this[winner], start[winner]);
    const pull = drive.clone().normalize();
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      if (!body) poses[loser][q] = start[loser][q] + dir * YIELD[q] * t;
      // Each step of the winner's is shared by the room his links have in the pose he is in.
      const step = this.#driveStep(poses, winner, i === 0 ? cost : null, ctx);
      this.#lock(poses.me, poses.opp, result.at.me, result.at.opp, free, (p) => (p === poses[winner] ? step.from : start[loser]), {
        // The lock keeps its turn unless the rotation itself is what gives way.
        rotation: q === 'pron' ? null : turn,
        goal: result.dock.clone().addScaledVector(drive, DRIVE * t),
        // The winner's shoulder rides on his chest as it turns; the loser's
        // holds where it was, unless it is his trunk that gives: then it is dragged.
        shoulders: [
          { side: this[winner], chest, weight: TRUNK },
          { side: this[winner], at: held[winner], drive: pull, weight: TRUNK },
          body ? { side, at: held[loser].clone().addScaledVector(along, dir * YIELD_BODY * t), weight: GOAL } : { side, at: held[loser], weight: TRUNK },
        ],
        stiff: (p, k, dx) => (p === poses[winner] ? weigh(step.cost[k], dx) : STIFF[k]),
        hold: 4 * GAP, // the hands stay locked; the drive goes only as far as they can
      });
      frames.push({ me: { ...poses.me }, opp: { ...poses.opp } });
    }
    return { loser, link, frames };
  }

  /** What solve() was given, for #statics along a path (with the trunks). */
  #context(result) {
    return {
      techMe: TECHNIQUES.find((t) => t.id === result.settings.me),
      techOpp: TECHNIQUES.find((t) => t.id === result.settings.opp),
      g: result.grip,
      at: result.at,
      capsMe: result.settings.capsMe,
      capsOpp: result.settings.capsOpp,
      pad: result.settings.pad,
      split: result.settings.split,
      trunk: true,
    };
  }

  /**
   * The winner's cost per radian of each coordinate he drives with (DRIVEN),
   * from the statics `st` of a pose: DRIVE_COST over its room — 1 less its
   * link's share of his most loaded one, the trunk's turns with his free hand
   * on the peg.
   */
  #driveCosts(st, winner) {
    const list = st[winner];
    const top = Math.max(list[0].share, 1e-9);
    const trunk = st.trunk[winner];
    const share = Object.fromEntries(TRUNK_COORDS.map((q) => [q, trunk.peg.shares[q]]));
    // The way each coordinate drives: against the opponent's load on it (a
    // load towards +q is pushed back by turning towards −q); for the trunk,
    // against the arm's part, so that its weight may help.
    const push = Object.fromEntries(TRUNK_COORDS.map((q) => [q, -Math.sign(trunk.arm[q])]));
    for (const d of list) {
      if (d.share >= (share[d.joint] ?? 0)) [share[d.joint], push[d.joint]] = [d.share, d.action.sign];
    }
    const hold = DRIVE_COST / DRIVE_ROOM;
    return Object.fromEntries(
      DRIVEN.map((k) => {
        const cost = DRIVE_COST / Math.max(DRIVE_ROOM, 1 - (share[k] ?? 0) / top);
        // Giving way is not driving: the other way he holds, as at his limit.
        return [k, (dx) => (dx * (push[k] ?? 0) >= 0 ? cost : hold)];
      }),
    );
  }

  /** The winner's next step: from where he is, at the costs of the pose he is in (`cost` if known). */
  #driveStep(poses, winner, cost, ctx) {
    return { from: { ...poses[winner] }, cost: cost ?? this.#driveCosts(this.#statics(poses.me, poses.opp, { ...ctx, trunk: winner }), winner) };
  }

  /** Where the shoulder sits on the chest in this pose (Rig.bodyOffset, dm). */
  #chest(side, pose) {
    const { bx, by, bz } = side.rig.bodyOffset(pose);
    return new THREE.Vector3(bx, by, bz).multiplyScalar(10);
  }

  /** Where each athlete's shoulder is in these poses, world. */
  #shoulders(poses) {
    const at = {};
    for (const key of ['me', 'opp']) {
      this[key].rig.update(poses[key]);
      at[key] = this[key].rig.body.getWorldPosition(new THREE.Vector3());
    }
    return at;
  }

  /** How low the hand of `side` reaches now, world y (dm): the lowest of HAND_POINTS. */
  #handLow(side) {
    let low = Infinity;
    const p = new THREE.Vector3();
    for (const q of HAND_POINTS) low = Math.min(low, p.copy(q).applyMatrix4(side.rig.hand.matrixWorld).y);
    return low;
  }

  /** Where the loser is pinned, world: the middle of the top of the winner's touch pad, on the winner's left. */
  #touchPad(winner, pose) {
    const side = this[winner];
    side.rig.update(pose);
    const elbow = side.rig.forearm.getWorldPosition(new THREE.Vector3());
    const right = new THREE.Vector3(1, 0, 0).transformDirection(side.rig.root.matrixWorld).setY(0).normalize();
    const forward = new THREE.Vector3(0, 0, 1).transformDirection(side.rig.root.matrixWorld).setY(0).normalize();
    return elbow.addScaledVector(right, -TOUCH.left).addScaledVector(forward, TOUCH.forward).setY(TOUCH.top);
  }

  /**
   * The pin after a break: the winner draws the locked hands across and down
   * onto his touch pad (on his left, his half: the winning side), both arms
   * following, the loser's softly and the winner's as he drives. Keyframes
   * until the loser's hand is at the pad's top, or `count` (and a few more,
   * aimed lower) if it never gets there.
   */
  #pinFrames(result, from, loser, count) {
    const winner = loser === 'me' ? 'opp' : 'me';
    const start = { me: { ...from.me }, opp: { ...from.opp } };
    const poses = { me: { ...from.me }, opp: { ...from.opp } };
    const pad = this.#touchPad(winner, poses[winner]);
    this.opp.rig.update(poses.opp);
    const grip = this.#point(this.me, poses.me, result.at.me);
    const free = [...DRIVEN.map((k) => [poses[winner], k]), ...ARM.map((k) => [poses[loser], k])];
    const held = this.#shoulders(start);
    const ctx = this.#context(result);
    const shoulders = [
      { side: this[winner], chest: this.#chest(this[winner], start[winner]), weight: TRUNK },
      { side: this[winner], at: held[winner], drive: pad.clone().sub(grip).normalize(), weight: TRUNK },
      { side: this[loser], at: held[loser], weight: TRUNK },
    ];
    const frames = [];
    for (let i = 1; i <= count + 8; i++) {
      const t = i / count; // past 1 the grip is aimed below the pad's top
      const goal = grip.clone().lerp(pad.clone().setY(pad.y + PIN_ABOVE * (2 - t)), Math.min(t, 1));
      if (t > 1) goal.y = pad.y + PIN_ABOVE * (2 - t);
      const step = this.#driveStep(poses, winner, null, ctx);
      this.#lock(poses.me, poses.opp, result.at.me, result.at.opp, free, (p) => (p === poses[winner] ? step.from : start[loser]), {
        goal,
        shoulders,
        stiff: (p, k, dx) => (p === poses[winner] ? weigh(step.cost[k], dx) : STIFF[k]),
        hold: 4 * GAP,
      });
      frames.push({ me: { ...poses.me }, opp: { ...poses.opp } });
      this[loser].rig.update(poses[loser]);
      if (this.#handLow(this[loser]) <= TOUCH.top) break;
    }
    return { frames, pad };
  }

  /**
   * The way a lock can go in a bout (data/bout.js): from the settled lock to
   * his pin (`forward`, the way he gives) and to mine (`backward`). First the
   * break (breakdown), with the statics at every keyframe — the links per unit
   * of the contested wrench and the force per unit; then the pin, the hands
   * driven down onto the loser's touch pad, cut where his hand first reaches
   * the pad's top — the pin by the rules. The pin is kinematics only: the
   * model does not solve how the winner brings his body over the hands, so
   * the bout is decided at the break. `heights` is how high the loser's hand
   * is over his pad at every keyframe, cm. When it is the fingers that give,
   * the hands come apart: no pin, and the statics stay those of the lock.
   */
  boutPath(result, count = 12, pinCount = 8) {
    const ctx = { ...this.#context(result), trunk: false };
    const branch = (loser) => {
      const { link, frames } = this.breakdown(result, count, loser);
      frames[0] = { me: { ...result.poses.meRad, ...STILL }, opp: { ...result.poses.oppRad, ...STILL } };
      const slip = link.joint === 'grip';
      const winner = loser === 'me' ? 'opp' : 'me';
      const padTop = this.#touchPad(winner, frames[0][winner]).y;
      const height = (f) => {
        this[loser].rig.update(f[loser]);
        return (this.#handLow(this[loser]) - padTop) * 10;
      };
      // A break that already brings his hand to the pad is the pin itself.
      const heights = [];
      for (const f of frames) {
        heights.push(height(f));
        if (!slip && heights.at(-1) <= 0) break;
      }
      frames.length = heights.length;
      const breakFrames = frames.length;
      if (!slip && heights.at(-1) > 0) {
        for (const f of this.#pinFrames(result, frames.at(-1), loser, pinCount).frames) {
          frames.push(f);
          heights.push(height(f));
        }
      }
      const statics = frames.slice(0, breakFrames).map((f, i) => {
        if (slip || i === 0) return { perUnit: result.perUnit, contact: result.wrench.F.length() };
        const st = this.#statics(f.me, f.opp, ctx);
        return { perUnit: st.perUnit, contact: st.wrench.F.length() };
      });
      return { loser, link, frames, statics, slip, heights, breakFrames, breakCount: count, pinned: !slip && heights.at(-1) <= 0 };
    };
    this.me.rig.setSize(result.sizes.me);
    this.opp.rig.setSize(result.sizes.opp);
    const out = { forward: branch('opp'), backward: branch('me') };
    // Put the rigs back at the lock.
    this.opp.outer.position.copy(result.offset);
    this.opp.outer.updateMatrixWorld(true);
    this.me.rig.update(result.poses.meRad);
    this.opp.rig.update(result.poses.oppRad);
    return out;
  }
}

/**
 * The model's own constants, for the data export (scripts/export-armlab.mjs):
 * the grip geometry tables, how the lock settles and how a break moves.
 * Angles in LIMITS and YIELD are radians.
 */
export const MODEL = {
  grip: { PROFILE, WEB, BEAR, HOLD, PATCH, DEPTH_Y, STRAP_Y, Y_RANGE, PINCH },
  lock: { STIFF, GAP, FACE, TURN, GOAL, LIMITS, LIMIT },
  breakdown: { YIELD, YIELD_BODY, DRIVE, DRIVE_COST, DRIVE_ROOM },
};

/**
 * Muscle effort from link demands: each muscle works as hard as the hardest
 * action it carries needs, scaled by its leverage at the pose. `thumb` is the
 * thumb lock's share of the athlete's pinch. The finger flexors and the hand's
 * own muscles always squeeze a little — a grip is never slack.
 */
export function activationsFromDemands(demands, pose, leverage = {}, { thumb = 0 } = {}) {
  const out = {};
  // The thumb lock: the adductor holds it, the short muscles and the long flexor press it.
  for (const [id, role] of Object.entries({ adductorPollicis: 1, fpl: 0.9, thenar: 0.8 })) out[id] = Math.min(1, thumb) * role;
  for (const d of demands) {
    for (const [id, role] of Object.entries(ACTION_MUSCLES[d.action.id])) {
      const gain = leverage[id] ? leverage[id](pose) : 1;
      out[id] = Math.max(out[id] ?? 0, Math.min(1, d.share) * role * gain);
    }
  }
  for (const id of ['fds', 'fdp']) out[id] = Math.max(out[id] ?? 0, 0.3);
  for (const id of ['interossei', 'lumbricals', 'hypothenar', 'adductorPollicis', 'thenar', 'fpl']) out[id] = Math.max(out[id] ?? 0, 0.25);
  for (const [id, v] of Object.entries(out)) out[id] = Math.min(1, 0.05 + v);
  return out;
}
