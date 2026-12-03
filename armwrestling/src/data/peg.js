/**
 * The free hand on its peg: the athlete's other arm as a second support for
 * the trunk.
 *
 * The rules make each athlete hold his peg with the free hand for the whole
 * bout. The trunk's own muscles about the hips (TRUNK_ALONE) are measured
 * with the shoulders and the pelvis held; at the table nothing holds the
 * shoulders but the arms, and the free arm reaches the chest directly — past
 * the lumbar spine — so whatever it pulls or pushes on the peg turns the
 * chest about the hips too.
 *
 * The arm is the rig itself, unmirrored: the mirror image of a right arm is a
 * left arm, with the same joints and the same signs (pronation is still
 * pronation). It hangs from the other shoulder (OTHER_SHOULDER, carried by the
 * chest), sized like the athlete's working arm, and closes its fist round the
 * peg the way it holds the training handle (HANDLE): the peg's axis through
 * the fist, the thumb on top. The arm keeps clear of the tabletop and the
 * touch pads (pegSites) and does not lean on them. Where the hand holds the
 * peg (PEG_HOLD) and how the arm settles there (REST, STIFF) are estimates;
 * which way the elbow points changes the joints' leverage, so the force the
 * model picks on the peg depends on it more than the trunk's limit does.
 *
 * Statics. The peg pushes the hand with a force P, any way: the fist is
 * closed round it. The free arm's joints hold P (virtual work, the athlete's
 * own maxima — the free arm taken as strong as the working one), and with the
 * arm held still P reaches the chest, adding P·∂h/∂q to each trunk turn. How
 * hard the hand pulls or pushes is the athlete's choice, as the elbow's lean
 * on its pad is: P makes the most loaded of the trunk's turns and the free
 * arm's joints as light as it can be (pegLinks), and pegLimit gives the
 * largest contested load the trunk holds that way.
 *
 * Left out: the fist on the peg is not a link (the grip's hold on a bar, the
 * peg's friction along its axis); the free arm's own weight (it is in the
 * upper body's, UPPER_BODY); and P's push or pull, like the rest of the
 * force, goes on to the legs, which are not modelled. A report: the verdict
 * does not use it.
 */

import * as THREE from 'three';
import { HANDLE, OTHER_SHOULDER, Rig, SHOULDER } from '../render/rig.js';
import { PEG_HOLD, tableLayout } from '../render/stage.js';
import { linprog } from './lp.js';
import { leastSquares } from './lsq.js';
import { JOINTS, SHOULDER_COORDS, TRUNK_ALONE, TRUNK_COORDS, chestMotion, handMotion } from './mechanics.js';
import { ACTIONS } from './strength.js';

export const FREE_JOINTS = [...JOINTS, ...SHOULDER_COORDS];
const DEG = Math.PI / 180;
const DM = 0.1;
/**
 * The free arm's ranges, radians in the rig's coordinates: the working arm's
 * in the lock (match.js, LIMITS) with the shoulder's and the elbow's whole
 * swing — this arm hangs and reaches, it is not held up in a grip. The
 * shoulder's zero is the arm forward to its pad with the forearm upright, so
 * its rotation is about anatomical neutral (±90°: internal 70–90°, external
 * 90°), and horizontal abduction −120° is the elbow out to the side and 30°
 * behind it (AAOS). Shoulder flexion −80° (sflex) is the arm hanging by the
 * side; the elbow −95° is 11° short of straight.
 */
export const FREE_LIMITS = Object.fromEntries(
  Object.entries({ pron: [-85, 85], flex: [-70, 80], dev: [-35, 25], elbow: [-95, 45], ir: [-90, 90], sflex: [-80, 60], hadd: [-120, 45] }).map(([k, [a, b]]) => [k, [a * DEG, b * DEG]]),
);
/** What the arm is pulled back towards: the rig's rest, a neutral forearm and a straight wrist. */
const REST = { pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, sflex: 0, hadd: 0, bx: 0, by: 0, bz: 0, grip: 1 };
/**
 * Where the solve starts: the hold it finds for a plain lock — the elbow out
 * by the table's near corner, the forearm forward to the peg, the thumb on
 * top, the wrist straight. From the rest the solve can stall in a pose with
 * the wrist bent hard (a local minimum: the table's edge is in the way).
 */
const START = { ...REST, pron: -58 * DEG, flex: 0, dev: -8 * DEG, elbow: -15 * DEG, ir: 82 * DEG, sflex: -14 * DEG, hadd: -87 * DEG };
/** How stiffly each joint keeps its rest: the wrist and the forearm stay near neutral, the shoulder and the elbow do the reaching. */
const STIFF = { pron: 1, flex: 1, dev: 1.5, elbow: 0.1, ir: 0.3, sflex: 0.2, hadd: 0.2 };
const GAP = 10; // weight of a decimetre between the fist's centre and its place on the peg
const UPRIGHT = 3; // weight of the fist's axis off the peg's: a soft fist tilts a few degrees on a bar
const LIMIT = 20; // a joint past its range pushes back hard
const CLEAR = 30; // weight of a decimetre of arm inside the table or a touch pad
/** The arm as two capsules, dm: the upper arm round the elbow, the forearm round its middle (the skin, rig.js). */
const ARM_RADIUS = { upper: 0.45, forearm: 0.4 };
const ACROSS = new THREE.Vector3(0, 0, 1); // hand-local, along the handle: thumb end at −z
const DOWN = new THREE.Vector3(0, -1, 0);
const FREE_SIZE = ['upper', 'forearm', 'hand'];

/**
 * The table round the free hands, with the opponent placed at `offset`
 * (world: his elbow is that far from mine, and the table sits centred between
 * them): for each athlete the point his free hand holds on his peg (`peg`,
 * world) and what his arm keeps clear of (`obstacles`): the tabletop and both
 * touch pads, each a footprint in x, z (its sides as half-planes) and a top y.
 */
export function pegSites(offset) {
  const L = tableLayout(offset.z, offset.x);
  const { cx, halfWidth: w, near, far } = L;
  const obstacles = [
    obstacle([[cx - w, near], [cx + w, near], [cx + w, far], [cx - w, far]], L.top),
    obstacle(L.touch.me, L.touchTop),
    obstacle(L.touch.opp, L.touchTop),
  ];
  const site = (side) => ({ peg: new THREE.Vector3(cx + side * PEG_HOLD.left, PEG_HOLD.y, L.centre), obstacles });
  return { me: site(1), opp: site(-1) };
}

/** A convex footprint ([x, z] corners in order) as outward half-planes n·p ≤ d, with its top. */
function obstacle(corners, top) {
  const mid = corners.reduce(([x, z], [a, b]) => [x + a / corners.length, z + b / corners.length], [0, 0]);
  const sides = corners.map(([ax, az], i) => {
    const [bx, bz] = corners[(i + 1) % corners.length];
    let [nx, nz] = [bz - az, ax - bx];
    const n = Math.hypot(nx, nz);
    [nx, nz] = [nx / n, nz / n];
    if (nx * (mid[0] - ax) + nz * (mid[1] - az) > 0) [nx, nz] = [-nx, -nz];
    return { nx, nz, d: nx * ax + nz * az };
  });
  return { sides, top };
}

/**
 * How far a capsule from `a` to `b` (world, radius r) sinks into an obstacle,
 * dm, 0 if it is clear: the part of its axis over the footprint (widened by
 * r) is clipped out, and its lower end must be r above the top.
 */
function sink(a, b, r, { sides, top }) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const { nx, nz, d } of sides) {
    const num = d + r - (nx * a.x + nz * a.z);
    const den = nx * dx + nz * dz;
    if (Math.abs(den) < 1e-12) {
      if (num < 0) return 0;
      continue;
    }
    const t = num / den;
    if (den > 0) t1 = Math.min(t1, t);
    else t0 = Math.max(t0, t);
    if (t0 > t1) return 0;
  }
  const low = Math.min(a.y + t0 * (b.y - a.y), a.y + t1 * (b.y - a.y));
  return Math.max(0, top + r - low);
}

export class FreeArm {
  /** `outer`: the athlete's placement (match.js, place()); the arm goes in it without the mirror. */
  constructor(outer) {
    this.rig = new Rig({ probe: true });
    this.outer = outer;
    outer.add(this.rig.root);
  }

  /**
   * Hang the free arm of the athlete whose working rig is `rig`, at `pose`,
   * from his other shoulder and close its fist on his peg (`site`, from
   * pegSites). Returns what hold() does, plus how the fist moves per radian
   * of each free joint (`motion`, handMotion) and how it moves with the chest
   * per radian of each trunk turn (`chest`, chestMotion).
   */
  reach(rig, pose, site) {
    pose = rig.withBody(pose);
    rig.update(pose);
    const held = this.hold(rig.torso.localToWorld(OTHER_SHOULDER.clone()), rig.size, site);
    const motion = handMotion(this.rig, held.pose, HANDLE.center, FREE_JOINTS);
    const chest = chestMotion(rig, pose, held.at);
    return { ...held, motion, chest };
  }

  /**
   * The arm alone: hung from `shoulder` (world), `size` the athlete's lengths
   * (cm), fist closed on the peg and arm clear of the table (`site`, from
   * pegSites); `from` (a pose) only starts the solve, so the app can follow a
   * moving shoulder cheaply. Returns the arm's pose (radians), where the
   * shoulder and the fist are, the root's place in `outer` (to draw the arm
   * there), how far the fist is off its place (dm), its axis off the peg's
   * (radians) and how deep the arm still sinks into the table or a touch pad
   * (`sink`, dm).
   */
  hold(shoulder, size, { peg, obstacles }, from = START) {
    const arm = this.rig;
    if (FREE_SIZE.some((k) => arm.size[k] !== size[k])) arm.setSize(size);
    this.outer.updateWorldMatrix(true, false);
    arm.root.position.copy(this.outer.worldToLocal(shoulder.clone())).sub(SHOULDER);
    const p = { ...REST };
    const top = new THREE.Vector3();
    const elbow = new THREE.Vector3();
    const wrist = new THREE.Vector3();
    const sinks = () => {
      top.setFromMatrixPosition(arm.upper.matrixWorld);
      elbow.setFromMatrixPosition(arm.forearm.matrixWorld);
      wrist.setFromMatrixPosition(arm.hand.matrixWorld);
      return obstacles.flatMap((o) => [sink(top, elbow, ARM_RADIUS.upper, o), sink(elbow, wrist, ARM_RADIUS.forearm, o)]);
    };
    const residual = (x) => {
      FREE_JOINTS.forEach((k, i) => (p[k] = x[i]));
      arm.update(p);
      const off = arm.hand.localToWorld(HANDLE.center.clone()).sub(peg);
      const tilt = ACROSS.clone().transformDirection(arm.hand.matrixWorld).sub(DOWN);
      const out = [off.x * GAP, off.y * GAP, off.z * GAP, tilt.x * UPRIGHT, tilt.y * UPRIGHT, tilt.z * UPRIGHT];
      FREE_JOINTS.forEach((k, i) => out.push((x[i] - REST[k]) * STIFF[k]));
      FREE_JOINTS.forEach((k, i) => out.push((Math.max(0, x[i] - FREE_LIMITS[k][1]) + Math.min(0, x[i] - FREE_LIMITS[k][0])) * LIMIT));
      for (const d of sinks()) out.push(d * CLEAR);
      return out;
    };
    const x = leastSquares(FREE_JOINTS.map((k) => from[k] ?? START[k]), residual, 60);
    const cost = residual(x).reduce((a, v) => a + v * v, 0);
    const at = arm.hand.localToWorld(HANDLE.center.clone());
    const tilt = ACROSS.clone().transformDirection(arm.hand.matrixWorld).angleTo(DOWN);
    return { pose: { ...p }, shoulder: shoulder.clone(), at, peg: peg.clone(), root: arm.root.position.clone(), gap: at.distanceTo(peg), tilt, sink: Math.max(...sinks()), cost };
  }
}

const cap = (caps, joint, sign) => {
  const a = ACTIONS.find((x) => x.joint === joint && x.sign === sign);
  return caps[a.id] ?? a.typical;
};

/**
 * Every link the peg's force P touches, as a row: its load is `fixed` +
 * a·P (+ `perScale`·k for the limit), held up to `capUp` when the load is
 * positive and `capDown` when negative. The trunk's turns carry the rest of
 * the load (`trunk`, trunkLoads) plus the peg's part through the chest; the
 * free arm's joints only the peg's.
 */
function rows(trunk, reach, caps, s = null) {
  const out = [];
  for (const q of TRUNK_COORDS) {
    out.push({
      link: q,
      a: reach.chest[q].clone().multiplyScalar(DM),
      fixed: s === null ? trunk.total[q] : trunk.weight[q],
      perScale: s === null ? 0 : trunk.arm[q] / s,
      // A load towards +q is held by turning towards −q (TRUNK_ALONE's keys).
      capUp: TRUNK_ALONE[q]['-'],
      capDown: TRUNK_ALONE[q]['+'],
    });
  }
  for (const j of FREE_JOINTS) {
    out.push({ link: j, a: reach.motion[j].v.clone().multiplyScalar(DM), fixed: 0, perScale: 0, capUp: cap(caps, j, -1), capDown: cap(caps, j, 1) });
  }
  return out;
}

const shareOf = (row, load) => (load >= 0 ? load / row.capUp : -load / row.capDown);

/**
 * The peg's push P on the hand (N, world) at the load as it stands (`trunk`
 * from trunkLoads at the match's force), chosen so that the most loaded of
 * the trunk's turns and the free arm's joints is as light as it can be, and
 * among those choices the one that loads the rest least. Returns P, every
 * link's load (N·m) and share, and the largest share.
 */
export function pegLinks(trunk, reach, caps) {
  const list = rows(trunk, reach, caps);
  // x = [Px⁺, Px⁻, Py⁺, Py⁻, Pz⁺, Pz⁻, t, u per row].
  const n = 7 + list.length;
  const A = [];
  const b = [];
  list.forEach((row, k) => {
    const r = [row.a.x, -row.a.x, row.a.y, -row.a.y, row.a.z, -row.a.z];
    for (const [sign, capHold] of [[1, row.capUp], [-1, row.capDown]]) {
      for (const col of [6, 7 + k]) {
        const line = new Array(n).fill(0);
        r.forEach((v, i) => (line[i] = sign * v));
        line[col] = -capHold;
        A.push(line);
        b.push(-sign * row.fixed);
      }
    }
  });
  const c = new Array(n).fill(0);
  c[6] = 1;
  for (let k = 0; k < list.length; k++) c[7 + k] = 1e-4;
  const x = linprog(c, A, b);
  const P = x ? new THREE.Vector3(x[0] - x[1], x[2] - x[3], x[4] - x[5]) : new THREE.Vector3();
  const loads = {};
  const shares = {};
  for (const row of list) {
    loads[row.link] = row.fixed + row.a.dot(P);
    shares[row.link] = shareOf(row, loads[row.link]);
  }
  return { P, loads, shares, share: Math.max(...Object.values(shares)) };
}

/**
 * The largest scale k of the contested load (the units of `s`, the match's
 * scale) the trunk holds with its free hand on the peg: the arm's part of
 * the trunk's load grows with k, the upper body's weight does not, and P is
 * free to change with k. Returns k, the link that gives out there and P
 * (N, world) at it; k = 0 if not even the weight can be held.
 */
export function pegLimit(trunk, s, reach, caps) {
  const list = rows(trunk, reach, caps, s);
  // x = [k, Px⁺, Px⁻, Py⁺, Py⁻, Pz⁺, Pz⁻]: maximise k.
  const A = [];
  const b = [];
  for (const row of list) {
    for (const [sign, capHold] of [[1, row.capUp], [-1, row.capDown]]) {
      A.push([sign * row.perScale, sign * row.a.x, -sign * row.a.x, sign * row.a.y, -sign * row.a.y, sign * row.a.z, -sign * row.a.z]);
      b.push(capHold - sign * row.fixed);
    }
  }
  A.push([1, 0, 0, 0, 0, 0, 0]);
  b.push(1e9); // the LP needs a bound; nothing real comes near it
  const x = linprog([-1, 0, 0, 0, 0, 0, 0], A, b);
  if (!x) return { scale: 0, link: null, P: new THREE.Vector3() };
  const P = new THREE.Vector3(x[1] - x[2], x[3] - x[4], x[5] - x[6]);
  let link = null;
  let most = -Infinity;
  for (const row of list) {
    const share = shareOf(row, row.fixed + row.perScale * x[0] + row.a.dot(P));
    if (share > most) [most, link] = [share, row.link];
  }
  return { scale: x[0], link, P };
}
