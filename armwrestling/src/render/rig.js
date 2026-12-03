/**
 * The arm: a small kinematic chain with real joint axes, a bone layer, a skin
 * layer and the training handle.
 *
 * Units are decimetres. y is up; the elbow centre is 0.42 above y = 0 and its
 * pad's surface 0.14 (the tabletop is lower still, see stage.js). The athlete
 * stands on the −z side facing +z, and this is a right arm, so +x is the
 * athlete's right.
 *
 * These are the coordinates of a mirror image: facing +z in a right-handed
 * system, your right hand is at −x, so main.js parents the root under a group
 * with scale.x = −1 to make this the right arm. Everything below is written
 * in the unmirrored "rig space" and reads as a right arm with +x to the right.
 *
 * Frames, all relative to `root`:
 *   body     the shoulder centre as the trunk carries it. The trunk turns
 *            it about the hips (turn, bend, lean: see trunk()), so the
 *            shoulder's angles are the humerus's against the chest. The elbow
 *            stays on its pad, so when the humerus swings the shoulder (and
 *            the body behind it) moves instead. Unless a pose says where the
 *            body holds the shoulder (bx, by, bz: metres from rest, in the
 *            chest's frame, so a turn of the trunk carries them), it goes
 *            wherever keeps the elbow on the pad.
 *   torso    the chest, neck and head, hung from the shoulder, turned with
 *            the trunk and leaned about the hips so the hips stay put when
 *            the shoulder moves. Muscle points in the 'T' frame live here.
 *   upper    shoulder centre. +Y runs to the elbow, +Z is anterior (the side
 *            the forearm folds onto), +X is medial. Internal rotation of the
 *            shoulder is a turn about +Y — with the elbow on the pad, that is
 *            exactly what sweeps the forearm sideways in side pressure.
 *            Flexion (sflex) raises the elbow forward, about the body's −X;
 *            horizontal adduction (hadd) carries it medially, about −Y.
 *   forearm  elbow centre. +Y runs to the wrist, −X is palmar and +X dorsal; at
 *            the wrist −Z is the thumb side and +Z the little finger. Carries
 *            the ulna, which does not take part in pronation.
 *   distal   the forearm turned about the pronation axis, which runs from the
 *            radial head to the ulnar head. The radius and the hand live here,
 *            so in pronation the radius really does cross over the ulna.
 *   hand     wrist centre, same axes as the forearm at rest. Flexion turns
 *            about +Z, radial deviation about −X.
 *   digits   'Dd.p': phalanx p of digit d (0 index … 3 little finger, 4 the
 *            thumb, whose phalanx 0 is its metacarpal), +Y along the bone from
 *            its base. Hand muscles insert here, so they follow the grip.
 *
 * A muscle path may wrap a joint: ['W', { at, r, side, y }] between two of its
 * points (resolvePath). The path then runs from the point before to a cylinder
 * round the joint's axis, along it and on to the point after — the shortest
 * way round on the given side, as the wrapping surfaces of musculoskeletal
 * models do (OpenSim, Holzbaur et al., 2005). While wrapped, the muscle's
 * moment arm about that axis is the cylinder's radius, whatever the angle;
 * a straight line would cut through the joint and turn a flexor into an
 * extensor as the elbow bends. A wrap needs a fixed point on each side.
 *   at 'elbow'   the elbow's axis through its centre; side +1 the flexors'
 *                (into the bend), −1 the extensors' (over the olecranon).
 *   at 'radius'  the forearm's rotation axis, y dm along it from the radial
 *                head; side is a forearm-local direction across the axis.
 *   at 'wrist'   the wrist's flexion axis through its centre; side +1 the
 *                palm's (the carpal tunnel), −1 the back's (the extensor
 *                retinaculum).
 */

import * as THREE from 'three';
import { createBoneMaterial, createRimMaterial } from './materials.js';
import { boneBetween, capsuleBetween, ellipsoid, ellipseTube, keyed, v3 } from './shapes.js';

export const ELBOW = v3(0, 0.42, 0);
export const UPPER_LEN = 3.0;
const UPPER_DIR = v3(-0.55, -1.05, 2.75).normalize();
export const SHOULDER = ELBOW.clone().addScaledVector(UPPER_DIR, -UPPER_LEN);
const FOREARM_DIR = v3(0, 1, 0.08).normalize();

export const RADIAL_HEAD = v3(0.2, 0.04, -0.02);
export const ULNAR_HEAD = v3(-0.02, 2.5, 0.2);
export const PRON_AXIS = ULNAR_HEAD.clone().sub(RADIAL_HEAD).normalize();
export const WRIST = v3(0, 2.62, 0);

/**
 * The rig's own lengths, cm: shoulder to elbow, elbow to wrist, wrist to the
 * tip of the middle finger. An athlete's own lengths scale it (Rig.setSize):
 * the upper arm and the forearm stretch along their bones, the hand scales as
 * a whole — and with them every lever the statics uses.
 */
export const BASE_SIZE = { upper: 30, forearm: 26.2, hand: 19.9 };

/** The handle runs across the fist, thumb end at −z. */
export const HANDLE = {
  center: v3(-0.25, 0.97, 0),
  radialEnd: v3(-0.25, 0.97, -0.66),
  ulnarEnd: v3(-0.25, 0.97, 0.66),
};

/** Torso-relative points ('T' frame) are offsets from the shoulder centre. */
export const CHEST_CENTRE = v3(-1.5, -0.8, -0.7);
/** The hips, from the shoulder: the trunk turns about them, and leans about them when the shoulder moves. */
export const HIP = v3(-1.3, -4.6, -1.5);
/**
 * The upper body's centre of mass ('T' frame): head, trunk and the other arm,
 * 0.626 of the way from the hips to the middle of the shoulders (Winter 2009,
 * the HAT segment). The middle of the shoulders is the chest's midline at
 * shoulder height. An estimate for a squared stance.
 */
export const TRUNK_COM = HIP.clone().lerp(v3(-1.45, 0, 0), 0.626);
/**
 * The other shoulder's centre ('T' frame): across the chest at shoulder
 * height, where the drawn torso ends. The free arm on its peg hangs from it
 * (data/peg.js).
 */
export const OTHER_SHOULDER = v3(-2.9, 0, 0);

const AX = v3(1, 0, 0);
const AY = v3(0, 1, 0);
const AZ = v3(0, 0, 1);

const { qUpper, qForeRel } = (() => {
  const y = UPPER_DIR.clone();
  const z = FOREARM_DIR.clone().addScaledVector(y, -FOREARM_DIR.dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  const qUpper = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  const fx = AX.clone();
  const fy = FOREARM_DIR.clone();
  const fz = new THREE.Vector3().crossVectors(fx, fy);
  const qFore = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fx, fy, fz));
  return { qUpper, qForeRel: qUpper.clone().invert().multiply(qFore) };
})();

/** How much of the pronation a forearm point at height y follows: 0 at the elbow, 1 at the wrist. */
export const twistShare = (y) =>
  THREE.MathUtils.clamp((y - RADIAL_HEAD.y) / (ULNAR_HEAD.y - RADIAL_HEAD.y), 0, 1);

const FINGERS = [
  { base: v3(0, 0.3, -0.19), knuckle: v3(0, 1.0, -0.27), lens: [0.42, 0.26, 0.19] },
  { base: v3(0, 0.3, -0.06), knuckle: v3(0, 1.04, -0.09), lens: [0.46, 0.29, 0.2] },
  { base: v3(0, 0.3, 0.07), knuckle: v3(0, 1.0, 0.09), lens: [0.43, 0.28, 0.19] },
  { base: v3(0, 0.3, 0.19), knuckle: v3(0, 0.92, 0.25), lens: [0.34, 0.22, 0.17] },
];
/** Joint flexion (radians) at a full grip — wraps the fingers round the handle. */
const CURL = [1.2, 1.7, 1.0];
const FINGER_BONE = [0.042, 0.036, 0.03];
export const FINGER_SKIN = [0.088, 0.08, 0.072];
/** The thumb at rest round the handle: carpometacarpal, metacarpophalangeal, interphalangeal joints and the tip. */
const THUMB = [v3(-0.08, 0.2, -0.26), v3(-0.3, 0.48, -0.42), v3(-0.52, 0.72, -0.38), v3(-0.62, 0.92, -0.22)];
const THUMB_BONE = [0.05, 0.045, 0.036];
export const THUMB_SKIN = [0.12, 0.095, 0.085];

const _q = new THREE.Quaternion();
const _qs = new THREE.Quaternion();
const _qh = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _hv = new THREE.Vector3();
const _a = new THREE.Vector3();
const _c = new THREE.Vector3();
const _qt = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _b = new THREE.Vector3();
const _w = { c: new THREE.Vector3(), axis: new THREE.Vector3(), e1: new THREE.Vector3(), e2: new THREE.Vector3(), t: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3() };

/** The humerus's orientation in the body frame: swung by flexion and horizontal adduction, turned about its own axis. */
function humerus(p, target) {
  return target
    .setFromAxisAngle(AY, -(p.hadd ?? 0))
    .multiply(_qs.setFromAxisAngle(AX, -(p.sflex ?? 0)))
    .multiply(qUpper)
    .multiply(_q.setFromAxisAngle(AY, p.ir ?? 0));
}

/** Does a pose turn the trunk at all? Without it the rig is exactly what it was before the trunk could turn. */
const turned = (p) => Boolean(p.turn || p.bend || p.lean);

/**
 * The trunk's own turn about the hips, radians (absent = 0), in the
 * athlete's terms:
 *   turn  the chest turns to his left, towards his touch pad (about the vertical);
 *   bend  he leans to his left (about the forward axis);
 *   lean  he leans forward, over the table (about the left–right axis).
 * The axes are the pelvis's, all through HIP: lean first, then bend, then
 * turn. Rig space reads as the athlete (+x his right, +z forward), so a turn
 * to the left takes forward towards −x, a bend to the left takes up towards
 * −x, and a lean forward takes up towards +z.
 */
function trunk(p, target) {
  return target
    .setFromAxisAngle(AY, -(p.turn ?? 0))
    .multiply(_qt.setFromAxisAngle(AZ, p.bend ?? 0))
    .multiply(_qt.setFromAxisAngle(AX, p.lean ?? 0));
}

/**
 * Where the body holds the shoulder, metres from rest (rig space, in the
 * chest's frame), for a pose whose elbow stays on the pad. Statics needs it
 * spelled out: then a turn of the shoulder with the body held moves the
 * elbow, and the pad can push back.
 */
export function bodyOffset(pose, upperLen = UPPER_LEN) {
  const hv = _hv.set(0, upperLen, 0).applyQuaternion(humerus(pose, _qh));
  if (!turned(pose)) return { bx: (ELBOW.x - hv.x - SHOULDER.x) / 10, by: (ELBOW.y - hv.y - SHOULDER.y) / 10, bz: (ELBOW.z - hv.z - SHOULDER.z) / 10 };
  // The shoulder sits at SHOULDER + HIP + R·(10·b − HIP) (Rig.update); the pin puts it at ELBOW − R·hv.
  const R = trunk(pose, _qb);
  hv.applyQuaternion(R);
  const b = _b.copy(ELBOW).sub(hv).sub(SHOULDER).sub(HIP).applyQuaternion(R.invert()).add(HIP);
  return { bx: b.x / 10, by: b.y / 10, bz: b.z / 10 };
}

/** A pose with the shoulder's swing and the body spelled out (see bodyOffset), unless they already are. */
export function withBody(pose, upperLen = UPPER_LEN) {
  if (pose.bx !== undefined && pose.sflex !== undefined && pose.hadd !== undefined) return pose;
  const full = { sflex: 0, hadd: 0, ...pose };
  return pose.bx === undefined ? { ...full, ...bodyOffset(full, upperLen) } : full;
}

/** A muscle's points as the rig resolves them (Rig.resolvePath): a wrap is three slots. */
export function musclePoints(def) {
  return def.pts.flatMap(([frame, p, out]) =>
    frame === 'W'
      ? [{ wrap: p }, { wrap: p }, { wrap: p }]
      : [{ frame, local: new THREE.Vector3(...p), out: out ? new THREE.Vector3(...out).normalize() : null }],
  );
}

export class Rig {
  /**
   * `ghost` builds the red error overlay (arm only). `probe` builds frames and
   * nothing else — a cheap rig for mechanics calculations that can be posed
   * many times a frame without touching any geometry. `tone` recolours the
   * bones and skin — the opponent is warm, so two locked hands read apart.
   */
  constructor({ ghost = false, probe = false, tone = null } = {}) {
    this.ghost = ghost;
    this.probe = probe;
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.body.position.copy(SHOULDER);
    this.torso = new THREE.Group();
    this.upper = new THREE.Group();
    this.forearm = new THREE.Group();
    this.forearm.position.set(0, UPPER_LEN, 0);
    this.distal = new THREE.Group();
    this.distal.matrixAutoUpdate = false;
    this.hand = new THREE.Group();
    this.hand.position.copy(WRIST);
    this.root.add(this.body);
    this.body.add(this.torso, this.upper);
    this.upper.add(this.forearm);
    this.forearm.add(this.distal);
    this.distal.add(this.hand);
    // The bones' and skin's own groups, stretched along the limb for an athlete's lengths.
    this.upperShape = new THREE.Group();
    this.foreShape = new THREE.Group();
    this.distalShape = new THREE.Group();
    this.upper.add(this.upperShape);
    this.forearm.add(this.foreShape);
    this.distal.add(this.distalShape);
    this.size = { ...BASE_SIZE };
    this.k = { upper: 1, forearm: 1, hand: 1 };
    this.upperLen = UPPER_LEN;
    this.radialHead = RADIAL_HEAD.clone();
    this.pronAxis = PRON_AXIS.clone();
    this.pose = null;

    this.layers = { bones: [], skin: [], gear: [] };
    this.pron = 0;
    this.fingers = [];
    /** Fingers and thumb as chains of hinges, for grips that wrap round something (render/grasp.js). */
    this.digits = [];

    if (probe) {
      this.update({ pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, grip: 0.95 });
      return;
    }
    this.#build(tone);
  }

  /**
   * An athlete's lengths, cm ({ upper, forearm, hand }, any of them): the
   * elbow, the wrist, the pronation axis and the hand move with them, so every
   * lever does. The bones and skin stretch to match.
   */
  setSize(size = {}) {
    this.size = { ...BASE_SIZE, ...size };
    const k = (this.k = {
      upper: this.size.upper / BASE_SIZE.upper,
      forearm: this.size.forearm / BASE_SIZE.forearm,
      hand: this.size.hand / BASE_SIZE.hand,
    });
    this.upperLen = UPPER_LEN * k.upper;
    this.forearm.position.set(0, this.upperLen, 0);
    this.radialHead.set(RADIAL_HEAD.x, RADIAL_HEAD.y * k.forearm, RADIAL_HEAD.z);
    this.pronAxis.set(ULNAR_HEAD.x, ULNAR_HEAD.y * k.forearm, ULNAR_HEAD.z).sub(this.radialHead).normalize();
    this.hand.position.set(WRIST.x, WRIST.y * k.forearm, WRIST.z);
    this.hand.scale.setScalar(k.hand);
    this.upperShape.scale.y = k.upper;
    this.foreShape.scale.y = k.forearm;
    this.distalShape.scale.y = k.forearm;
    for (const d of this.digits) d.scale = k.hand;
    this.update(this.pose ?? { pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, grip: 0.95 });
    return this;
  }

  /** bodyOffset and withBody for this rig's upper arm. */
  bodyOffset(pose) {
    return bodyOffset(pose, this.upperLen);
  }

  withBody(pose) {
    return withBody(pose, this.upperLen);
  }

  #build(tone) {
    if (this.ghost) {
      const red = 0xff3d5a;
      this.materials = {
        bone: createRimMaterial({ color: red, base: 0.22, strength: 1.2, power: 1.5 }),
        humerus: createRimMaterial({ color: red, base: 0.22, strength: 1.2, power: 1.5 }),
        skin: createRimMaterial({ color: red, base: 0.07, strength: 1.1, power: 1.6 }),
        gear: createRimMaterial({ color: red, base: 0.12, strength: 0.9 }),
      };
    } else {
      const bone = createBoneMaterial({ color: tone?.bone });
      this.materials = {
        bone,
        humerus: bone,
        skin: createRimMaterial({ color: tone?.skin ?? 0x6fd0ff, base: 0.01, strength: 0.42 }),
        gear: new THREE.MeshStandardMaterial({ color: 0x3a4553, metalness: 0.85, roughness: 0.3 }),
      };
    }

    this.#buildSkeleton();
    this.#buildSkin();
    this.#buildHand();
    this.#buildHandle();
    this.update({ pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, grip: 0.95 });
  }

  /**
   * Apply a pose (radians, grip 0..1; bx, by, bz in metres) and refresh every
   * world matrix. Without bx/by/bz the body follows the elbow pin.
   */
  update(p) {
    this.pose = p;
    humerus(p, this.upper.quaternion);
    if (!turned(p)) {
      this.body.quaternion.identity();
      if (p.bx === undefined) this.body.position.copy(ELBOW).sub(_hv.set(0, this.upperLen, 0).applyQuaternion(this.upper.quaternion));
      else this.body.position.set(SHOULDER.x + 10 * p.bx, SHOULDER.y + 10 * p.by, SHOULDER.z + 10 * p.bz);
      // The trunk leans about the hips to carry the shoulder there.
      _c.copy(this.body.position).sub(SHOULDER);
      this.torso.quaternion.setFromUnitVectors(_a.copy(HIP).normalize(), _c.negate().add(HIP).normalize());
    } else {
      // The trunk turns the shoulder's frame about the hips; the humerus hangs from it.
      const R = trunk(p, this.body.quaternion);
      if (p.bx === undefined) this.body.position.copy(ELBOW).sub(_hv.set(0, this.upperLen, 0).applyQuaternion(this.upper.quaternion).applyQuaternion(R));
      else this.body.position.copy(_c.set(10 * p.bx, 10 * p.by, 10 * p.bz).sub(HIP).applyQuaternion(R)).add(HIP).add(SHOULDER);
      // The chest turns with it and leans, in its own frame, so the hips stay put.
      _c.copy(SHOULDER).add(HIP).sub(this.body.position).applyQuaternion(_qt.copy(R).invert());
      this.torso.quaternion.setFromUnitVectors(_a.copy(HIP).normalize(), _c.normalize());
    }
    this.forearm.quaternion.setFromAxisAngle(AX, p.elbow).multiply(qForeRel);

    // Rotate about the axis through the radial head: T(P)·R·T(−P).
    const head = this.radialHead;
    _m.makeRotationAxis(this.pronAxis, p.pron);
    _v.copy(head).applyMatrix4(_m);
    _m.setPosition(head.x - _v.x, head.y - _v.y, head.z - _v.z);
    this.distal.matrix.copy(_m);

    this.hand.quaternion.setFromAxisAngle(AZ, p.flex).multiply(_q.setFromAxisAngle(AX, -p.dev));
    for (const joints of this.fingers) {
      joints.forEach((joint, i) => (joint.rotation.z = CURL[i] * p.grip));
    }
    if (this.thumb) this.setDigit(this.thumb, [0, 0, 0], false);

    this.root.updateMatrixWorld(true);
    if (p.pron !== this.pron) {
      this.pron = p.pron;
      if (this.forearmSkin) this.#twistForearmSkin();
    }
  }

  /**
   * A point given in one of the rig's frames, in world space. World matrices
   * include whatever the root is parented to — main.js mirrors it — so muscles
   * built from these points live in the scene, outside the mirror.
   */
  pointToWorld(frame, local, target) {
    if (frame[0] === 'D') return target.copy(local).applyMatrix4(this.#phalanx(frame).matrixWorld);
    switch (frame) {
      case 'H':
        target.copy(local).y *= this.k.upper;
        return target.applyMatrix4(this.upper.matrixWorld);
      case 'U':
        target.copy(local).y *= this.k.forearm;
        return target.applyMatrix4(this.forearm.matrixWorld);
      case 'S':
        this.twist(local, target).y *= this.k.forearm;
        return target.applyMatrix4(this.forearm.matrixWorld);
      case 'R':
        target.copy(local).y *= this.k.forearm;
        return target.applyMatrix4(this.distal.matrixWorld);
      case 'M':
        return target.copy(local).applyMatrix4(this.hand.matrixWorld);
      case 'T':
        return target.copy(local).applyMatrix4(this.torso.matrixWorld);
      default:
        throw new Error(`Unknown frame ${frame}`);
    }
  }

  /**
   * A muscle path in world space. `points` are { frame, local, out } or
   * { wrap } — each wrap three slots long, between two fixed points. Fills P
   * (and O, the outward directions, when given) and returns the length, dm.
   */
  resolvePath(points, P, O = null) {
    const n = points.length;
    for (let k = 0; k < n; k++) {
      const pt = points[k];
      if (pt.wrap) continue;
      this.pointToWorld(pt.frame, pt.local, P[k]);
      if (!O) continue;
      if (pt.out) this.directionToWorld(pt.frame, pt.local, pt.out, O[k]);
      else this.outwardToWorld(pt.frame, pt.local, O[k]);
    }
    let length = 0;
    let k = 0;
    while (k < n - 1) {
      if (points[k + 1].wrap) {
        length += this.#wrap(points[k + 1].wrap, P[k], P[k + 4], P, O, k + 1);
        k += 4;
      } else {
        length += P[k].distanceTo(P[k + 1]);
        k += 1;
      }
    }
    return length;
  }

  /**
   * The wrap of one path segment A→B round a joint (see the note at the top):
   * fills the three slots from `at` with where it touches, the middle of its
   * arc and where it leaves (or three points along the straight line when it
   * clears the cylinder), and returns the segment's length, dm.
   */
  #wrap(spec, A, B, P, O, at) {
    const C = _w.c;
    const axis = _w.axis;
    const e1 = _w.e1;
    if (spec.at === 'elbow') {
      this.forearm.getWorldPosition(C);
      axis.set(1, 0, 0).transformDirection(this.upper.matrixWorld);
      const toShoulder = _w.t.set(0, -1, 0).transformDirection(this.upper.matrixWorld);
      e1.set(0, 1, 0).transformDirection(this.forearm.matrixWorld).add(toShoulder).multiplyScalar(spec.side);
    } else if (spec.at === 'wrist') {
      // Flexion turns the hand about the distal frame's z; the palm's side is −x,
      // halfway between the forearm's and the hand's.
      this.hand.getWorldPosition(C);
      axis.set(0, 0, 1).transformDirection(this.distal.matrixWorld);
      const palm = _w.t.set(-1, 0, 0).transformDirection(this.hand.matrixWorld);
      e1.set(-1, 0, 0).transformDirection(this.distal.matrixWorld).add(palm).multiplyScalar(spec.side);
    } else {
      C.copy(this.pronAxis).multiplyScalar((spec.y ?? 0) * this.k.forearm).add(this.radialHead).applyMatrix4(this.forearm.matrixWorld);
      axis.copy(this.pronAxis).transformDirection(this.forearm.matrixWorld);
      e1.set(...spec.side).transformDirection(this.forearm.matrixWorld);
    }
    e1.addScaledVector(axis, -e1.dot(axis)).normalize();
    const e2 = _w.e2.crossVectors(axis, e1);
    const a = _w.a.subVectors(A, C);
    const b = _w.b.subVectors(B, C);
    const ha = a.dot(axis);
    const hb = b.dot(axis);
    const px = a.dot(e1);
    const py = a.dot(e2);
    const qx = b.dot(e1);
    const qy = b.dot(e2);
    const r = spec.r;
    const dp = Math.hypot(px, py);
    const dq = Math.hypot(qx, qy);
    const straight = () => {
      for (let i = 0; i < 3; i++) {
        P[at + i].lerpVectors(A, B, (i + 1) / 4);
        if (O) O[at + i].copy(e1);
      }
      return A.distanceTo(B);
    };
    if (dp <= r || dq <= r) return straight();
    // Angles round the axis are read from +e1 and cut along −e1: that side is
    // bone, and the path never crosses it. Round the +e1 side from P's angle to
    // Q's, the path touches only if the gap between them is wider than the two
    // tangents take up; otherwise the cylinder does not block it.
    const fp = Math.atan2(py, px);
    const fq = Math.atan2(qy, qx);
    const dir = fq < fp ? -1 : 1;
    const ap = Math.acos(r / dp);
    const arc = dir * (fq - fp) - ap - Math.acos(r / dq);
    if (arc <= 0) return straight();
    const tp = fp + dir * ap;
    const lp = Math.sqrt(dp * dp - r * r);
    const lq = Math.sqrt(dq * dq - r * r);
    const flat = lp + r * arc + lq;
    const rise = hb - ha;
    const put = (i, angle, along) => {
      const h = ha + rise * (along / flat);
      P[at + i]
        .copy(C)
        .addScaledVector(e1, r * Math.cos(angle))
        .addScaledVector(e2, r * Math.sin(angle))
        .addScaledVector(axis, h);
      if (O) O[at + i].copy(e1).multiplyScalar(Math.cos(angle)).addScaledVector(e2, Math.sin(angle));
    };
    put(0, tp, lp);
    put(1, tp + (dir * arc) / 2, lp + (r * arc) / 2);
    put(2, tp + dir * arc, lp + r * arc);
    return Math.hypot(flat, rise);
  }

  /** Which way is "out of the limb" at that point — muscles flatten against it. */
  outwardToWorld(frame, local, target) {
    if (frame === 'T') return target.copy(local).sub(CHEST_CENTRE).transformDirection(this.torso.matrixWorld);
    target.set(local.x, 0, frame === 'M' ? local.z * 0.5 : local.z);
    if (target.lengthSq() < 1e-6) target.set(0, 0, 1);
    target.normalize();
    if (frame[0] === 'D') return target.transformDirection(this.#phalanx(frame).matrixWorld);
    switch (frame) {
      case 'H':
        return target.transformDirection(this.upper.matrixWorld);
      case 'U':
        return target.transformDirection(this.forearm.matrixWorld);
      case 'S':
        target.applyAxisAngle(PRON_AXIS, this.pron * twistShare(local.y));
        return target.transformDirection(this.forearm.matrixWorld);
      case 'R':
        return target.transformDirection(this.distal.matrixWorld);
      default:
        return target.transformDirection(this.hand.matrixWorld);
    }
  }

  /** A direction given in one of the rig's frames (the torso's for 'T'), in world space. */
  directionToWorld(frame, local, dir, target) {
    target.copy(dir);
    if (frame[0] === 'D') return target.transformDirection(this.#phalanx(frame).matrixWorld);
    switch (frame) {
      case 'H':
        return target.transformDirection(this.upper.matrixWorld);
      case 'U':
        return target.transformDirection(this.forearm.matrixWorld);
      case 'S':
        target.applyAxisAngle(PRON_AXIS, this.pron * twistShare(local.y));
        return target.transformDirection(this.forearm.matrixWorld);
      case 'R':
        return target.transformDirection(this.distal.matrixWorld);
      case 'M':
        return target.transformDirection(this.hand.matrixWorld);
      default:
        return target.transformDirection(this.torso.matrixWorld);
    }
  }

  /**
   * Soft tissue of the forearm follows the radius partway: nothing at the
   * elbow, all of it at the wrist. Input and output are forearm-local.
   */
  twist(local, target) {
    return target
      .copy(local)
      .sub(RADIAL_HEAD)
      .applyAxisAngle(PRON_AXIS, this.pron * twistShare(local.y))
      .add(RADIAL_HEAD);
  }

  /**
   * Bend one digit: an angle per hinge, radians, + towards the palm. With
   * `refresh` the digit's world matrices are brought up to date at once.
   */
  setDigit(digit, angles, refresh = true) {
    digit.joints.forEach((joint, i) => {
      if (digit.axes) joint.quaternion.copy(digit.rests[i]).multiply(_q.setFromAxisAngle(digit.axes[i], angles[i]));
      else joint.rotation.z = angles[i];
    });
    // The thumb's base also swings sideways (abduction), a fourth angle.
    if (digit.abduct && angles[3]) digit.joints[0].quaternion.multiply(_q.setFromAxisAngle(digit.abduct, angles[3]));
    if (refresh) digit.joints[0].updateMatrixWorld(true);
  }

  elbowAngle() {
    const e = this.forearm.getWorldPosition(new THREE.Vector3());
    const w = this.hand.getWorldPosition(new THREE.Vector3());
    return this.upper.getWorldPosition(new THREE.Vector3()).sub(e).angleTo(w.sub(e));
  }

  setLayer(name, visible) {
    for (const mesh of this.layers[name]) mesh.visible = visible;
  }

  /** Glow on the humerus — the bone that breaks in a bad side-pressure position. */
  setDanger(amount) {
    const m = this.materials.humerus;
    if (m.uniforms.uStrength) m.uniforms.uStrength.value = 1.2 + amount * 2.4;
    if (m.uniforms.uGlow) m.uniforms.uGlow.value = amount;
  }

  /** The joint group of a 'Dd.p' frame. */
  #phalanx(frame) {
    const [d, p] = frame.slice(1).split('.').map(Number);
    return this.digits[d].joints[p];
  }

  // ── construction ──────────────────────────────────────────────────────────

  #add(layer, parent, mesh) {
    parent.add(mesh);
    this.layers[layer].push(mesh);
    return mesh;
  }

  #buildSkeleton() {
    const m = this.materials.bone;
    const h = this.materials.humerus;
    const bone = (parent, mesh) => this.#add('bones', parent, mesh);

    // Humerus, its head and the condyles at the elbow.
    bone(this.upperShape, ellipsoid(v3(0, 0.02, -0.02), v3(0.27, 0.27, 0.27), h, 18));
    bone(this.upperShape, boneBetween(v3(0, 0.12, 0), v3(0, 2.88, 0.02), 0.17, 0.095, 0.16, h));
    bone(this.upperShape, capsuleBetween(v3(-0.26, 2.97, 0.02), v3(0.3, 2.97, 0), 0.12, h));
    bone(this.upperShape, ellipsoid(v3(0.35, 2.92, -0.03), v3(0.09, 0.09, 0.09), h, 12));
    bone(this.upperShape, ellipsoid(v3(-0.29, 2.92, 0), v3(0.07, 0.07, 0.07), h, 12));

    // Ulna stays with the forearm; the radius turns with the hand.
    bone(this.foreShape, boneBetween(v3(-0.07, -0.24, -0.09), ULNAR_HEAD.clone(), 0.14, 0.058, 0.08, m));
    bone(this.distalShape, boneBetween(v3(0.2, -0.02, -0.02), v3(0, 2.54, -0.17), 0.1, 0.062, 0.15, m));

    // Clavicle, for a sense of where the body is. The ghost is only an arm.
    if (!this.ghost) bone(this.torso, boneBetween(v3(-1.35, 0.28, 0.35), v3(-0.1, 0.33, 0.06), 0.07, 0.05, 0.08, m));

    // Carpals: two rows of four.
    for (const [y, zs] of [
      [0.1, [-0.2, -0.07, 0.06, 0.19]],
      [0.24, [-0.21, -0.07, 0.07, 0.2]],
    ]) {
      for (const z of zs) bone(this.hand, ellipsoid(v3(0, y, z), v3(0.08, 0.065, 0.065), m, 10));
    }
  }

  #buildSkin() {
    const skin = (parent, mesh) => this.#add('skin', parent, mesh);
    const mat = this.materials.skin;

    const uRx = keyed([[0, 0.6], [0.3, 0.5], [0.7, 0.46], [0.92, 0.42], [1, 0.36]]);
    const uRz = keyed([[0, 0.6], [0.3, 0.55], [0.7, 0.5], [0.92, 0.42], [1, 0.36]]);
    skin(this.upperShape, new THREE.Mesh(
      ellipseTube((s) => ({ y: -0.1 + s * 3.25, cx: 0, cz: 0, rx: uRx(s), rz: uRz(s) }), 32, 28),
      mat,
    ));
    skin(this.upperShape, ellipsoid(v3(-0.05, 0.05, 0), v3(0.66, 0.62, 0.62), mat));

    const fRx = keyed([[0, 0.36], [0.1, 0.5], [0.34, 0.55], [0.62, 0.44], [0.86, 0.32], [1, 0.27]]);
    const fRz = keyed([[0, 0.4], [0.1, 0.5], [0.34, 0.5], [0.62, 0.42], [0.86, 0.36], [1, 0.36]]);
    const forearm = skin(this.foreShape, new THREE.Mesh(
      ellipseTube((s) => ({ y: -0.3 + s * 2.96, cx: 0.02, cz: 0.02, rx: fRx(s), rz: fRz(s) }), 40, 28),
      mat,
    ));
    this.forearmSkin = forearm.geometry;
    const pos = forearm.geometry.attributes.position;
    this.skinRest = Float32Array.from(pos.array);
    this.skinShare = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) this.skinShare[i] = twistShare(pos.getY(i));

    skin(this.hand, ellipsoid(v3(-0.01, 0.6, 0), v3(0.17, 0.56, 0.38), mat));

    // Torso, neck and head — faint, just enough to read the posture.
    if (this.ghost) return;
    const torso = skin(this.torso, ellipsoid(v3(-1.45, -1.25, -0.6), v3(1.45, 2.05, 0.9), mat, 32));
    torso.rotation.x = 0.3;
    skin(this.torso, capsuleBetween(v3(-1.45, 0.4, -0.45), v3(-1.45, 1.15, -0.25), 0.32, mat, 16));
    skin(this.torso, ellipsoid(v3(-1.45, 1.65, -0.05), v3(0.5, 0.62, 0.56), mat, 24));
  }

  #buildHand() {
    const bone = (parent, mesh) => this.#add('bones', parent, mesh);
    const skin = (parent, mesh) => this.#add('skin', parent, mesh);
    const m = this.materials.bone;
    const s = this.materials.skin;

    this.fingers = FINGERS.map((finger) => {
      bone(this.hand, capsuleBetween(finger.base, finger.knuckle, 0.045, m, 8));
      const joints = [];
      let parent = this.hand;
      let offset = finger.knuckle.clone();
      finger.lens.forEach((len, i) => {
        const joint = new THREE.Group();
        joint.position.copy(offset);
        parent.add(joint);
        joints.push(joint);
        bone(joint, capsuleBetween(v3(0, 0.03, 0), v3(0, len - 0.03, 0), FINGER_BONE[i], m, 8));
        skin(joint, capsuleBetween(v3(0, 0, 0), v3(0, len, 0), FINGER_SKIN[i], s, 10));
        parent = joint;
        offset = v3(0, len, 0);
      });
      this.digits.push({ joints, lens: finger.lens, radii: FINGER_SKIN, rest: CURL });
      return joints;
    });

    // The thumb is a chain too, so a grip can close it over the other thumb. Each
    // hinge turns about the normal of the plane the resting thumb curls in.
    const dirs = [0, 1, 2].map((i) => THUMB[i + 1].clone().sub(THUMB[i]));
    const lens = dirs.map((d) => d.length());
    const normal = new THREE.Vector3().crossVectors(dirs[0], dirs[1]).normalize();
    const joints = [];
    const rests = [];
    const axes = [];
    let parent = this.hand;
    let above = new THREE.Quaternion(); // rest rotation of the parent, hand-relative
    let offset = THUMB[0].clone();
    dirs.forEach((d, i) => {
      const joint = new THREE.Group();
      joint.position.copy(offset);
      const rest = new THREE.Quaternion().setFromUnitVectors(AY, d.clone().normalize().applyQuaternion(above.clone().invert()));
      const total = above.clone().multiply(rest);
      joint.quaternion.copy(rest);
      parent.add(joint);
      bone(joint, capsuleBetween(v3(0, 0, 0), v3(0, lens[i], 0), THUMB_BONE[i], m, 8));
      skin(joint, capsuleBetween(v3(0, 0, 0), v3(0, lens[i], 0), THUMB_SKIN[i], s, 10));
      joints.push(joint);
      rests.push(rest);
      axes.push(normal.clone().applyQuaternion(total.clone().invert()));
      parent = joint;
      above = total;
      offset = v3(0, lens[i], 0);
    });
    // Abduction swings the first metacarpal out of the plane it curls in.
    const abduct = new THREE.Vector3().crossVectors(axes[0], AY).normalize();
    this.thumb = { joints, lens, radii: THUMB_SKIN, rests, axes, abduct, rest: [0, 0, 0] };
    this.digits.push(this.thumb);
  }

  #buildHandle() {
    const mat = this.materials.gear;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 1.2, 24), mat);
    bar.rotation.x = Math.PI / 2;
    bar.position.copy(HANDLE.center);
    this.#add('gear', this.hand, bar);
    for (const end of [HANDLE.radialEnd, HANDLE.ulnarEnd]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.025, 8, 20), mat);
      ring.position.copy(end);
      this.#add('gear', this.hand, ring);
    }
  }

  #twistForearmSkin() {
    const pos = this.forearmSkin.attributes.position;
    const out = pos.array;
    const rest = this.skinRest;
    const { x: kx, y: ky, z: kz } = PRON_AXIS;
    const { x: px, y: py, z: pz } = RADIAL_HEAD;
    for (let i = 0; i < pos.count; i++) {
      const a = this.pron * this.skinShare[i];
      const c = Math.cos(a);
      const s = Math.sin(a);
      const x = rest[i * 3] - px;
      const y = rest[i * 3 + 1] - py;
      const z = rest[i * 3 + 2] - pz;
      const dot = (kx * x + ky * y + kz * z) * (1 - c);
      // Rodrigues: v·cos + (k×v)·sin + k(k·v)(1−cos)
      out[i * 3] = px + x * c + (ky * z - kz * y) * s + kx * dot;
      out[i * 3 + 1] = py + y * c + (kz * x - kx * z) * s + ky * dot;
      out[i * 3 + 2] = pz + z * c + (kx * y - ky * x) * s + kz * dot;
    }
    pos.needsUpdate = true;
    this.forearmSkin.computeVertexNormals();
  }
}
