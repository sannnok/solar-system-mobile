/**
 * ArmLab — interactive armwrestling biomechanics, built to run as a Telegram
 * Mini App (and in any browser).
 *
 * Each frame: advance the rep clock → pose the arm → resolve muscle tubes and
 * their activation → draw force vectors and joint readouts → render. With the
 * weak-link sheet open, a frameless probe rig also works out the torque on
 * every joint against the athlete's maximums a few times a second.
 */

import * as THREE from 'three';

import { MUSCLES } from './data/anatomy.js';
import { EXERCISES, activationsAt, effort, phaseAt, poseAt, variantOf } from './data/exercises.js';
import { jointDemands } from './data/mechanics.js';
import { ACTIONS, TYPICAL } from './data/strength.js';
import {
  DEFAULT_GRIP,
  GRIP_PARAMS,
  MatchSolver,
  PAD_DISTANCE,
  PAD_LATERAL,
  PROFILES,
  TECHNIQUES,
  activationsFromDemands,
  naturalRotation,
  profileCaps,
} from './data/match.js';
import { STARTS, framesReached, posesAt, simulateBout, traceAt, yieldAt } from './data/bout.js';
import { FreeArm, pegSites } from './data/peg.js';
import { createMatchPanel } from './matchPanel.js';
import { createMaximaPanel } from './maxima.js';
import { createDrawer } from './drawer.js';
import { gainInTest } from './data/tests.js';
import { CameraRig, VIEWS } from './render/camera.js';
import { MuscleSystem } from './render/muscles.js';
import { Overlays } from './render/overlays.js';
import { OTHER_SHOULDER, Rig } from './render/rig.js';
import { createStage, groundUnder } from './render/stage.js';
import { graspEachOther } from './render/grasp.js';
import { telegram } from './telegram.js';
import { reloadFresh, watchForUpdate } from './version.js';
import { createUI } from './ui.js';
import { createWeakPanel } from './weak.js';

const BACKGROUND = '#070b12';
const PEAK_PHASE = 2;
const G = 9.81;
const CAPS_KEY = 'armlab.capacities';
const OPP_KEY = 'armlab.opp.capacities';
const ENTRIES_KEY = 'armlab.entries';
const SIZE_KEY = 'armlab.size';

telegram.init(BACKGROUND);

// ── scene ──────────────────────────────────────────────────────────────────

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();

// The rig is authored as a mirror image (see render/rig.js); flipping x makes it
// a right arm. three.js flips face culling for negative scale on its own.
const mirrored = new THREE.Group();
mirrored.scale.x = -1;
scene.add(mirrored);
const table = createStage(scene, { padDistance: PAD_DISTANCE, lateral: PAD_LATERAL });

const rig = new Rig();
const ghost = new Rig({ ghost: true });
ghost.root.visible = false;
mirrored.add(rig.root, ghost.root);
mirrored.updateMatrixWorld(true);

// Muscles and overlays are built from world-space points, so they sit outside the mirror.
const time = { value: 0 };
const muscles = new MuscleSystem(rig, MUSCLES, time);
scene.add(muscles.group);
muscles.captureRest();

// The opponent for the match: the same arm turned 180° about the vertical
// (not mirrored — that would be a left arm). His pad and peg are the table's.
const oppOuter = new THREE.Group();
oppOuter.rotation.y = Math.PI;
oppOuter.position.set(PAD_LATERAL, 0, PAD_DISTANCE);
const oppMirror = new THREE.Group();
oppMirror.scale.x = -1;
oppOuter.add(oppMirror);
scene.add(oppOuter);
const OPP_TONE = { bone: 0xe9c29a, skin: 0xffa860 };
const oppRig = new Rig({ tone: OPP_TONE });
oppMirror.add(oppRig.root);
oppOuter.updateMatrixWorld(true);
const oppMuscles = new MuscleSystem(oppRig, MUSCLES, time);
scene.add(oppMuscles.group);
oppMuscles.captureRest();
oppOuter.visible = false;
oppMuscles.group.visible = false;
const solver = new MatchSolver();

/**
 * Each one's other hand on his peg (data/peg.js), drawn in the match only:
 * the rig without the mirror is a left arm, its chest hidden (the working
 * rig draws it). In the lock it is the arm the solve hung there; in breaks
 * and bouts a probe arm follows the shoulder, solved from where it was, and
 * the drawn one copies its pose.
 */
function freeArm(outer, tone) {
  const look = new Rig({ tone });
  look.torso.visible = false;
  look.setLayer('gear', false);
  outer.add(look.root);
  return { solver: new FreeArm(outer), look, pose: undefined };
}
const freeMe = freeArm(scene);
const freeOpp = freeArm(oppOuter, OPP_TONE);
freeMe.look.root.visible = false;
function placeFree(free, r, site, solved) {
  const held = solved ?? free.solver.hold(r.torso.localToWorld(OTHER_SHOULDER.clone()), r.size, site, free.pose);
  free.pose = held.pose;
  free.look.root.position.copy(held.root);
  free.look.update(held.pose);
}

const view = new CameraRig(canvas);
const overlays = new Overlays(scene, rig, document.getElementById('labels'), { ground: (x, z) => groundUnder(table, x, z) });
const infoById = new Map(MUSCLES.map((m) => [m.id, m]));
const LEVERAGE = Object.fromEntries(MUSCLES.filter((m) => m.leverage).map((m) => [m.id, m.leverage]));
const probe = new Rig({ probe: true });

// ── state & UI ─────────────────────────────────────────────────────────────

const state = {
  exercise: EXERCISES[0],
  u: 0,
  playing: true,
  speed: 1,
  mode: 'technique',
  layers: { muscles: true, bones: true, skin: true, vectors: true },
  selected: null,
  phase: -1,
  acts: {},
  variant: EXERCISES[0].variants[0],
  forceKg: 15,
  caps: { ...TYPICAL },
  ownCaps: false,
  oppCaps: null, // a real opponent's maxima, for the "Мой соперник" profile
  entries: { me: null, opp: null }, // what each typed in: kg, reps, lever per action
  size: { me: null, opp: null }, // each one's arm lengths, cm (null: the rig's own)
  match: {
    on: false,
    me: 'hook',
    opp: 'top',
    profile: 'same',
    grip: { ...DEFAULT_GRIP, rotation: naturalRotation('hook', 'top') },
    result: null,
    oppActs: {},
    anim: null,
    start: 'even', // who is quicker off the referee's call (data/bout.js, STARTS)
  },
};

const ui = createUI({
  exercises: EXERCISES,
  views: VIEWS,
  layers: state.layers,
  on: {
    exercise: selectExercise,
    match: enterMatch,
    view(id) {
      view.go(id);
      ui.setView(id);
      telegram.haptic('select');
    },
    layer: setLayer,
    togglePlay: () => setPlaying(!state.playing),
    speed: (s) => (state.speed = s),
    scrub(u) {
      setPlaying(false);
      state.u = u;
    },
    mode: setMode,
    variant: selectVariant,
    weak: () => setWeak(!weak.open),
    closeMuscle: () => selectMuscle(null),
    fullscreen: () => telegram.toggleFullscreen(),
  },
});

const weak = createWeakPanel({
  on: {
    close: () => setWeak(false),
    edit: () => setMaxima(true, 'me'),
    force(kg) {
      state.forceKg = kg;
      weak.setForce(kg, state.variant.resist.kind === 'cable');
      updateWeak();
    },
  },
});
weak.setCapacities(false);

// Weights from the gym, mine and a real opponent's, turned into maxima (maxima.js, data/tests.js).
const maxima = createMaximaPanel({
  actions: ACTIONS,
  typical: TYPICAL,
  on: {
    close: () => setMaxima(false),
    save(who, caps, entries, size) {
      state.entries[who] = entries;
      state.size[who] = size;
      telegram.storage.set(SIZE_KEY, JSON.stringify(state.size));
      applySizes();
      if (who === 'me') {
        state.caps = caps;
        state.ownCaps = true;
        weak.setCapacities(true);
        telegram.storage.set(CAPS_KEY, JSON.stringify(caps));
      } else {
        state.oppCaps = caps;
        telegram.storage.set(OPP_KEY, JSON.stringify(caps));
        // Entering an opponent means fighting him.
        state.match.profile = 'custom';
        matchPanel.setProfile('custom');
      }
      telegram.storage.set(ENTRIES_KEY, JSON.stringify(state.entries));
      telegram.haptic('success');
      updateWeak();
      if (state.match.on) solveMatch(true);
    },
  },
});
const parse = (raw) => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // a corrupt value just means typical maxima
  }
};
Promise.all([CAPS_KEY, OPP_KEY, ENTRIES_KEY, SIZE_KEY].map((k) => telegram.storage.get(k))).then(([caps, opp, entries, size]) => {
  const mine = parse(caps);
  const theirs = parse(opp);
  state.entries = { me: null, opp: null, ...(parse(entries) ?? {}) };
  state.size = { me: null, opp: null, ...(parse(size) ?? {}) };
  applySizes();
  if (mine) {
    state.caps = { ...TYPICAL, ...mine };
    state.ownCaps = true;
    weak.setCapacities(true);
  }
  if (theirs) state.oppCaps = { ...TYPICAL, ...theirs };
  maxima.set('me', { caps: state.caps, entries: state.entries.me, size: state.size.me, own: Boolean(mine) });
  maxima.set('opp', { caps: state.oppCaps ?? TYPICAL, entries: state.entries.opp, size: state.size.opp, own: Boolean(theirs) });
  if (state.match.on && (mine || theirs)) solveMatch(true);
});

let gripHaptic = 0;
const matchPanel = createMatchPanel({
  techniques: TECHNIQUES,
  profiles: PROFILES,
  params: GRIP_PARAMS,
  initial: state.match,
  on: {
    change(patch) {
      const m = state.match;
      Object.assign(m, patch);
      // New techniques settle the lock's rotation afresh, halfway between them.
      if (patch.me || patch.opp) m.grip.rotation = naturalRotation(m.me, m.opp);
      matchPanel.setGrip(m.grip);
      solveMatch(true);
      telegram.haptic('select');
    },
    grip(patch, final) {
      Object.assign(state.match.grip, patch);
      matchPanel.setGrip(state.match.grip);
      solveMatch(final);
      const now = performance.now();
      if (final || now - gripHaptic > 120) {
        gripHaptic = now;
        telegram.haptic('select');
      }
    },
    play: playBout,
    start(id) {
      state.match.start = id;
      telegram.haptic('select');
    },
    maxima: () => setMaxima(true, state.match.profile === 'custom' ? 'opp' : 'me'),
    tab: () => requestAnimationFrame(layout),
  },
});
matchPanel.setGrip(state.match.grip);

/** The match: both arms locked in a grip, solved by statics (data/match.js). */
function enterMatch() {
  state.match.on = true;
  selectMuscle(null);
  setWeak(false);
  if (maxima.open) setMaxima(false);
  ghost.root.visible = false;
  ui.setMatchMode(true);
  matchPanel.hidden = false;
  oppOuter.visible = true;
  freeMe.look.root.visible = true;
  oppMuscles.group.visible = state.layers.muscles;
  rig.setLayer('gear', false);
  oppRig.setLayer('gear', false);
  document.getElementById('now').hidden = true; // the sheet lists both athletes' links instead
  solveMatch(true);
  // Aim at the grip, a little below it so both elbows stay in frame.
  const c = state.match.result.contact;
  view.setShift([c.x, c.y - 1.0 - 2.35, c.z + 0.2], 1.1);
  view.go('side');
  ui.setView('side');
  telegram.haptic('select');
  requestAnimationFrame(layout);
}

function leaveMatch() {
  if (!state.match.on) return;
  stopBout();
  state.match.on = false;
  document.getElementById('now').hidden = false;
  ui.setMatchMode(false);
  matchPanel.hidden = true;
  oppOuter.visible = false;
  freeMe.look.root.visible = false;
  oppMuscles.group.visible = false;
  rig.setLayer('gear', true);
  overlays.setMatch(null);
  ghost.root.visible = state.mode === 'error';
  ui.setMode(state.mode);
}

/** The opponent's lengths: the entered ones for "Мой соперник", mine for "Как ты" and "+30%", the rig's own otherwise. */
const oppSize = () => {
  const p = state.match.profile;
  if (p === 'custom') return state.size.opp;
  return p === 'same' || p === 'stronger' ? state.size.me : null;
};

const matchSettings = () => {
  const m = state.match;
  return {
    me: m.me,
    opp: m.opp,
    grip: { ...m.grip },
    capsMe: state.caps,
    capsOpp: profileCaps(m.profile, state.caps, state.oppCaps),
    sizeMe: state.size.me,
    sizeOpp: oppSize(),
  };
};

/**
 * Give the drawn arms (and the exercise probe) their athletes' lengths. Each
 * muscle's resting length is taken again, so a longer forearm does not read as
 * a stretched muscle.
 */
const REST = { pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, grip: 0.95 };
let sized = '';
function applySizes() {
  const key = JSON.stringify([state.size.me, oppSize()]);
  if (key === sized) return;
  sized = key;
  for (const [r, sys, size] of [[rig, muscles, state.size.me], [oppRig, oppMuscles, oppSize()]]) {
    r.setSize(size ?? {});
    const pose = r.pose;
    r.update(REST);
    sys.captureRest();
    r.update(pose);
  }
  ghost.setSize(state.size.me ?? {});
  probe.setSize(state.size.me ?? {});
  freeMe.look.setSize(state.size.me ?? {});
  freeOpp.look.setSize(oppSize() ?? {});
}

/** Solve the lock-up and show it; `sweeps` also redraws the grip curves (a few dozen solves). */
function solveMatch(sweeps = false) {
  const m = state.match;
  stopBout();
  applySizes();
  const result = solver.solve(matchSettings());
  m.result = result;
  // While a slider is being dragged the arms follow at once and the fingers
  // catch up a few times a second (the frame loop); a settled grip closes now.
  showLock(result.poses.meRad, result.poses.oppRad, result, { grasp: sweeps });
  m.graspDue = !sweeps;
  state.acts = activationsFromDemands(result.me, result.poses.me, LEVERAGE, { thumb: result.zones.thumbShare.me });
  m.oppActs = activationsFromDemands(result.opp, result.poses.opp, LEVERAGE, { thumb: result.zones.thumbShare.opp });
  muscles.update(state.acts);
  oppMuscles.update(m.oppActs);
  // What each free hand does to its peg: the peg's push on it, reversed.
  const pegs = result.trunk && { me: result.trunk.me.peg.force.clone().negate(), opp: result.trunk.opp.peg.force.clone().negate() };
  overlays.setMatch({ contact: result.contact.clone(), fMe: result.efforts.me.F, fOpp: result.efforts.opp.F, oppRig, pads: result.pads, pegs, free: [freeMe.look, freeOpp.look] });
  showZones();
  matchPanel.render(result);
  // The verdict rests on the contested direction being an even mix of the two intents; show what 40/60 does.
  const margins = [0.4, 0.6].map((split) => solver.solve({ ...matchSettings(), split, trunk: false }).margin).concat(result.margin);
  matchPanel.renderRange(Math.min(...margins), Math.max(...margins));
  if (sweeps) scheduleSweeps();
}

const FULL_GRIP = TECHNIQUES[0].pose.grip;
const _digits = (r, angles) => r.digits.forEach((d, i) => r.setDigit(d, angles[i]));

/**
 * Pose both arms. `grasp` closes the fingers round the other hand and locks
 * the thumbs (render/grasp.js); `digits` puts them where a precomputed grasp
 * had them; with neither they keep the handle grip until the next grasp.
 */
function showLock(poseMe, poseOpp, result, { grasp = true, digits = null } = {}) {
  rig.update(poseMe);
  oppOuter.position.copy(result.offset);
  oppOuter.updateMatrixWorld(true);
  oppRig.update(poseOpp);
  // The lock as solved: its free arms are in the result (not when a sweep skipped the trunk).
  const lock = poseMe === result.poses.meRad && result.trunk;
  const sites = pegSites(result.offset);
  placeFree(freeMe, rig, sites.me, lock ? result.trunk.me.peg : null);
  placeFree(freeOpp, oppRig, sites.opp, lock ? result.trunk.opp.peg : null);
  if (digits) {
    _digits(rig, digits.me);
    _digits(oppRig, digits.opp);
  } else if (grasp) {
    return graspEachOther(rig, oppRig, { reachMe: poseMe.grip / FULL_GRIP, reachOpp: poseOpp.grip / FULL_GRIP });
  }
  return null;
}

// Where the grip holds, drawn where it is on the hands as they are posed now.
const _tip = new THREE.Vector3();
function fingerPads(r) {
  const c = new THREE.Vector3();
  let n = 0;
  for (const d of r.digits) {
    if (d === r.thumb) continue;
    for (const k of [1, 2]) {
      c.add(_tip.set(0, d.lens[k] * 0.5, 0).applyMatrix4(d.joints[k].matrixWorld));
      n++;
    }
  }
  return c.divideScalar(n);
}
const thumbPad = (r) => new THREE.Vector3(0, r.thumb.lens[2] * 0.7, 0).applyMatrix4(r.thumb.joints[2].matrixWorld);
function showZones() {
  const r = state.match.result;
  const z = r.zones;
  const share = (list) => list.find((d) => d.joint === 'grip')?.share ?? null;
  overlays.setZones({
    palm: { at: overlays.match.contact, load: z.palm, share: null },
    me: { at: fingerPads(rig), load: z.me, share: share(r.me) },
    opp: { at: fingerPads(oppRig), load: z.opp, share: share(r.opp) },
    thumbs: { at: thumbPad(rig).add(thumbPad(oppRig)).multiplyScalar(0.5), load: z.thumbs, share: Math.max(z.thumbShare.me, z.thumbShare.opp) },
  });
}

let lastGrasp = 0;
/** Fingers that fell behind a slider catch up, at most a few times a second. */
function catchUpGrasp(now) {
  const m = state.match;
  if (!m.graspDue || now - lastGrasp < 120) return;
  lastGrasp = now;
  m.graspDue = false;
  showLock(m.result.poses.meRad, m.result.poses.oppRad, m.result);
  showZones();
}

// The grip curves: one parameter per task, so a slider never waits on them.
let sweepRun = 0;
function scheduleSweeps() {
  const run = ++sweepRun;
  const settings = matchSettings();
  const out = {};
  const keys = GRIP_PARAMS.map((p) => p.key);
  const next = () => {
    if (run !== sweepRun || !state.match.on) return;
    const key = keys.shift();
    out[key] = solver.sweep(settings, key);
    if (keys.length) setTimeout(next, 0);
    else {
      matchPanel.renderSweeps(out, settings.grip, state.match.result.margin);
      setTimeout(() => run === sweepRun && showNeeds(settings), 0);
      setTimeout(() => run === sweepRun && showMuscleVerdict(settings), 0);
    }
  };
  setTimeout(next, 30);
}

/**
 * The same lock held by muscles (data/muscleModel.js): a draft verdict beside
 * the main one, with what gives first on my side — muscles at their limit, or
 * the shoulder, trunk and grip links that stay on action maxima.
 */
function showMuscleVerdict(settings) {
  const r = state.match.result;
  const mm = solver.muscles(r, settings);
  if (mm.margin == null) {
    matchPanel.renderMuscles({ margin: null });
    return;
  }
  const muscles = Object.entries(mm.me.activations)
    .filter(([, a]) => a > 0.99)
    .map(([id]) => infoById.get(id).short);
  const links = mm.me.links.filter((l) => l.share > 0.99).map((l) => (l.id === 'grip' ? 'хват' : ACTIONS.find((a) => a.id === l.id).name));
  const side = (x) => (Math.abs(x) < 0.005 ? 0 : Math.sign(x));
  matchPanel.renderMuscles({ margin: mm.margin, mine: [...muscles, ...links].slice(0, 2), agrees: side(mm.margin) === side(r.margin) });
}

/** What it would take to win, in what the athlete lifts (data/tests.js), on the links tab. */
function showNeeds(settings) {
  const r = state.match.result;
  const custom = state.match.profile === 'custom' ? Boolean(state.oppCaps) : null;
  if (r.winner === 'me') {
    matchPanel.renderNeeds({ winning: true, first: r.me[0].action.name, custom });
    return;
  }
  const { list } = solver.needs(settings);
  const kg = (x) => String(Math.max(0.5, Math.ceil(x * 2) / 2)).replace('.', ',');
  matchPanel.renderNeeds({
    custom,
    list: list.map((n) => {
      const g = gainInTest(n.action.id, n.from, n.to, state.entries.me?.[n.action.id]?.lever ?? null);
      const amount = g.unit === 'кг' ? `+${kg(g.amount)} кг` : `+${Math.ceil(g.amount)} ${g.unit}`;
      return { name: n.action.name.toLowerCase(), gain: amount };
    }),
  });
}

/**
 * A bout in time (data/bout.js): the lock's path both ways, the bout run
 * over it, the fingers closed at the keyframes it reaches, then played back —
 * "Готовы…" while all that is worked out, then from the referee's "Go".
 */
const BOUT_PLAY = { maxSpan: 4, hold: 1.4, back: 0.6 };
function playBout() {
  const m = state.match;
  if (!m.result || m.anim) return;
  const result = m.result;
  const settings = matchSettings();
  m.anim = { phase: 'ready', result };
  matchPanel.setPlaying(true);
  matchPanel.renderBout({ phase: 'ready' });
  telegram.haptic('medium');
  setTimeout(() => {
    if (m.anim?.result !== result) return;
    const path = solver.boutPath(result);
    const bout = simulateBout(path, {
      capsMe: { ...TYPICAL, ...settings.capsMe },
      capsOpp: { ...TYPICAL, ...settings.capsOpp },
      start: STARTS[m.start],
    });
    // The keyframes it reaches, each with its fingers closed (a few per tick).
    const reached = framesReached(path, bout.trace);
    const digits = { forward: [], backward: [] };
    const todo = [];
    for (const key of ['forward', 'backward']) for (const i of [...reached[key]].sort((a, b) => a - b)) todo.push([key, i]);
    const close = () => {
      if (m.anim?.result !== result) return;
      const t0 = performance.now();
      while (todo.length && performance.now() - t0 < 30) {
        const [key, i] = todo.shift();
        const f = path[key].frames[i];
        digits[key][i] = showLock(f.me, f.opp, result);
      }
      if (todo.length) {
        setTimeout(close, 0);
        return;
      }
      const end = bout.end.t;
      m.anim = { phase: 'live', result, path, bout, digits, t: 0, speed: Math.max(1, end / BOUT_PLAY.maxSpan), buzzed: false };
      telegram.haptic('heavy');
    };
    setTimeout(close, 0);
  }, 30);
}

function stopBout() {
  if (!state.match.anim) return;
  state.match.anim = null;
  matchPanel.setPlaying(false);
}

const _grip = new THREE.Vector3();
const toDegrees = (pose) => Object.fromEntries(Object.entries(pose).map(([k, v]) => [k, k === 'grip' ? v : (v * 180) / Math.PI]));
function stepBout(dt) {
  const m = state.match;
  const a = m.anim;
  if (a.phase !== 'live') return;
  const { bout, path, result } = a;
  const end = bout.end.t;
  a.t += dt * (a.t < end ? a.speed : 1);
  const t = Math.min(a.t, end);
  if (a.t >= end && !a.buzzed) {
    a.buzzed = true;
    if (bout.winner) telegram.haptic(bout.winner === 'me' ? 'success' : 'error');
  }
  if (a.t > end + BOUT_PLAY.hold + BOUT_PLAY.back) {
    showLock(result.poses.meRad, result.poses.oppRad, result, { digits: a.digits.forward[0] });
    overlays.match.contact.copy(result.contact);
    state.acts = activationsFromDemands(result.me, result.poses.me, LEVERAGE, { thumb: result.zones.thumbShare.me });
    m.oppActs = activationsFromDemands(result.opp, result.poses.opp, LEVERAGE, { thumb: result.zones.thumbShare.opp });
    showZones();
    stopBout();
    return;
  }
  // After the hold the arms go back to the lock.
  const back = a.t > end + BOUT_PLAY.hold ? (a.t - end - BOUT_PLAY.hold) / BOUT_PLAY.back : 0;
  const { x, entry } = traceAt(bout.trace, t);
  const at = posesAt(path, x * (1 - back));
  const key = at.branch === path.forward ? 'forward' : 'backward';
  const da = a.digits[key][at.i] ?? a.digits.forward[0];
  const db = a.digits[key][at.i + 1] ?? da;
  const blend = (p, q) => p.map((d, j) => d.map((v, k) => v + (q[j][k] - v) * at.w));
  showLock(at.me, at.opp, result, { digits: { me: blend(da.me, db.me), opp: blend(da.opp, db.opp) } });
  overlays.match.contact.copy(rig.hand.localToWorld(_grip.copy(result.bear.me)));
  state.acts = activationsFromDemands(entry.links.me, toDegrees(at.me), LEVERAGE);
  m.oppActs = activationsFromDemands(entry.links.opp, toDegrees(at.opp), LEVERAGE);
  showZones();
  matchPanel.renderBout({
    phase: a.t >= end ? 'done' : 'live',
    t,
    kg: entry.kg,
    position: yieldAt(path, x),
    trace: bout.trace,
    end,
    outcome: bout,
    speed: a.speed,
  });
}

function selectExercise(id) {
  leaveMatch();
  const index = Math.max(EXERCISES.findIndex((e) => e.id === id), 0);
  const ex = EXERCISES[index];
  state.exercise = ex;
  state.u = 0;
  state.phase = -1;
  ui.setExercise(ex, index);
  state.variant = ex.variants[0];
  ui.setVariants(ex.variants, state.variant.id);
  overlays.configure(ex, state.variant);
  weak.setForce(state.forceKg, state.variant.resist.kind === 'cable');
  view.setShift(ex.cameraShift);
  view.go(ex.camera, !view.view);
  ui.setView(ex.camera);
  setPlaying(true);
  telegram.haptic('select');
  requestAnimationFrame(layout); // the error card's height may have changed
}

function selectVariant(id) {
  state.variant = variantOf(state.exercise, id);
  ui.setVariant(state.variant.id);
  overlays.configure(state.exercise, state.variant);
  weak.setForce(state.forceKg, state.variant.resist.kind === 'cable');
  updateWeak();
  telegram.haptic('select');
}

/** The maxima sheet, for me or for the opponent. */
function setMaxima(open, who = 'me') {
  if (open) {
    selectMuscle(null);
    weak.hide();
    maxima.show(who);
    telegram.backButton(true, () => setMaxima(false));
    telegram.haptic('light');
  } else {
    maxima.hide();
    telegram.backButton(false);
  }
}

/** Only one sheet over the controls at a time; Telegram's back button closes it. */
function setWeak(open) {
  if (open) {
    selectMuscle(null);
    maxima.hide();
    weak.show();
    updateWeak();
    telegram.backButton(true, () => setWeak(false));
    telegram.haptic('light');
  } else {
    weak.hide();
    telegram.backButton(false);
  }
}

function updateWeak() {
  if (!weak.open) return;
  const ex = state.exercise;
  const demands = jointDemands(probe, poseAt(ex, state.u).rad, state.variant.resist, state.forceKg * G, state.caps);
  const phase = ex.phases[phaseAt(ex, state.u)].name;
  const against = ex.variants.length > 1 ? ` · ${state.variant.label.toLowerCase()}` : '';
  weak.render(`${ex.title}${against} · ${phase}`, demands);
}

function setPlaying(playing) {
  state.playing = playing;
  ui.setPlaying(playing);
}

function setMode(mode) {
  state.mode = mode;
  ghost.root.visible = mode === 'error';
  ui.setMode(mode);
  telegram.haptic(mode === 'error' ? (state.exercise.error.danger ? 'error' : 'warning') : 'select');
  requestAnimationFrame(layout);
}

function setLayer(id, visible) {
  state.layers[id] = visible;
  if (id === 'muscles') {
    muscles.group.visible = visible;
    oppMuscles.group.visible = visible && state.match.on;
  } else if (id === 'vectors') overlays.setVisible(visible);
  else {
    for (const r of [rig, oppRig, freeMe.look, freeOpp.look]) r.setLayer(id, visible);
  }
  telegram.haptic('select');
}

function selectMuscle(id) {
  state.selected = id;
  muscles.select(id);
  if (id) {
    if (weak.open) weak.hide();
    if (maxima.open) maxima.hide();
    ui.openMuscle(infoById.get(id));
    ui.setMuscleLoad(state.acts[id] ?? 0);
    telegram.backButton(true, () => selectMuscle(null));
    telegram.haptic('light');
  } else {
    ui.closeMuscle();
    telegram.backButton(false);
  }
}

// ── Telegram chrome ────────────────────────────────────────────────────────

if (telegram.user?.first_name) {
  ui.el.hello.textContent = `Привет, ${telegram.user.first_name}! Разберём технику`;
}
if (!telegram.inside) ui.el.badge.textContent = 'прототип · браузер';

// The page started: a stale-cache reload (index.html) is no longer pending.
try {
  sessionStorage.removeItem('armlab.stale');
} catch {
  // storage may be off; nothing to clear
}

// A new build on the server: the badge becomes the way to reload into it.
const checkVersion = watchForUpdate((version) => {
  const badge = ui.el.badge;
  badge.textContent = '↻ Новая версия';
  badge.title = 'Вышла новая версия ArmLab — нажми, чтобы перезагрузить';
  badge.classList.add('badge--update');
  badge.setAttribute('role', 'button');
  badge.tabIndex = 0;
  const go = () => {
    telegram.haptic('medium');
    reloadFresh(version);
  };
  badge.addEventListener('click', go);
  badge.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && go());
  telegram.haptic('light');
});
ui.el.fullscreen.hidden = !telegram.canFullscreen;
telegram.mainButton('Добавить в мою программу', () =>
  telegram.popup(
    'Это прототип',
    'В полной версии упражнение попадёт в твою программу, а бот напомнит о тренировке и запишет результат. Персональные программы — по подписке в Telegram Stars.',
  ),
);
telegram.on('viewportChanged', () => layout());
telegram.on('fullscreenChanged', () => requestAnimationFrame(layout));

// ── input: tap a muscle, keys ──────────────────────────────────────────────

const raycaster = new THREE.Raycaster();
let down = null;
canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY, t: performance.now() }));
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const quick = performance.now() - down.t < 400;
  down = null;
  if (moved > 8 || !quick) return;
  if (!state.layers.muscles) return;
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, view.camera);
  const hit = muscles.pick(raycaster);
  if (hit) selectMuscle(hit.id);
  else if (state.selected) selectMuscle(null);
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    setPlaying(!state.playing);
  } else if (e.code === 'Escape') {
    selectMuscle(null);
    setWeak(false);
    setMaxima(false);
  }
});

// ── layout ─────────────────────────────────────────────────────────────────

let width = 1;
let height = 1;

// The sheet pulls down to a peek: the verdict in a match, the phase and timeline in an exercise.
const drawer = createDrawer({
  sheet: ui.el.sheet,
  handle: document.getElementById('sheet-grip'),
  peek() {
    const keep = state.match.on ? document.querySelector('.match__result') : document.querySelector('.timeline');
    return keep.offsetTop + keep.offsetHeight + 10;
  },
  onChange: () => layout(),
});

function layout() {
  drawer.refresh();
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  renderer.setSize(width, height, false);
  const covers = ui.covers();
  view.resize(width, height, covers.top, covers.bottom);
  const root = document.documentElement.style;
  root.setProperty('--now-top', `${Math.round(covers.header + 2)}px`);
  root.setProperty('--sheet-h', `${Math.round(covers.bottom)}px`);
}

new ResizeObserver(layout).observe(document.getElementById('app'));
new ResizeObserver(layout).observe(ui.el.sheet);
new ResizeObserver(layout).observe(document.getElementById('now'));

// ── loop ───────────────────────────────────────────────────────────────────

let last = performance.now();
let nowTimer = 0;

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  time.value += dt;

  const ex = state.exercise;
  const inMatch = state.match.on;
  if (state.playing && !inMatch) state.u = (state.u + (dt * state.speed) / ex.duration) % 1;

  // A match is a static lock-up: its poses and muscles are set by solveMatch().
  const { deg, rad } = poseAt(ex, state.u);
  if (!inMatch) {
    rig.update(rad);
    state.acts = activationsAt(ex, state.u, { variant: state.variant, leverage: LEVERAGE });
    muscles.update(state.acts);
  } else if (state.match.anim) {
    stepBout(dt);
    muscles.update(state.acts);
    oppMuscles.update(state.match.oppActs);
  } else catchUpGrasp(now);

  const danger = state.mode === 'error' && Boolean(ex.error.danger);
  if (state.mode === 'error') {
    ghost.update(poseAt(ex, state.u, 'error').rad);
    ghost.setDanger(danger ? 0.5 + 0.5 * Math.sin(time.value * 6) : 0);
  }

  view.update(dt);
  view.camera.updateMatrixWorld();
  overlays.update({
    pose: deg,
    effort: effort(state.u),
    camera: view.camera,
    width,
    height,
    ghost: state.mode === 'error' ? ghost : null,
    danger,
  });

  const phase = phaseAt(ex, state.u);
  if (!inMatch && phase !== state.phase) {
    state.phase = phase;
    ui.setPhase(ex, phase);
    // One firm tap at the top of every rep: feel the hold.
    if (state.playing && phase === PEAK_PHASE) telegram.haptic('medium');
  }
  ui.setProgress(state.u);

  nowTimer -= dt;
  if (nowTimer <= 0) {
    nowTimer = 0.15;
    const top = Object.entries(state.acts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, value]) => ({ id, value, name: infoById.get(id).short }));
    ui.setNow(top, selectMuscle);
    if (state.selected) ui.setMuscleLoad(state.acts[state.selected] ?? 0);
    updateWeak();
  }

  renderer.render(scene, view.camera);
  requestAnimationFrame(frame);
}

// `?debug` exposes the internals in the console.
if (new URLSearchParams(location.search).has('debug')) {
  window.armlab = { THREE, rig, ghost, probe, oppRig, freeMe, freeOpp, solver, muscles, oppMuscles, overlays, view, state, renderer, scene, playBout, solveMatch, checkVersion };
}

layout();
selectExercise(EXERCISES[0].id);
ui.setMode(state.mode);
requestAnimationFrame(frame);
