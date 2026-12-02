/**
 * A match in time: from the referee's "Go" until one arm breaks or the time
 * runs out. Stage 1: both athletes go all out from the start; no tactics.
 *
 * The lock moves along one line, x: 0 is the settled lock, +1 the opponent's
 * break and −1 mine, each the way MatchSolver.breakdown has that athlete give
 * (MatchSolver.boutPath). At every keyframe of that line the statics give each
 * athlete's links per unit of the contested wrench. Through the bout, each
 * link holds its maximum times
 *   activation  the athlete's drive: the tone of the set until he reacts to
 *               "Go", then rising to all-out (reaction time, rate of force
 *               development);
 *   fatigue     exp(−k ∫ load/maximum dt), the dynamic fatigue model of Ma et
 *               al. (2009);
 *   speed       Hill's force–velocity relation (1938): a link that moves the
 *               way it pushes is weaker the faster it goes, one forced back
 *               holds more, up to the eccentric plateau of a voluntary effort.
 * The hands push each other with one force, so the lock moves at the speed at
 * which both athletes' limits meet: the stronger side's links shorten until
 * they hold no more than the weaker side's links being stretched. No inertia:
 * at these forces the forearms and hands reach that speed within a few
 * hundredths of a second.
 *
 * Everything here but the statics is an estimate from general physiology
 * (BIOMECHANICS.md): reaction, force rise, the eccentric plateau, the joints'
 * top speed and the fatigue rate are not measured in armwrestlers.
 */

import { MODEL } from './match.js';
import { JOINTS, SHOULDER_COORDS } from './mechanics.js';
import { ACTIONS } from './strength.js';

export const BOUT = {
  dt: 0.02, // s
  maxTime: 30, // s: past this the bout stands undecided
  tone: 0.1, // drive while set, before "Go"
  reaction: 0.18, // s, to the referee's call
  rise: 0.12, // s, time constant of the force's rise (90% at 2.3×)
  omegaMax: 15, // rad/s, a joint's unloaded top speed
  hill: 0.25, // a/F0 of Hill's relation
  eccentric: 1.2, // how much more a voluntary effort holds while forced back
  eccentricRise: 0.05, // share of top speed at which half of that is reached
  fatigue: 1 / 60, // k, 1/s (Ma et al.: 1 min⁻¹)
  maxRate: 8, // fastest the lock line is crossed, 1/s
  // A lock that has not moved for this long with both at full drive stays: with
  // the same fatigue rate, both limits fall in step and the stand-off holds.
  stall: 3, // s
  still: 0.002, // of the line
  // After the break the hands go down onto the loser's touch pad. The model does
  // not solve that (how the winner brings his body over the hands): it is drawn,
  // and it takes this long — an estimate.
  pin: 0.4, // s
};

/** A quicker start: earlier off the call and a steeper rise. */
const FAST = { reaction: 0.15, rise: 0.1 };
export const STARTS = {
  even: { me: {}, opp: {} },
  me: { me: FAST, opp: {} },
  opp: { me: {}, opp: FAST },
};

const ARM = [...JOINTS, ...SHOULDER_COORDS];
const G = 9.81;
const actionOf = (joint, sign) => ACTIONS.find((a) => a.joint === joint && a.sign === sign);
const GRIP = ACTIONS.find((a) => a.id === 'grip');

/** The athlete's drive at t after "Go", 0..1. */
export function activation(t, { reaction = BOUT.reaction, rise = BOUT.rise } = {}) {
  if (t < reaction) return BOUT.tone;
  return BOUT.tone + (1 - BOUT.tone) * (1 - Math.exp(-(t - reaction) / rise));
}

/**
 * Hill's relation, as a multiple of the isometric maximum: u is the link's
 * speed over its top speed, + moving the way it pushes, − forced back.
 */
export function forceVelocity(u) {
  if (u >= 0) return Math.max(0, (1 - u) / (1 + u / BOUT.hill));
  const e = -u;
  return 1 + ((BOUT.eccentric - 1) * e) / (e + BOUT.eccentricRise);
}

/** How long a link holds a constant share of its fresh maximum (Ma et al., 2009), s. */
export function endurance(share) {
  return -Math.log(share) / (BOUT.fatigue * share);
}

/**
 * Where x falls on the line: the branch, the keyframe before it and how far
 * past. Up to 1 the break (its keyframes, `breakFrames`), from 1 to 2 the pin.
 */
function locate(path, x) {
  const branch = x >= 0 ? path.forward : path.backward;
  const n = branch.frames.length;
  const nb = branch.breakFrames;
  const a = Math.min(Math.abs(x), 2);
  const u = a <= 1 || n === nb ? Math.min(a, 1) * (nb - 1) : nb - 1 + (a - 1) * (n - nb);
  const i = Math.max(0, Math.min(Math.floor(u), n - 2));
  return { branch, i, w: Math.min(1, u - i), n };
}

/** Each athlete's links per unit at x (on the break), blended between keyframes. */
function unitAt(path, x) {
  const { branch, i, w } = locate(path, Math.max(-1, Math.min(1, x)));
  const [a, b] = [branch.statics[i], branch.statics[i + 1]];
  const side = (s) => {
    const loads = {};
    for (const q of Object.keys(a.perUnit[s].loads)) loads[q] = a.perUnit[s].loads[q] + (b.perUnit[s].loads[q] - a.perUnit[s].loads[q]) * w;
    const ga = a.perUnit[s].grip;
    const gb = b.perUnit[s].grip;
    return { loads, grip: ga ? { load: ga.load + (gb.load - ga.load) * w, max: ga.max } : null };
  };
  return { me: side('me'), opp: side('opp'), contact: a.contact + (b.contact - a.contact) * w };
}

/**
 * How each joint turns per unit of x when the lock moves in direction `dir`
 * from x (rad per unit x): the keyframe segment it moves into.
 */
function slopesAt(path, x, dir) {
  const forward = x > 0 || (x === 0 && dir > 0);
  const branch = forward ? path.forward : path.backward;
  const n = branch.breakFrames;
  const u = Math.min(Math.abs(x), 1) * (n - 1);
  const outward = forward === dir > 0;
  const i = Math.max(0, Math.min(n - 2, outward ? Math.floor(u) : Math.ceil(u) - 1));
  const sense = forward ? 1 : -1;
  const side = (s) => Object.fromEntries(ARM.map((q) => [q, sense * (branch.frames[i + 1][s][q] - branch.frames[i][s][q]) * (n - 1)]));
  return { me: side('me'), opp: side('opp') };
}

/**
 * One athlete's limit (the scale of the contested wrench he holds) with the
 * lock moving at `rate` (x per s), and, with `detail`, every link: its load
 * per unit, its fresh maximum and what it can hold now (tired, at this speed,
 * all-out).
 */
function limitOf(unit, slope, rate, drive, spent, caps, detail = false) {
  let S = Infinity;
  let first = null;
  const links = [];
  for (const [q, L] of Object.entries(unit.loads)) {
    if (Math.abs(L) < 1e-12) continue;
    const sign = L < 0 ? 1 : -1; // pulled towards −q: held with +q
    const action = actionOf(q, sign);
    const fresh = caps[action.id] ?? action.typical;
    let hold = fresh * Math.exp(-BOUT.fatigue * (spent[action.id] ?? 0));
    if (slope && q in slope) hold *= forceVelocity((slope[q] * rate * sign) / BOUT.omegaMax);
    const s = (drive * hold) / Math.abs(L);
    if (s < S) {
      S = s;
      first = action;
    }
    if (detail) links.push({ joint: q, action, perUnit: Math.abs(L), fresh, hold });
  }
  if (unit.grip) {
    const hold = unit.grip.max * Math.exp(-BOUT.fatigue * (spent.grip ?? 0));
    const s = (drive * hold) / unit.grip.load;
    if (s < S) {
      S = s;
      first = GRIP;
    }
    if (detail) links.push({ joint: 'grip', action: GRIP, perUnit: unit.grip.load, fresh: unit.grip.max, hold });
  }
  return { S, first, links };
}

/**
 * Run a bout over a lock's path (MatchSolver.boutPath). `start` gives each
 * athlete's reaction and rise (STARTS), `caps` each one's maxima. Returns the
 * trace (every step: time, x, the lock's speed, the force in kg, each one's
 * drive, weakest freshness and first link) and the outcome: who broke whom,
 * when, and at which link — or no one within maxTime.
 */
export function simulateBout(path, { capsMe, capsOpp, start = STARTS.even, maxTime = BOUT.maxTime } = {}) {
  const caps = { me: capsMe, opp: capsOpp };
  const spent = { me: {}, opp: {} };
  const go = Math.min(start.me.reaction ?? BOUT.reaction, start.opp.reaction ?? BOUT.reaction);
  const trace = [];
  let x = 0;
  let rate = 0;
  let t = 0;
  let winner = null;
  let stall = null;
  let breakTime = null;
  for (; t <= maxTime + 1e-9; t += BOUT.dt) {
    const drive = { me: activation(t, start.me), opp: activation(t, start.opp) };
    const unit = unitAt(path, x);
    const limits = (r) => {
      const slope = r === 0 ? null : slopesAt(path, x, Math.sign(r));
      return {
        me: limitOf(unit.me, slope?.me, r, drive.me, spent.me, caps.me),
        opp: limitOf(unit.opp, slope?.opp, r, drive.opp, spent.opp, caps.opp),
      };
    };
    const gap = (r) => {
      const l = limits(r);
      return l.me.S - l.opp.S;
    };
    // The speed at which the two limits meet. Before anyone reacts, the lock stays set.
    const g0 = t < go ? 0 : gap(0);
    rate = 0;
    if (Math.abs(g0) > 1e-9) {
      const dir = Math.sign(g0);
      let lo = 0;
      let hi = dir * BOUT.maxRate;
      const N = 24;
      for (let k = 1; k <= N; k++) {
        const r = dir * BOUT.maxRate * (k / N) ** 2;
        if (Math.sign(gap(r)) !== dir) {
          hi = r;
          break;
        }
        lo = r;
      }
      if (Math.sign(gap(hi)) !== dir) {
        for (let k = 0; k < 30; k++) {
          const mid = (lo + hi) / 2;
          if (Math.sign(gap(mid)) === dir) lo = mid;
          else hi = mid;
        }
        rate = (lo + hi) / 2;
      } else rate = hi;
    }
    // The force both hold at that speed, every link's load, and what it costs them.
    const slope = rate === 0 ? null : slopesAt(path, x, Math.sign(rate));
    const me = limitOf(unit.me, slope?.me, rate, drive.me, spent.me, caps.me, true);
    const opp = limitOf(unit.opp, slope?.opp, rate, drive.opp, spent.opp, caps.opp, true);
    const s = Math.min(me.S, opp.S);
    const fresh = {};
    for (const [side, l] of [['me', me], ['opp', opp]]) {
      let worst = 1;
      for (const k of l.links) {
        const share = (s * k.perUnit) / k.fresh;
        spent[side][k.action.id] = (spent[side][k.action.id] ?? 0) + share * BOUT.dt;
        worst = Math.min(worst, Math.exp(-BOUT.fatigue * spent[side][k.action.id]));
      }
      fresh[side] = worst;
    }
    trace.push({
      t,
      x,
      rate,
      kg: (s * unit.contact) / G,
      drive,
      fresh,
      first: { me: me.first, opp: opp.first },
      // Each link's load against what it can do now (tired, at this speed): the drive shows in it.
      links: {
        me: me.links.map((k) => ({ joint: k.joint, action: k.action, share: (s * k.perUnit) / k.hold })),
        opp: opp.links.map((k) => ({ joint: k.joint, action: k.action, share: (s * k.perUnit) / k.hold })),
      },
    });
    x += rate * BOUT.dt;
    if (x >= 1 || x <= -1) {
      winner = x >= 1 ? 'me' : 'opp';
      x = Math.sign(x);
      t += BOUT.dt;
      breakTime = t;
      trace.push({ ...trace[trace.length - 1], t, x, rate });
      // Then the pin, unless the grip opened: the hands go down onto the loser's pad.
      const branch = winner === 'me' ? path.forward : path.backward;
      if (!branch.slip) {
        const steps = Math.round(BOUT.pin / BOUT.dt);
        for (let k = 1; k <= steps; k++) {
          t += BOUT.dt;
          x = Math.sign(x) * (1 + k / steps);
          trace.push({ ...trace[trace.length - 1], t, x, rate: Math.sign(x) / BOUT.pin, pin: true });
        }
      }
      break;
    }
    // A stand-off: both at full drive and the lock still for BOUT.stall seconds.
    const back = Math.round(BOUT.stall / BOUT.dt);
    const full = Math.min(drive.me, drive.opp) > 0.99;
    if (full && trace.length > back && Math.abs(x - trace[trace.length - 1 - back].x) < BOUT.still) {
      stall = { since: trace[trace.length - 1 - back].t, t, x };
      break;
    }
  }
  const branch = winner === 'opp' ? path.backward : path.forward;
  return {
    trace,
    winner,
    // The pin (or, when the grip opened, the moment it did) and the break before it.
    time: winner ? t : null,
    breakTime,
    slip: Boolean(winner && branch.slip),
    link: winner ? branch.link : null,
    loser: winner ? (winner === 'me' ? 'opp' : 'me') : null,
    stall,
    end: { x, t: trace[trace.length - 1].t },
  };
}

/**
 * How far the lock at x has gone, in the yielding athlete's terms: who gives
 * (me for x < 0), at which link, and by how much — degrees of the joint, cm
 * of the shoulder dragged, or the share of the grip opened.
 */
export function yieldAt(path, x) {
  if (Math.abs(x) < 1e-9) return null;
  const branch = x > 0 ? path.forward : path.backward;
  // In the pin: how high the loser's hand is over his touch pad.
  if (Math.abs(x) > 1) {
    const { i, w } = locate(path, x);
    const h = branch.heights[i] + (branch.heights[i + 1] - branch.heights[i]) * w;
    return { side: branch.loser, link: branch.link, pin: true, amount: Math.max(0, h), unit: 'см' };
  }
  const q = branch.link.joint;
  const { YIELD, YIELD_BODY } = MODEL.breakdown;
  // The break's keyframes are evenly spaced in the yield (breakdown's t); a break cut short at the pad ends early.
  const f = (Math.abs(x) * (branch.breakFrames - 1)) / (branch.breakCount - 1);
  if (q === 'grip') return { side: branch.loser, link: branch.link, amount: f * 100, unit: '%' };
  if (q in YIELD) return { side: branch.loser, link: branch.link, amount: (f * YIELD[q] * 180) / Math.PI, unit: '°' };
  return { side: branch.loser, link: branch.link, amount: f * YIELD_BODY * 10, unit: 'см' };
}

/** The keyframes a trace reaches on each branch (for closing the fingers ahead of playback). */
export function framesReached(path, trace) {
  const out = { forward: new Set([0]), backward: new Set([0]) };
  for (const e of trace) {
    const { branch, i } = locate(path, e.x);
    const key = branch === path.forward ? 'forward' : 'backward';
    out[key].add(i);
    out[key].add(Math.min(i + 1, branch.frames.length - 1));
  }
  return out;
}

/** The lock's place at time t of a trace (interpolated), and the trace entry before it. */
export function traceAt(trace, t) {
  if (t <= trace[0].t) return { x: trace[0].x, entry: trace[0] };
  const last = trace[trace.length - 1];
  if (t >= last.t) return { x: last.x, entry: last };
  const i = Math.min(trace.length - 2, Math.floor(t / BOUT.dt));
  const [a, b] = [trace[i], trace[i + 1]];
  const w = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1)));
  return { x: a.x + (b.x - a.x) * w, entry: a };
}

/** Both arms' poses at x: the keyframes of its branch, blended. */
export function posesAt(path, x) {
  const { branch, i, w } = locate(path, x);
  const mix = (p, q) => Object.fromEntries(Object.keys(p).map((k) => [k, p[k] + (q[k] - p[k]) * w]));
  return { me: mix(branch.frames[i].me, branch.frames[i + 1].me), opp: mix(branch.frames[i].opp, branch.frames[i + 1].opp), branch, i, w };
}
