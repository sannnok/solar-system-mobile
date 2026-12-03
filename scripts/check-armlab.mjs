/**
 * Physics lint for ArmLab exercises: does the resistance oppose the movement,
 * does the athlete's force arrow drive it, and do the muscles that must hold
 * still joints carry weight?
 *
 * Method: virtual work (armwrestling/src/data/mechanics.js). For every joint
 * coordinate q — forearm rotation, wrist flexion and deviation, elbow,
 * shoulder rotation — the generalised force of a unit force F at point P is
 * Q = F · ∂P/∂q, with ∂P/∂q taken by finite differences on the real rig. No
 * axes or sign conventions are involved, so the mirrored rig or a wrongly
 * drawn arrow cannot fool it.
 *
 *   moving joint (≥ 8°)   resistance Q·Δq < 0, athlete's arrow Q·Δq > 0 — else a failure
 *   still joint           if the resistance loads it hard, the muscles holding
 *                         it against that pull must carry weight — else a warning
 *
 * Every resistance variant of every exercise is checked with its own weights.
 * Exits non-zero on failures, not on warnings.
 *
 *   npm run check:armlab
 */

import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Resolve the bare 'three' import the way the page's import map does.
const three = pathToFileURL(fileURLToPath(new URL('../vendor/three/three.module.min.js', import.meta.url))).href;
register(
  `data:text/javascript,${encodeURIComponent(
    `export async function resolve(s, c, next) { return s === 'three' ? { url: ${JSON.stringify(three)}, shortCircuit: true } : next(s, c); }`,
  )}`,
);

const THREE = await import('three');
const { Rig, HANDLE } = await import('../armwrestling/src/render/rig.js');
const { EXERCISES, poseAt, RHYTHM, weightsOf } = await import('../armwrestling/src/data/exercises.js');
const { resistanceLoads, virtualWork } = await import('../armwrestling/src/data/mechanics.js');

const JOINTS = { pron: 'ротация предплечья', flex: 'сгиб кисти', dev: 'отведение кисти', elbow: 'локоть', ir: 'ротация плеча' };
const MIN_RANGE = (8 * Math.PI) / 180;
const SAMPLES = [0.05, (RHYTHM.up + RHYTHM.top) / 2, (RHYTHM.top + RHYTHM.down) / 2]; // start, mid-lift, top
const TOLERANCE = 0.05; // per radian, unit force: below this the joint is simply not loaded

/** Who holds a joint against a pull in each direction (+ means pulled towards +q). */
const HOLDERS = {
  pron: { '+': ['supinator', 'biceps'], '-': ['pronatorTeres', 'pronatorQuadratus'] },
  flex: { '+': ['ecrl', 'ecrb', 'ecu', 'ed'], '-': ['fcu', 'fcr', 'fds', 'fdp'] },
  dev: { '+': ['fcu', 'ecu'], '-': ['ecrl', 'ecrb', 'fcr', 'apl'] },
  elbow: { '+': ['triceps'], '-': ['biceps', 'brachialis', 'brachioradialis'] },
  ir: { '+': ['infraspinatus'], '-': ['pec', 'lat', 'delt', 'teresMajor', 'subscapularis'] },
};
const HOLD_LOAD = 0.5;
const HOLD_WEIGHT = 0.3;

const rig = new Rig({ probe: true });
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const fmt = (list, dir) => list.map((v) => (v * dir).toFixed(2).padStart(6)).join('');

let failures = 0;
let warnings = 0;
for (const ex of EXERCISES) {
  const from = poseAt(ex, 0).rad;
  const to = poseAt(ex, RHYTHM.top).rad;
  const arrows = [].concat(ex.forces ?? ex.force).filter((f) => f.kind === 'linear');

  for (const variant of ex.variants) {
    const weights = weightsOf(ex, variant);
    console.log(`\n${ex.title}${ex.variants.length > 1 ? ` — ${variant.label}` : ''}`);
    const loads = SAMPLES.map((u) => resistanceLoads(rig, poseAt(ex, u).rad, variant.resist));
    const athlete = arrows.map((f) =>
      SAMPLES.map((u) => {
        const pose = poseAt(ex, u).rad;
        rig.update(pose);
        const dir = new THREE.Vector3(...f.dir).transformDirection((f.world ? rig.root : rig.hand).matrixWorld);
        return virtualWork(rig, pose, HANDLE[f.at], dir);
      }),
    );

    for (const [q, name] of Object.entries(JOINTS)) {
      const pull = loads.map((Q) => Q[q]);
      const delta = to[q] - from[q];

      if (Math.abs(delta) < MIN_RANGE) {
        const m = mean(pull);
        if (Math.abs(m) < HOLD_LOAD) continue;
        const holders = HOLDERS[q][m > 0 ? '+' : '-'];
        const best = Math.max(...holders.map((id) => weights[id] ?? 0));
        if (best >= HOLD_WEIGHT) continue;
        warnings++;
        console.log(`  ! ${name.padEnd(18)} держится против ${Math.abs(m).toFixed(2)}, а ${holders.join('/')} — максимум ${best}`);
        continue;
      }

      const dir = Math.sign(delta);
      const resistOk = pull.every((c) => c * dir < TOLERANCE);
      const arrowRows = athlete.map((rows) => rows.map((Q) => Q[q]));
      const arrowOk = arrowRows.every((list) => list.every((a) => a * dir > -TOLERANCE));
      if (!resistOk || !arrowOk) failures++;
      console.log(
        `  ${resistOk ? '✓' : '✗'} ${name.padEnd(18)} сопротивление ${fmt(pull, dir)}${resistOk ? '' : '  ← помогает движению'}` +
          arrowRows.map((list) => `   ${arrowOk ? '✓' : '✗'} усилие ${fmt(list, dir)}${arrowOk ? '' : '  ← против движения'}`).join(''),
      );
    }
  }
}

// ── the match: invariants of the two-arm statics (armwrestling/src/data/match.js) ──
const { MatchSolver, TECHNIQUES, DEFAULT_GRIP, naturalRotation } = await import('../armwrestling/src/data/match.js');
const { TYPICAL } = await import('../armwrestling/src/data/strength.js');
const solver = new MatchSolver();
// A trained arm: wrists, forearm and elbow two to two and a half times typical, a 55 kg grip.
const STRONG = {
  ...TYPICAL,
  wristFlex: 30,
  wristExt: 20,
  radialDev: 25,
  ulnarDev: 25,
  pronation: 20,
  supination: 22,
  elbowFlex: 120,
  elbowExt: 80,
  shoulderIR: 100,
  shoulderER: 60,
  grip: 55,
};
const match = (me, opp, grip = {}, caps = TYPICAL) =>
  solver.solve({ me, opp, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(me, opp), ...grip }, capsMe: caps, capsOpp: caps });
const expect = (ok, text, detail) => {
  if (!ok) failures++;
  console.log(`  ${ok ? '✓' : '✗'} ${text}${detail ? ` — ${detail}` : ''}`);
};
const pct = (x) => `${Math.round(x * 100)}%`;
const share = (list, joint) => list.find((d) => d.joint === joint)?.share ?? 0;
console.log('\nСхватка');
for (const t of TECHNIQUES) {
  const worst = Math.max(...[0.1, 0.5, 0.9].map((depth) => Math.abs(match(t.id, t.id, { depth }).margin)));
  expect(worst < 0.02, `${t.label}, зеркальная схватка — ничья при любой глубине`, `перевес до ${(worst * 100).toFixed(1)}%`);
}
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    if (a.id >= b.id) continue;
    const ab = match(a.id, b.id, { height: 1 });
    const ba = match(b.id, a.id, { height: -1 });
    expect(Math.abs((1 + ab.margin) * (1 + ba.margin) - 1) < 0.02, `${a.label} / ${b.label}: исход симметричен при обмене сторонами`);
    expect(
      ab.mismatch < 0.05 && ab.facing > 0.99,
      `${a.label} / ${b.label}: замок сходится`,
      `зазор ${(ab.mismatch * 10).toFixed(2)} см, ладони напротив на ${(ab.facing * 100).toFixed(1)}%`,
    );
  }
}
// Two hooks twist the same way, so the twist they contest mostly cancels; a hook and a top
// roll twist against each other. (The forearm still carries some rotation in hook against
// hook: the pull itself, acting off the forearm's axis, turns it.)
const hookHook = match('hook', 'hook');
const hookTop = match('hook', 'top');
const twist = (r) => r.wrench.M.length() * 1000; // mN·m per newton
expect(
  twist(hookHook) < 0.5 * twist(hookTop),
  'Два крюка крутят замок в одну сторону: оспариваемое кручение гасится, крюк и верх — крутят друг против друга',
  `${twist(hookHook).toFixed(0)} против ${twist(hookTop).toFixed(0)} мН·м на ньютон; ротация предплечья ${pct(share(hookHook.me, 'pron'))} против ${pct(share(hookTop.me, 'pron'))}`,
);
const { gripPoints } = await import('../armwrestling/src/data/match.js');
const level = gripPoints({ ...DEFAULT_GRIP, height: 0 });
const raised = gripPoints({ ...DEFAULT_GRIP, height: 2 });
const along = (raised.opp.y - level.opp.y - (raised.me.y - level.me.y)) * 10; // cm, one hand against the other
expect(Math.abs(along - 2) < 1e-9, 'Кисть на 2 см выше: точка встречи сдвигается на 2 см одной кисти относительно другой, по 1 см на каждой', `${along.toFixed(2)} см`);
const high = match('top', 'top', { height: 1.5 }).margin;
const low = match('top', 'top', { height: -1.5 }).margin;
expect(high > 0.1 && low < -0.1, 'Чья кисть выше, тот в выигрыше', `выше ты ${pct(high)}, выше соперник ${pct(low)}`);
// On the fingers with strong arms the grip opens: the top roll opens the hooker's
// hand, and a hand 3 cm lower loses its grip (it opens from about 3 cm).
const shallow = match('hook', 'top', { depth: 0 }, STRONG);
const deep = match('hook', 'top', { depth: 0.9 }, STRONG);
const lowered = match('top', 'top', { depth: 0, height: 3 }, STRONG);
const lowerish = match('top', 'top', { depth: 0, height: 2 }, STRONG);
expect(
  shallow.me[0].joint === 'grip' && lowered.opp[0].joint === 'grip' && lowerish.opp[0].joint !== 'grip',
  'Хват на пальцах, сильные руки: верх раскрывает хват крюковику, а у кисти на 3 см ниже раскрывается хват',
  `у крюковика первым сдаётся «${shallow.me[0].action.name.toLowerCase()}»; нижняя кисть: на 2 см — «${lowerish.opp[0].action.name.toLowerCase()}», на 3 см — «${lowered.opp[0].action.name.toLowerCase()}»`,
);
expect(
  share(deep.me, 'grip') < share(shallow.me, 'grip') && deep.me[0].joint !== 'grip',
  'Глубокий хват держит пальцы крюковика',
  `хват ${pct(share(shallow.me, 'grip'))} на мелком → ${pct(share(deep.me, 'grip'))} на глубоком`,
);
const strapped = match('hook', 'top', { depth: 0, straps: true }, STRONG);
expect(!strapped.me.some((d) => d.joint === 'grip'), 'Ремни снимают нагрузку с пальцев');
let worstGap = 0;
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    const r = match(a.id, b.id);
    const { frames } = solver.breakdown(r);
    const last = frames.at(-1);
    solver.me.rig.update(last.me);
    const pa = solver.me.rig.hand.localToWorld(r.at.me.clone());
    solver.opp.rig.update(last.opp);
    worstGap = Math.max(worstGap, pa.distanceTo(solver.opp.rig.hand.localToWorld(r.at.opp.clone())));
  }
}
expect(worstGap < 0.1, 'Срыв: руки остаются в замке, пока ломается сустав', `зазор до ${(worstGap * 10).toFixed(1)} см`);
const slip = solver.breakdown(shallow);
solver.opp.rig.update(slip.frames.at(-1).opp);
const out = solver.opp.rig.hand.localToWorld(shallow.at.opp.clone()).distanceTo(shallow.dock);
expect(slip.link.joint === 'grip' && slip.loser === 'me' && out > 0.5, 'Срыв хвата: кисть победителя выходит из захвата', `на ${(out * 10).toFixed(0)} см`);

// Where the grip holds (palm, each one's fingers, thumb lock), at the force the match breaks.
const zonesHook = match('hook', 'hook').zones;
const zonesTop = match('top', 'top').zones;
const zonesMixed = match('hook', 'top').zones;
const kgf = (n) => `${Math.round(n / 9.81)} кг`;
expect(
  zonesHook.palm > zonesHook.me && zonesHook.palm > zonesHook.opp,
  'Крюк против крюка: каждый тянет к себе, ладони прижаты — держит ладонь',
  `ладонь ${kgf(zonesHook.palm)}, пальцы по ${kgf(zonesHook.me)}`,
);
expect(
  zonesTop.palm < 1 && zonesTop.me > 0 && zonesTop.opp > 0,
  'Верх против верха: ладони растаскивает — держат пальцы и большие пальцы',
  `ладонь ${kgf(zonesTop.palm)}, пальцы по ${kgf(zonesTop.me)}, большие ${kgf(zonesTop.thumbs)}`,
);
expect(
  zonesMixed.me > zonesMixed.opp,
  'Крюк против верха: верх раскрывает кисть крюку — его пальцы нагружены сильнее',
  `пальцы крюка ${kgf(zonesMixed.me)}, верха ${kgf(zonesMixed.opp)}`,
);


// ── shoulder and trunk: each elbow on its pad (armwrestling/src/data/mechanics.js, padLinks) ──
const { PADDED, PAD_FRICTION } = await import('../armwrestling/src/data/mechanics.js');
const { bodyOffset } = await import('../armwrestling/src/render/rig.js');
console.log('\nПлечо, корпус и подушка');
const versus = (me, opp, extra = {}) =>
  solver.solve({ me, opp, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(me, opp) }, capsMe: TYPICAL, capsOpp: TYPICAL, ...extra });
const trunkPerN = (r) => Math.max(...r.me.filter((d) => PADDED.includes(d.joint)).map((d) => d.share)) / r.newtons;
let padOk = true;
let worstRatio = 0;
let sumRatio = 0;
let pairs = 0;
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    const r = versus(a.id, b.id);
    for (const R of [r.pads.me, r.pads.opp]) {
      if (R.y < -1e-6 || Math.hypot(R.x, R.z) > PAD_FRICTION * R.y * 1.001 + 1e-6) padOk = false;
    }
    const ratio = trunkPerN(r) / trunkPerN(versus(a.id, b.id, { pad: false }));
    worstRatio = Math.max(worstRatio, ratio);
    sumRatio += ratio;
    pairs++;
  }
}
expect(padOk, 'Подушка только толкает локоть вверх и держит его трением, не больше чем позволяет трение', `μ = ${PAD_FRICTION}`);
expect(
  worstRatio < 1 && sumRatio / pairs < 0.7,
  'Подушка разгружает плечо и корпус: опираясь на локоть, борец снимает с них часть нагрузки',
  `самое нагруженное звено плеча и корпуса легче в ${(pairs / sumRatio).toFixed(1)} раза в среднем, хуже всего — в ${(1 / worstRatio).toFixed(2)} раза`,
);
const hh = versus('hook', 'hook');
const forward = hh.wrench.F.z * hh.newtons; // the pull dragging my hand towards him, N
const back = hh.me.find((d) => d.joint === 'bz');
expect(
  back.action.id === 'bodyBack' && hh.pads.me.z < 0 && back.torque < forward,
  'Крюк против крюка: тягу к сопернику держат корпус (назад) и трение локтя о подушку',
  `тянут вперёд с ${kgf(forward)}, корпус держит ${kgf(back.torque)}, подушка ${kgf(-hh.pads.me.z)}`,
);
// Strong arms on an ordinary trunk: the trunk becomes the limit.
const ARMS3 = Object.fromEntries(Object.entries(TYPICAL).map(([k, v]) => [k, /^body/.test(k) ? v : v * 3]));
const trunkShare = (r) => Math.max(...r.me.filter((d) => /^body/.test(d.action.id)).map((d) => d.share));
const strongHH = solver.solve({ me: 'hook', opp: 'hook', grip: { ...DEFAULT_GRIP, rotation: naturalRotation('hook', 'hook') }, capsMe: ARMS3, capsOpp: ARMS3 });
expect(
  trunkShare(hh) < 0.5 && trunkShare(strongHH) > 0.85,
  'Чем сильнее руки, тем больше решает корпус: с руками втрое сильнее при обычном корпусе он у предела',
  `корпус ${pct(trunkShare(hh))} при обычных руках → ${pct(trunkShare(strongHH))}`,
);
// The press: shoulder up over the hand and behind it, the triceps pushes.
const pressSide = versus('press', 'side');
const ext = pressSide.me.find((d) => d.joint === 'elbow');
const lift = solver.me.rig.bodyOffset(pressSide.poses.meRad).by * 100;
expect(
  ext.action.id === 'elbowExt' && ext.share > 0.2 && lift > 3,
  'Пресс: плечо поднято над кистью, работает трицепс',
  `плечо выше на ${lift.toFixed(0)} см, разгибание локтя ${pct(ext.share)}`,
);
const pressMargins = ['hook', 'top', 'side'].map((t) => versus('press', t).margin);
expect(
  pressMargins.every((m) => m < 0),
  'Пресс из нейтрального замка проигрывает: сначала нужно забрать кисть',
  `против крюка ${pct(pressMargins[0])}, верха ${pct(pressMargins[1])}, бокового ${pct(pressMargins[2])}`,
);
// The trunk gives way: the loser's shoulder is dragged, the elbows stay on their pads, the hands stay locked.
const WEAK_TRUNK = Object.fromEntries(Object.entries(ARMS3).map(([k, v]) => [k, /^body/.test(k) ? v * 0.7 : v]));
const trunkLoss = solver.solve({ me: 'hook', opp: 'hook', grip: { ...DEFAULT_GRIP, rotation: naturalRotation('hook', 'hook') }, capsMe: ARMS3, capsOpp: WEAK_TRUNK });
const fall = solver.breakdown(trunkLoss);
const whereAt = (side, pose) => {
  side.rig.update(pose);
  return [side.rig.body.getWorldPosition(new THREE.Vector3()), side.rig.forearm.getWorldPosition(new THREE.Vector3())];
};
const [shoulder0, elbow0] = whereAt(solver.opp, trunkLoss.poses.oppRad);
const [shoulder1, elbow1] = whereAt(solver.opp, fall.frames.at(-1).opp);
const towardMe = shoulder0.z - shoulder1.z; // the opponent faces −z: dragged forward is towards me
solver.me.rig.update(fall.frames.at(-1).me);
const lockGap = solver.me.rig.hand.localToWorld(trunkLoss.at.me.clone()).distanceTo(solver.opp.rig.hand.localToWorld(trunkLoss.at.opp.clone()));
expect(
  fall.loser === 'opp' && /^body/.test(fall.link.action.id) && towardMe > 0.4 && elbow1.distanceTo(elbow0) < 0.01 && lockGap < 0.1,
  'Срыв корпуса: плечо проигравшего утаскивает вперёд, локти на подушках, руки в замке',
  `«${fall.link.action.name.toLowerCase()}», плечо уехало на ${(towardMe * 10).toFixed(0)} см`,
);



// ── equilibrium checked a second way: Newton–Euler on each arm against virtual work ──
// Virtual work gives each coordinate's load from finite differences of the hand's motion.
// Here the same loads come from moments about each joint's centre, with the joint's rotation
// read off the hand's world rotation matrix: τ_q = ω_q · (M + r × F), plus the pad's force for the
// coordinates that move the elbow, and the trunk's from F + R along the body's axes.
console.log('\nРавновесие (Ньютон–Эйлер)');
const { RADIAL_HEAD } = await import('../armwrestling/src/render/rig.js');
const omegaOf = (rig, pose, q, eps = 1e-4) => {
  const rot = (p) => {
    rig.update(p);
    return new THREE.Matrix3().setFromMatrix4(rig.hand.matrixWorld);
  };
  const C = rot({ ...pose, [q]: pose[q] + eps }).multiply(rot({ ...pose, [q]: pose[q] - eps }).transpose());
  const e = C.elements; // column-major
  const at = (row, col) => e[col * 3 + row];
  rig.update(pose);
  return new THREE.Vector3(at(2, 1) - at(1, 2), at(0, 2) - at(2, 0), at(1, 0) - at(0, 1)).divideScalar(4 * eps);
};
const CENTRE = { pron: 'radial', flex: 'wrist', dev: 'wrist', elbow: 'elbow', ir: 'shoulder', sflex: 'shoulder', hadd: 'shoulder' };
let worstNE = 0;
let worstTrunk = 0;
let checked = 0;
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    for (const grip of [{}, { depth: 0.1, height: 2 }, { depth: 0.9, height: -2, straps: true }]) {
      const res = match(a.id, b.id, grip);
      for (const [side, sign] of [['me', 1], ['opp', -1]]) {
        const rig = solver[side].rig;
        solver.opp.outer.position.copy(res.offset);
        solver.opp.outer.updateMatrixWorld(true);
        const pose = rig.withBody(res.poses[`${side}Rad`]);
        rig.update(pose);
        const F = res.wrench.F.clone().multiplyScalar(sign * res.newtons);
        const Mo = res.wrench.M.clone().multiplyScalar(sign * res.newtons);
        const R = res.pads[side];
        const points = {
          radial: rig.forearm.localToWorld(RADIAL_HEAD.clone()),
          wrist: rig.hand.getWorldPosition(new THREE.Vector3()),
          elbow: rig.forearm.getWorldPosition(new THREE.Vector3()),
          shoulder: rig.upper.getWorldPosition(new THREE.Vector3()),
        };
        const elbowAt = points.elbow.clone();
        const pull = (q) => {
          const d = res[side].find((x) => x.joint === q);
          return d ? -d.action.sign * d.torque : 0;
        };
        const scale = Math.max(1, ...res[side].map((d) => (d.joint === 'grip' ? 0 : d.torque)));
        for (const [q, c] of Object.entries(CENTRE)) {
          const C = points[c];
          const moment = Mo.clone().add(res.contact.clone().sub(C).multiplyScalar(0.1).cross(F));
          if (q === 'ir' || q === 'sflex' || q === 'hadd') moment.add(elbowAt.clone().sub(C).multiplyScalar(0.1).cross(R));
          const tau = omegaOf(rig, pose, q).dot(moment);
          worstNE = Math.max(worstNE, Math.abs(tau - pull(q)) / scale);
        }
        // The trunk holds the shoulder against everything on the arm: hand and pad together.
        for (const [k, axis] of [['bx', [1, 0, 0]], ['by', [0, 1, 0]], ['bz', [0, 0, 1]]]) {
          const e = new THREE.Vector3(...axis).transformDirection(rig.root.matrixWorld);
          worstTrunk = Math.max(worstTrunk, Math.abs(F.clone().add(R).dot(e) - pull(k)) / scale);
        }
        checked++;
      }
    }
  }
}
expect(
  worstNE < 1e-3 && worstTrunk < 1e-3,
  'Моменты в суставах по виртуальной работе совпадают с моментами сил относительно центров суставов, а корпус держит сумму сил кисти и подушки',
  `${checked} рук, расхождение до ${(Math.max(worstNE, worstTrunk) * 100).toExponential(1)}% от самого нагруженного звена`,
);
// The contested direction: swapping sides and the split together gives the inverse outcome.
let worstSplit = 0;
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    for (const split of [0.4, 0.6]) {
      const ab = solver.solve({ me: a.id, opp: b.id, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(a.id, b.id) }, capsMe: TYPICAL, capsOpp: TYPICAL, split });
      const ba = solver.solve({ me: b.id, opp: a.id, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(a.id, b.id) }, capsMe: TYPICAL, capsOpp: TYPICAL, split: 1 - split });
      worstSplit = Math.max(worstSplit, Math.abs((1 + ab.margin) * (1 + ba.margin) - 1));
    }
  }
}
expect(worstSplit < 0.02, 'Доля намерений в направлении (40/60): при обмене сторонами исход обратный', `до ${(worstSplit * 100).toFixed(1)}%`);



// ── the trunk turns about the hips (render/rig.js, trunk(): turn, bend, lean) ──
// Absent, the rig is exactly what it was. Each one turns the shoulder, the arm and the chest as
// one piece about the hips, in the athlete's own terms for either athlete, and with the elbow
// pinned it leaves the elbow on the pad.
console.log('\nКорпус: повороты вокруг таза');
const { HIP, SHOULDER: SHOULDER_REST, CHEST_CENTRE } = await import('../armwrestling/src/render/rig.js');
const TRUNK_TURNS = ['turn', 'bend', 'lean'];
const turnLock = versus('hook', 'top');
let zeroSame = true;
let worstRigid = 0;
let worstUnit = 0;
let worstPin = 0;
const sense = {};
for (const side of ['me', 'opp']) {
  const rig = solver[side].rig;
  const pose = rig.withBody(turnLock.poses[`${side}Rad`]);
  const pts = () => [rig.body, rig.forearm, rig.hand].map((o) => o.getWorldPosition(new THREE.Vector3())).concat(rig.torso.localToWorld(CHEST_CENTRE.clone()));
  rig.update(pose);
  const at = pts();
  const hip = rig.root.localToWorld(SHOULDER_REST.clone().add(HIP));
  rig.update({ ...pose, turn: 0, bend: 0, lean: 0 });
  if (!pts().every((p, i) => p.equals(at[i]))) zeroSame = false;
  // The athlete's forward and left in the world: I face +z with my left at +x, he faces −z.
  const fwd = new THREE.Vector3(0, 0, side === 'me' ? 1 : -1);
  const left = new THREE.Vector3(side === 'me' ? 1 : -1, 0, 0);
  const eps = 1e-4;
  const still = { ...pose, turn: 0, bend: 0, lean: 0 };
  for (const q of TRUNK_TURNS) {
    // A rigid turn about the hips: every point moves as ω × (P − hip), ω read off the hand's rotation.
    const w = omegaOf(rig, still, q, eps);
    rig.update({ ...still, [q]: eps });
    const plus = pts();
    rig.update({ ...still, [q]: -eps });
    const v = pts().map((p, i) => plus[i].clone().sub(p).divideScalar(2 * eps));
    at.forEach((p, i) => (worstRigid = Math.max(worstRigid, v[i].clone().sub(w.clone().cross(p.clone().sub(hip))).length())));
    worstUnit = Math.max(worstUnit, Math.abs(w.length() - 1));
    sense[`${side}.${q}`] = { fwd: v[0].dot(fwd), left: v[0].dot(left), up: v[0].y };
  }
  // The elbow pinned: a turn of the trunk keeps it on the pad, and spelling the body out changes nothing.
  const pin = { ...turnLock.poses[`${side}Rad`], turn: 0.2, bend: -0.1, lean: 0.15 };
  rig.update(pin);
  const pinned = pts();
  rig.update(rig.withBody(pin));
  pts().forEach((p, i) => (worstPin = Math.max(worstPin, p.distanceTo(pinned[i]))));
  worstPin = Math.max(worstPin, pinned[1].distanceTo(at[1]));
}
expect(zeroSame, 'Повороты корпуса по умолчанию нулевые: без них риг прежний до последнего знака');
expect(
  worstRigid < 1e-6 && worstUnit < 1e-6,
  'Повороты корпуса поворачивают плечо, руку и грудь как одно целое вокруг таза',
  `отклонение ${worstRigid.toExponential(1)} дм на радиан`,
);
const senseOk = ['me', 'opp'].every((s) => {
  const t = sense[`${s}.turn`];
  const b = sense[`${s}.bend`];
  const l = sense[`${s}.lean`];
  return t.fwd > 0.5 && t.left > 0.5 && b.left > 3 && l.fwd > 3 && l.up < -0.5;
});
expect(
  senseOk,
  'Каждому своё «влево» и «вперёд»: скрутка влево ведёт правое плечо вперёд и влево, наклон влево — влево, наклон вперёд — вперёд и вниз',
  ['turn', 'bend', 'lean'].map((q) => `${q}: вперёд ${sense[`me.${q}`].fwd.toFixed(1)}, влево ${sense[`me.${q}`].left.toFixed(1)}, вверх ${sense[`me.${q}`].up.toFixed(1)} дм/рад`).join('; '),
);
expect(worstPin < 1e-9, 'Локоть на подушке: поворот корпуса его не сдвигает, а явный корпус (withBody) ставит руку туда же', `до ${worstPin.toExponential(1)} дм`);
// What the trunk holds about the hips (mechanics.js, trunkLoads), checked against moments about
// the hips: the hand's force at the contact, its moment, the pad's push at the elbow, and the
// upper body's weight at its centre of mass, each along the turn's own axis.
const { TRUNK_COM } = await import('../armwrestling/src/render/rig.js');
const { UPPER_BODY } = await import('../armwrestling/src/data/mechanics.js');
const upperWeight = UPPER_BODY.share * UPPER_BODY.mass * 9.81;
let worstHip = 0;
let hipArms = 0;
const hipRange = { turn: [0, 0], bend: [0, 0], lean: [0, 0] };
let leanWeight = [Infinity, -Infinity];
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    for (const grip of [{}, { depth: 0.1, height: 2 }, { depth: 0.9, height: -2, straps: true }]) {
      const res = match(a.id, b.id, grip);
      for (const [side, sign] of [['me', 1], ['opp', -1]]) {
        const rig = solver[side].rig;
        const still = { ...rig.withBody(res.poses[`${side}Rad`]), turn: 0, bend: 0, lean: 0 };
        rig.update(still);
        const hip = rig.root.localToWorld(SHOULDER_REST.clone().add(HIP));
        const elbowAt = rig.forearm.getWorldPosition(new THREE.Vector3());
        const com = rig.torso.localToWorld(TRUNK_COM.clone());
        const F = res.wrench.F.clone().multiplyScalar(sign * res.newtons);
        const Mo = res.wrench.M.clone().multiplyScalar(sign * res.newtons);
        const R = res.pads[side];
        const arm = Mo.clone()
          .add(res.contact.clone().sub(hip).multiplyScalar(0.1).cross(F))
          .add(elbowAt.clone().sub(hip).multiplyScalar(0.1).cross(R));
        const own = com.clone().sub(hip).multiplyScalar(0.1).cross(new THREE.Vector3(0, -upperWeight, 0));
        const t = res.trunk[side];
        const scale = Math.max(1, ...TRUNK_TURNS.map((q) => Math.abs(t.total[q])));
        for (const q of TRUNK_TURNS) {
          const w = omegaOf(rig, still, q);
          worstHip = Math.max(worstHip, Math.abs(w.dot(arm) - t.arm[q]) / scale, Math.abs(w.dot(own) - t.weight[q]) / scale);
          hipRange[q] = [Math.min(hipRange[q][0], t.total[q]), Math.max(hipRange[q][1], t.total[q])];
        }
        leanWeight = [Math.min(leanWeight[0], t.weight.lean), Math.max(leanWeight[1], t.weight.lean)];
        hipArms++;
      }
    }
  }
}
const span = (q) => `${hipRange[q][0].toFixed(0)}…${hipRange[q][1].toFixed(0)}`;
const sideLean = versus('side', 'side').trunk.me;
const topLean = versus('top', 'top').trunk.me;
expect(
  leanWeight[0] > 0 && sideLean.arm.lean < 0 && sideLean.total.lean < 0 && topLean.total.lean > 0,
  'Вес верха тела тянет корпус вперёд; в боковом рука (подушка под локтем перед тазом) запрокидывает его назад сильнее веса, в верхе наклоняет вперёд вместе с ним',
  `вес вперёд ${leanWeight[0].toFixed(0)}…${leanWeight[1].toFixed(0)} Н·м; боковое: рука ${sideLean.arm.lean.toFixed(0)}, всего ${sideLean.total.lean.toFixed(0)}; верх: рука ${topLean.arm.lean.toFixed(0)}, всего ${topLean.total.lean.toFixed(0)}`,
);
// The trunk alone at the literature's maxima (TRUNK_ALONE: seated, pelvis and shoulders held, no
// legs, no peg hand): where it would give out, against where the arm does.
const { TRUNK_ALONE } = await import('../armwrestling/src/data/mechanics.js');
const aloneOf = (r) => {
  const t = r.trunk.me;
  const k = t.aloneLimit.newtons;
  // At its own limit the first turn is exactly at its maximum (the arm's part grows with the load, the weight does not).
  const at = TRUNK_TURNS.map((q) => {
    const load = t.weight[q] + (t.arm[q] / r.newtons) * k;
    return Math.abs(load) / TRUNK_ALONE[q][load > 0 ? '-' : '+'];
  });
  return { ratio: k / r.sMe, link: t.aloneLimit.link, top: Math.max(...at) };
};
const aloneSide = aloneOf(versus('side', 'side'));
const alonePress = aloneOf(versus('press', 'press'));
const aloneHook = aloneOf(versus('hook', 'hook'));
const aloneTop = aloneOf(versus('top', 'top'));
expect(
  Math.abs(aloneSide.ratio - 1) < 0.1 && alonePress.ratio < 0.95 && aloneSide.link === 'turn' && alonePress.link === 'turn' && aloneHook.ratio > 1.5 && aloneTop.ratio > 1.5 &&
    [aloneSide, alonePress, aloneHook, aloneTop].every((x) => Math.abs(x.top - 1) < 1e-9),
  'Один корпус (силы из литературы, без ног и рукояти) сдался бы скруткой: в прессе раньше руки, в боковом вровень с ней, в крюке и верхе много позже',
  `предел корпуса к пределу руки: боковое ${aloneSide.ratio.toFixed(2)}, пресс ${alonePress.ratio.toFixed(2)}, крюк ${aloneHook.ratio.toFixed(2)}, верх ${aloneTop.ratio.toFixed(2)}`,
);
expect(
  worstHip < 1e-3,
  'Корпус на таз: моменты по виртуальной работе совпадают с моментами силы кисти, подушки и веса верха тела относительно таза',
  `${hipArms} рук, расхождение до ${(worstHip * 100).toExponential(1)}%; скрутка ${span('turn')}, вбок ${span('bend')}, вперёд ${span('lean')} Н·м`,
);

// ── the free hand on its peg (armwrestling/src/data/peg.js): a second support for the trunk ──
// The other arm is the rig unmirrored, hung from the other shoulder with its fist on the drawn
// peg. The peg's push P on the hand is chosen like the pad's (min–max over the trunk's turns and
// the free arm's joints); it reaches the hips through the chest.
console.log('\nРукоятка: свободная рука как вторая опора корпуса');
const { FREE_JOINTS, FREE_LIMITS, pegLimit, pegLinks, pegSites } = await import('../armwrestling/src/data/peg.js');
const { PEG_HOLD, TABLE, tableLayout } = await import('../armwrestling/src/render/stage.js');
const { PAD_DISTANCE: PEG_PD, PAD_LATERAL: PEG_PL } = await import('../armwrestling/src/data/match.js');
const { ACTIONS: ACTION_LIST } = await import('../armwrestling/src/data/strength.js');
const DEGREE = Math.PI / 180;
let worstReach = 0;
let worstTilt = 0;
let worstSink = 0;
let inRange = true;
let worstPegNE = 0;
let pegArms = 0;
let pegNoWorse = true;
const pegRatio = { typical: Infinity, trained: Infinity };
const aloneRatio = { typical: Infinity, trained: Infinity };
const hands = {};
for (const [capsName, caps] of [['typical', TYPICAL], ['trained', STRONG]]) {
  for (const a of TECHNIQUES) {
    for (const b of TECHNIQUES) {
      const res = match(a.id, b.id, {}, caps);
      for (const [side, sign] of [['me', 1], ['opp', -1]]) {
        const p = res.trunk[side].peg;
        const t = res.trunk[side];
        const s = side === 'me' ? res.sMe : res.sOpp;
        pegRatio[capsName] = Math.min(pegRatio[capsName], p.limit.newtons / s);
        aloneRatio[capsName] = Math.min(aloneRatio[capsName], t.aloneLimit.newtons / s);
        // With the peg, the most loaded link is never above the trunk alone's (P = 0 is a choice).
        if (p.share > Math.max(...TRUNK_TURNS.map((q) => t.alone[q])) + 1e-9 || p.limit.newtons < t.aloneLimit.newtons * (1 - 1e-9)) pegNoWorse = false;
        if (capsName !== 'typical') continue;
        if (side === 'me') hands[`${a.id}.${b.id}`] = p.hand;
        worstReach = Math.max(worstReach, p.gap);
        worstTilt = Math.max(worstTilt, p.tilt);
        worstSink = Math.max(worstSink, p.sink);
        for (const k of FREE_JOINTS) if (p.pose[k] < FREE_LIMITS[k][0] - 1e-6 || p.pose[k] > FREE_LIMITS[k][1] + 1e-6) inRange = false;
        // Newton–Euler: the peg's part of each trunk turn is ω·((fist − hips) × P), and each free
        // joint's load is ω·((fist − joint centre) × P), ω read off the hand's rotation.
        const rig = solver[side].rig;
        const still = { ...rig.withBody(res.poses[`${side}Rad`]), turn: 0, bend: 0, lean: 0 };
        rig.update(still);
        const hip = rig.root.localToWorld(SHOULDER_REST.clone().add(HIP));
        const scale = Math.max(1, ...Object.values(p.loads).map(Math.abs));
        for (const q of TRUNK_TURNS) {
          const w = omegaOf(rig, still, q);
          const viaHips = w.dot(p.at.clone().sub(hip).multiplyScalar(0.1).cross(p.force));
          worstPegNE = Math.max(worstPegNE, Math.abs(p.loads[q] - t.total[q] - viaHips) / scale);
        }
        const arm = solver[side].free.rig;
        arm.update(p.pose);
        const centres = {
          radial: arm.forearm.localToWorld(RADIAL_HEAD.clone()),
          wrist: arm.hand.getWorldPosition(new THREE.Vector3()),
          elbow: arm.forearm.getWorldPosition(new THREE.Vector3()),
          shoulder: arm.upper.getWorldPosition(new THREE.Vector3()),
        };
        for (const k of FREE_JOINTS) {
          const w = omegaOf(arm, p.pose, k);
          const tau = w.dot(p.at.clone().sub(centres[CENTRE[k]]).multiplyScalar(0.1).cross(p.force));
          worstPegNE = Math.max(worstPegNE, Math.abs(p.loads[k] - tau) / scale);
        }
        pegArms++;
      }
    }
  }
}
// The fist is on the peg the table draws: midway along its short edge, under its top.
const drawn = tableLayout(PEG_PD, PEG_PL);
const plain = versus('hook', 'hook').trunk.me.peg;
const drawnPeg = new THREE.Vector3(drawn.cx + (TABLE.top.width / 2 - TABLE.peg.inset), PEG_HOLD.y, drawn.centre);
const onPeg = plain.at.distanceTo(drawnPeg) < 0.01 && PEG_HOLD.y > drawn.top + 0.3 && PEG_HOLD.y < drawn.top + TABLE.peg.height - 0.3;
expect(
  onPeg && worstReach < 0.01 && worstTilt < 10 * DEGREE && worstSink < 0.01 && inRange,
  'Свободная рука висит с другого плеча и держит нарисованный штырь: кулак на нём, ось кулака вдоль штыря, суставы в своих пределах; рука не проходит сквозь столешницу и валики',
  `кулак не дотянулся до ${(worstReach * 100).toFixed(2)} мм, ось наклонена до ${(worstTilt / DEGREE).toFixed(1)}°, рука в столе или валике до ${(worstSink * 100).toFixed(2)} мм`,
);
// The hold is the pose the solve is after, not where it stalled: no start within the ranges finds a better one.
{
  const { FreeArm } = await import('../armwrestling/src/data/peg.js');
  const { OTHER_SHOULDER } = await import('../armwrestling/src/render/rig.js');
  let s2 = 5;
  const r2 = () => (s2 = (s2 * 1103515245 + 12345) % 2147483648) / 2147483648;
  let better = 0;
  let starts = 0;
  for (const [x, y] of [['hook', 'top'], ['press', 'side'], ['side', 'press']]) {
    const res = versus(x, y);
    for (const side of ['me', 'opp']) {
      const rig = solver[side].rig;
      rig.update(rig.withBody(res.poses[`${side}Rad`]));
      const shoulder = rig.torso.localToWorld(OTHER_SHOULDER.clone());
      const site = pegSites(solver.opp.outer.position)[side];
      const probeArm = new FreeArm(solver[side].outer);
      const held = probeArm.hold(shoulder, rig.size, site);
      for (let i = 0; i < 25; i++, starts++) {
        const from = Object.fromEntries(FREE_JOINTS.map((k) => [k, FREE_LIMITS[k][0] + r2() * (FREE_LIMITS[k][1] - FREE_LIMITS[k][0])]));
        better = Math.max(better, held.cost - probeArm.hold(shoulder, rig.size, site, from).cost);
      }
      solver[side].outer.remove(probeArm.rig.root);
    }
  }
  expect(
    better < 0.02,
    'Хватка свободной руки — лучшая для её цены, а не застрявшая: из случайных стартов в пределах суставов решатель не находит позы лучше',
    `${starts} стартов, выигрыш до ${better.toFixed(4)}`,
  );
}
expect(
  worstPegNE < 1e-3,
  'Рукоятка: её доля на тазу и моменты в суставах свободной руки совпадают с моментами силы рукоятки относительно таза и центров суставов',
  `${pegArms} рук, расхождение до ${(worstPegNE * 100).toExponential(1)}%`,
);
// The choice of P is a real optimum: no P found by a seeded search loads the worst link less.
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
let worstOpt = 0;
let limitAt = 0;
let deadArm = 0;
for (const [x, y] of [['top', 'side'], ['press', 'press'], ['hook', 'top']]) {
  const res = versus(x, y);
  const t = res.trunk.me;
  const reach = solver.me.free.reach(solver.me.rig, res.poses.meRad, pegSites(solver.opp.outer.position).me);
  const held = pegLinks(t, reach, TYPICAL);
  const worst = (P) => {
    let most = 0;
    for (const q of TRUNK_TURNS) {
      const load = t.total[q] + reach.chest[q].clone().multiplyScalar(0.1).dot(P);
      most = Math.max(most, Math.abs(load) / TRUNK_ALONE[q][load > 0 ? '-' : '+']);
    }
    for (const k of FREE_JOINTS) {
      const load = reach.motion[k].v.clone().multiplyScalar(0.1).dot(P);
      const action = (sign) => ACTION_LIST.find((d) => d.joint === k && d.sign === sign);
      most = Math.max(most, Math.abs(load) / TYPICAL[action(load > 0 ? -1 : 1).id]);
    }
    return most;
  };
  let best = held.P.clone();
  let bestValue = worst(best);
  for (let i = 0; i < 4000; i++) {
    const P = new THREE.Vector3(rand(), rand(), rand()).multiplyScalar(800);
    const v = worst(P);
    if (v < bestValue) [best, bestValue] = [P, v];
  }
  for (let step = 40; step > 0.01; step /= 2) {
    for (let i = 0; i < 60; i++) {
      const P = best.clone().add(new THREE.Vector3(rand(), rand(), rand()).multiplyScalar(step));
      const v = worst(P);
      if (v < bestValue) [best, bestValue] = [P, v];
    }
  }
  worstOpt = Math.max(worstOpt, held.share - bestValue);
  // At its limit the trunk with the peg is exactly at its first link's maximum…
  const limit = pegLimit(t, res.newtons, reach, TYPICAL);
  const k = limit.scale / res.newtons;
  const atLimit = pegLinks({ ...t, total: Object.fromEntries(TRUNK_TURNS.map((q) => [q, t.weight[q] + t.arm[q] * k])) }, reach, TYPICAL);
  limitAt = Math.max(limitAt, Math.abs(atLimit.share - 1));
  // …and a free arm with no strength leaves the trunk alone.
  const weak = Object.fromEntries(Object.keys(TYPICAL).map((id) => [id, 0]));
  deadArm = Math.max(deadArm, Math.abs(pegLimit(t, res.newtons, reach, weak).scale / t.aloneLimit.newtons - 1));
}
expect(
  worstOpt < 1e-6 && limitAt < 1e-6 && deadArm < 1e-6 && pegNoWorse,
  'Сила на рукоятке — настоящий оптимум: поиск не находит выбора легче; на своём пределе первое звено ровно на максимуме; рукоятка никогда не хуже одного корпуса, а без силы свободной руки даёт ровно его',
  `выигрыш поиска ${worstOpt.toExponential(1)}, у предела ${limitAt.toExponential(1)}, без силы руки ${deadArm.toExponential(1)}`,
);
expect(
  pegRatio.typical > 2 && pegRatio.trained > 1.2,
  'С рукояткой корпус держит больше руки во всех парах техник — и у типичной руки, и у тренированной',
  `предел корпуса с рукояткой к пределу руки не меньше ×${pegRatio.typical.toFixed(2)} (типичные), ×${pegRatio.trained.toFixed(2)} (тренированные); один корпус — ×${aloneRatio.typical.toFixed(2)} и ×${aloneRatio.trained.toFixed(2)}`,
);
// Only the signs that held when the arm's posture was corrected (it used to sink into the
// table): the press's pull towards himself or away and the side's right or left did not.
const pressRight = TECHNIQUES.every((b) => hands[`press.${b.id}`].left < 0);
const propped = ['hook', 'top', 'side'].every((a) => TECHNIQUES.every((b) => hands[`${a}.${b.id}`].back < 0));
expect(
  pressRight && propped,
  'При этой хватке рукоятки (оценка) свободная рука в крюке, верхе и боковом толкает её от себя — подпирает наклон корпуса вперёд, — а в прессе толкает вправо',
  `крюк/крюк: от себя ${(-hands['hook.hook'].back).toFixed(0)} Н; боковое/боковое: от себя ${(-hands['side.side'].back).toFixed(0)} Н; пресс/пресс: вправо ${(-hands['press.press'].left).toFixed(0)} Н, к себе ${hands['press.press'].back.toFixed(0)} Н (знак не устойчив)`,
);



// ── anthropometry: each athlete's lengths set the levers (render/rig.js, setSize) ──
console.log('\nРазмеры руки');
const { BASE_SIZE } = await import('../armwrestling/src/render/rig.js');
const sized = (a, b, sizeMe, sizeOpp) =>
  solver.solve({ me: a, opp: b, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(a, b) }, capsMe: TYPICAL, capsOpp: TYPICAL, sizeMe, sizeOpp });
const times = (k) => Object.fromEntries(Object.entries(BASE_SIZE).map(([key, v]) => [key, v * k]));
let worstTwin = 0;
for (const k of [0.9, 1.15]) for (const t of TECHNIQUES) worstTwin = Math.max(worstTwin, Math.abs(sized(t.id, t.id, times(k), times(k)).margin));
expect(worstTwin < 0.005, 'Два одинаковых спортсмена любого роста — ничья', `перевес до ${(worstTwin * 100).toFixed(2)}% при ×0,9 и ×1,15`);
const forceRatio = ['hook', 'side'].map((t) => sized(t, t, times(1.2), times(1.2)).kg / sized(t, t).kg);
expect(
  forceRatio.every((x) => Math.abs(x * 1.2 - 1) < 0.02),
  'Пара в 1,2 раза крупнее при тех же максимумах держит в 1,2 раза меньшую силу: рычаги длиннее',
  `крюк/крюк ×${forceRatio[0].toFixed(3)}, боковое/боковое ×${forceRatio[1].toFixed(3)} (1/1,2 = 0,833)`,
);
const longForearm = sized('side', 'side', { forearm: 29 }).margin;
const bigHand = sized('hook', 'hook', { hand: 21.5 }).margin;
expect(
  longForearm < -0.03 && bigHand < -0.05,
  'При той же силе длинное предплечье проигрывает в боковом, а крупная кисть — когда решает кисть',
  `предплечье 29 см вместо 26,2: ${pct(longForearm)}; кисть 21,5 вместо 19,9 в крюке: ${pct(bigHand)}`,
);
const longUpper = Math.max(...TECHNIQUES.map((t) => Math.abs(sized(t.id, t.id, { upper: 33 }).margin)));
expect(longUpper < 0.01, 'Длина плеча на исход почти не влияет: локоть стоит на подушке', `плечо 33 см вместо 30: перевес до ${(longUpper * 100).toFixed(1)}%`);


// ── the muscle layer (armwrestling/src/data/muscleModel.js): a draft, not shown in the app ──
console.log('\nМышцы (черновик)');
const MM = await import('../armwrestling/src/data/muscleModel.js');
const { MODEL: MATCH_MODEL } = await import('../armwrestling/src/data/match.js');
const muscleRig = new Rig({ probe: true });
const DEG = Math.PI / 180;
// Textbook actions of the forearm's and wrist's muscles: + drives the coordinate up.
const ANATOMY_SIGNS = {
  biceps: { elbow: 1, pron: -1 },
  brachialis: { elbow: 1 },
  brachioradialis: { elbow: 1 },
  triceps: { elbow: -1 },
  pronatorTeres: { pron: 1 },
  pronatorQuadratus: { pron: 1 },
  supinator: { pron: -1 },
  fcr: { flex: 1, dev: 1 },
  fcu: { flex: 1, dev: -1 },
  fds: { flex: 1 },
  fdp: { flex: 1 },
  ecrl: { flex: -1, dev: 1 },
  ecrb: { flex: -1 },
  ecu: { flex: -1, dev: -1 },
  ed: { flex: -1 },
  apl: { dev: 1 },
};
const signsWrong = (pose, skip = () => false) => {
  const arms = MM.momentArms(muscleRig, pose);
  const wrong = [];
  for (const [m, qs] of Object.entries(ANATOMY_SIGNS)) for (const [q, sign] of Object.entries(qs)) if (!skip(m, q) && arms[m][q] * sign <= 0) wrong.push(`${m}.${q}`);
  return wrong;
};
const neutralWrong = signsWrong({});
expect(neutralWrong.length === 0, 'В нейтральной позе каждая мышца предплечья и кисти тянет туда, куда по анатомии', neutralWrong.join(', ') || `${Object.values(ANATOMY_SIGNS).reduce((n, qs) => n + Object.keys(qs).length, 0)} действие`);

// Lines of action wrap the joints, so no flexor turns extensor as the joint moves. The
// ranges: the elbow and forearm to their limits; the wrist to its limits along each axis
// and, combined, from ulnar deviation 15° to radial 20° (the lock stays within −7…+18°).
// Past that, in full flexion, the FCU line folds over the pisiform and the FCR loses its
// radial arm — corners beyond the wrist's own combined range.
// The biceps stops supinating at full supination (Weir, 2010), so there it is checked apart.
const L = MATCH_MODEL.lock.LIMITS;
const elbowGrid = [L.elbow[0], -30 * DEG, 0, 25 * DEG, L.elbow[1]];
const pronGrid = [-80, -40, 0, 40, 80].map((d) => d * DEG);
const signPoses = [];
for (const elbow of elbowGrid) for (const pron of pronGrid) signPoses.push({ elbow, pron });
for (const flex of [-60, -30, 0, 30, 60]) for (const dev of [-15, 0, 20]) for (const pron of [-40, 0, 40]) signPoses.push({ flex: flex * DEG, dev: dev * DEG, pron: pron * DEG });
for (const dev of [L.dev[0], -20 * DEG, 20 * DEG, L.dev[1]]) signPoses.push({ dev });
const rangeWrong = new Set();
for (const pose of signPoses) {
  const fullSupination = pose.pron !== undefined && pose.pron < -70 * DEG;
  for (const w of signsWrong(pose, (m, q) => fullSupination && m === 'biceps' && q === 'pron')) rangeWrong.add(w);
}
expect(
  rangeWrong.size === 0,
  'Линии действия огибают суставы: знак каждого плеча рычага верен во всём диапазоне — локоть, предплечье, кисть',
  rangeWrong.size ? [...rangeWrong].join(', ') : `${signPoses.length} поз, локоть до ${Math.round(180 - 74 + L.elbow[1] / DEG)}° сгибания`,
);

// A path's length moves smoothly with every joint: a wrap that changed sides or let go
// would show as a jump. Steps of 2°, against the moment arm at the step's middle.
let worstJump = 0;
let jumpAt = '';
const lengths = (pose) => {
  muscleRig.update(muscleRig.withBody({ pron: 0, flex: 0, dev: 0, elbow: 0, ir: 0, sflex: 0, hadd: 0, grip: 0.95, ...pose }));
  return MM.MODEL_MUSCLES.map((m) => MM.pathLengthOf(muscleRig, m.id));
};
for (const q of MM.MUSCLE_COORDS) {
  const [lo, hi] = L[q];
  const step = 2 * DEG;
  let prev = lengths({ [q]: lo });
  for (let v = lo + step; v <= hi + 1e-9; v += step) {
    const next = lengths({ [q]: v });
    const arms = MM.momentArms(muscleRig, { [q]: v - step / 2 });
    MM.MODEL_MUSCLES.forEach((m, i) => {
      const jump = Math.abs(-(next[i] - prev[i]) * 0.1 / step - arms[m.id][q]);
      if (jump > worstJump) {
        worstJump = jump;
        jumpAt = `${m.id} по ${q} у ${Math.round(v / DEG)}°`;
      }
    });
    prev = next;
  }
}
expect(worstJump < 0.002, 'Длина каждой мышцы меняется плавно: обход не перескакивает на другую сторону и не срывается', `до ${(worstJump * 100).toFixed(2)} см плеча рычага (${jumpAt})`);

// While a path lies on its cylinder, its moment arm about that axis is the radius.
const tricepsArms = [0, 20, 45].map((e) => MM.momentArms(muscleRig, { elbow: e * DEG }).triceps.elbow * 100);
expect(
  tricepsArms.every((a) => Math.abs(a + 2.0) < 0.05),
  'Пока путь лежит на цилиндре обхода, плечо рычага — его радиус: трицепс на олекраноне держит 2,0 см',
  tricepsArms.map((a) => a.toFixed(2)).join(' / ') + ' см',
);

// Moment arms against specimens. Bands are broad: the figures in the papers were not
// re-read here, except Murray 2000 (brachioradialis, average peak 7.7 cm) and Weir 2010
// (biceps supination 0.57 ± 0.29 cm at 60° supination, 1.04 ± 0.15 cm in neutral).
const elbowSweep = [];
for (let e = L.elbow[0]; e <= L.elbow[1] + 1e-9; e += 5 * DEG) elbowSweep.push(MM.momentArms(muscleRig, { elbow: e }));
const peak = (id) => Math.max(...elbowSweep.map((a) => a[id].elbow)) * 100;
const sup = (pose) => -MM.momentArms(muscleRig, pose).biceps.pron * 100;
const bands = [
  ['бицепс, пик сгибания локтя', peak('biceps'), 3, 5],
  ['плечевая, пик', peak('brachialis'), 1.5, 3],
  ['плечелучевая, пик', peak('brachioradialis'), 5, 9],
  ['трицепс, наименьшее по модулю', -Math.max(...elbowSweep.map((a) => a.triceps.elbow)) * 100, 1.5, 3],
  ['бицепс-супинатор, нейтраль', sup({}), 0.7, 1.4],
  ['бицепс-супинатор, супинация 60°', sup({ pron: -60 * DEG }), 0.2, 0.9],
  ['бицепс-супинатор, полная супинация', Math.abs(sup({ pron: -85 * DEG })), 0, 0.25],
];
const outOfBand = bands.filter(([, v, lo, hi]) => v < lo || v > hi);
expect(
  outOfBand.length === 0 && sup({ pron: 60 * DEG }) > sup({ pron: -60 * DEG }) && sup({ elbow: -60 * DEG }) < sup({}),
  'Плечи рычага в пределах измеренных на препаратах; бицепс супинирует сильнее в пронации и при согнутом локте',
  (outOfBand.length ? 'вне: ' + outOfBand.map(([n, v]) => `${n} ${v.toFixed(1)}`).join(', ') + '; ' : '') + bands.map(([n, v]) => `${n} ${v.toFixed(2)}`).join(', ') + ' см',
);
const wristHeld = [
  ...['fcr', 'fcu', 'fds', 'fdp'].map((id) => [id, MM.momentArms(muscleRig, { flex: -60 * DEG })[id].flex * 100, 1.0]),
  ...['ecrl', 'ecrb', 'ecu', 'ed'].map((id) => [id, -MM.momentArms(muscleRig, { flex: 60 * DEG })[id].flex * 100, 0.5]),
];
expect(
  wristHeld.every(([, v, min]) => v >= min),
  'Удерживатели на запястье: сгибатели не теряют плечо при разгибании на 60°, разгибатели — при сгибании',
  wristHeld.map(([id, v]) => `${id} ${v.toFixed(1)}`).join(', ') + ' см',
);

const cal = MM.calibrate(muscleRig, TYPICAL);
const worstFit = Math.max(...Object.values(cal.fit).map((f) => Math.abs(f.got / f.want - 1)));
expect(
  worstFit < 1e-3,
  'Силы мышц подобраны под тесты: каждое движение — свой сустав на пределе, остальные удержаны — даёт свой максимум',
  `${Object.keys(cal.fit).length} движений, расхождение до ${(worstFit * 100).toFixed(3)}%`,
);

// Shared muscles: the wrist's strength in a combined direction is not the box of the
// separate maxima. Cupping and lifting both lean on the FCR, which also pronates. Which
// other diagonals fall short depends on how the muscles are grouped (the priors); this
// one stays short whichever way (75–83% across the groupings tried).
const restArms = MM.momentArms(muscleRig, {});
const c45 = Math.SQRT1_2;
const cupLift = MM.combinedMax(restArms, cal.strengths, { flex: c45, dev: c45 }) / Math.min(TYPICAL.wristFlex / c45, TYPICAL.radialDev / c45);
expect(
  cupLift < 0.9,
  'Общие мышцы: «капинг + подъём на лучевую» вместе слабее суммы отдельных максимумов',
  `под 45° в нейтрали ${(cupLift * 100).toFixed(0)}% от «коробки» максимумов — модель движений их складывает`,
);

let worstBalance = 0;
let twinMargin = 0;
for (const t of TECHNIQUES) {
  const settings = { me: t.id, opp: t.id, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(t.id, t.id) }, capsMe: TYPICAL, capsOpp: TYPICAL };
  const res = solver.solve(settings);
  const mm = solver.muscles(res, settings);
  twinMargin = Math.max(twinMargin, Math.abs(mm.margin));
  // At its limit every muscle coordinate is in balance: muscles + load (+ pad) = 0.
  solver.me.rig.setSize(res.sizes.me);
  const arms = MM.momentArms(solver.me.rig, res.poses.meRad);
  for (const q of MM.MUSCLE_COORDS) {
    const muscles = Object.entries(mm.me.activations).reduce((sum, [id, a]) => sum + a * mm.me.strengths[id] * arms[id][q], 0);
    const load = res.unit.per.me[q] * mm.me.limit;
    worstBalance = Math.max(worstBalance, Math.abs(muscles + load) / Math.max(1, Math.abs(load)));
  }
}
expect(
  worstBalance < 1e-3 && twinMargin < 0.005,
  'Мышцы держат нагрузку в равновесии на каждом суставе, одинаковые спортсмены — ничья',
  `невязка до ${(worstBalance * 100).toExponential(1)}%`,
);
const hookVsTop = (() => {
  const settings = { me: 'hook', opp: 'top', grip: { ...DEFAULT_GRIP, rotation: naturalRotation('hook', 'top') }, capsMe: TYPICAL, capsOpp: TYPICAL };
  const res = solver.solve(settings);
  return { action: res.margin, muscles: solver.muscles(res, settings).margin };
})();
expect(
  hookVsTop.action > 0 && hookVsTop.muscles < 0,
  'Модели расходятся в крюке против верха: по движениям выигрывает крюк, по мышцам — верх (общие мышцы капинга и подъёма, плечи рычага по позе)',
  `по движениям ${(hookVsTop.action * 100).toFixed(0)}%, по мышцам ${(hookVsTop.muscles * 100).toFixed(0)}%`,
);

// ── a bout in time (armwrestling/src/data/bout.js) ──
console.log('\nСхватка во времени');
const BT = await import('../armwrestling/src/data/bout.js');
const boutOf = (me, opp, { capsMe = TYPICAL, capsOpp = TYPICAL, start = 'even' } = {}) => {
  const settings = { me, opp, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(me, opp) }, capsMe, capsOpp };
  const res = solver.solve(settings);
  const path = solver.boutPath(res);
  const bout = BT.simulateBout(path, { capsMe: { ...TYPICAL, ...capsMe }, capsOpp: { ...TYPICAL, ...capsOpp }, start: BT.STARTS[start] });
  return { res, path, bout, at: (t) => BT.traceAt(bout.trace, t).x };
};
const scaled = (k) => Object.fromEntries(Object.entries(TYPICAL).map(([a, v]) => [a, v * k]));

// The physiology it rests on.
const fv = [0, 0.1, 0.3, 0.6, 1].map(BT.forceVelocity);
const ecc = [0.01, 0.05, 0.2, 1, 3].map((u) => BT.forceVelocity(-u));
const fvOk =
  Math.abs(BT.forceVelocity(0) - 1) < 1e-12 &&
  Math.abs(BT.forceVelocity(1e-7) - 1) < 1e-5 &&
  Math.abs(BT.forceVelocity(-1e-7) - 1) < 1e-5 &&
  fv.every((v, i) => i === 0 || v < fv[i - 1]) &&
  fv[4] === 0 &&
  ecc.every((v, i) => v > 1 && (i === 0 || v > ecc[i - 1]) && v < BT.BOUT.eccentric);
expect(
  fvOk,
  'Сила–скорость по Хиллу: укорачиваясь, звено слабее, чем быстрее; уступая — сильнее, до плато; в покое — изометрический максимум',
  `при 10/30/60% скорости ${fv.slice(1, 4).map((v) => Math.round(v * 100)).join('/')}%, уступая — до ×${BT.BOUT.eccentric}`,
);
const act = [0, BT.BOUT.reaction - 0.01, BT.BOUT.reaction + 0.05, 0.5, 1, 3].map((t) => BT.activation(t));
expect(
  act[0] === BT.BOUT.tone && act[1] === BT.BOUT.tone && act.every((v, i) => i === 0 || v >= act[i - 1]) && act[5] > 0.999,
  'До реакции на «Марш!» — только тонус стойки, потом сила нарастает до полной',
  `через 0,5 с ${Math.round(act[3] * 100)}%, через 1 с ${Math.round(act[4] * 100)}%`,
);
const kFat = BT.BOUT.fatigue;
const endOk = [0.3, 0.5, 0.9].every((L) => Math.abs(Math.exp(-kFat * L * BT.endurance(L)) - L) < 1e-9);
expect(
  endOk,
  'Усталость по Ma и др. (2009): звено, держащее долю L своего максимума, выдыхается до L за −ln L / (kL)',
  `на 50% — ${Math.round(BT.endurance(0.5))} с, на 90% — ${BT.endurance(0.9).toFixed(1)} с`,
);

// Twins never move the lock; swapped sides boutMirror the bout.
let twinMove = 0;
for (const t of TECHNIQUES) {
  const { bout } = boutOf(t.id, t.id);
  twinMove = Math.max(twinMove, ...bout.trace.map((e) => Math.abs(e.x)));
}
let boutMirror = 0;
let keyMirror = 0;
let timeMirror = 0;
for (const [a, b] of [['hook', 'top'], ['side', 'press'], ['hook', 'side']]) {
  // The two breaks are solved apart (Levenberg–Marquardt per keyframe), so they
  // mirror each other only to the solver's tolerance: keyframes within ~0.1°.
  // Near a stall the lock creeps on what is left of the margin, and those
  // small differences change how fast it creeps: the traces and the break
  // times then agree to a few per cent. Compared on the break: the drawn pin
  // is fast, so one step's difference in when it starts is several per cent.
  const ab = boutOf(a, b);
  const ba = boutOf(b, a);
  const fw = ab.path.forward;
  const bw = ba.path.backward;
  for (let i = 0; i < Math.min(fw.breakFrames, bw.breakFrames); i++) {
    for (const k of Object.keys(fw.frames[i].me)) {
      keyMirror = Math.max(keyMirror, Math.abs(fw.frames[i].me[k] - bw.frames[i].opp[k]), Math.abs(fw.frames[i].opp[k] - bw.frames[i].me[k]));
    }
  }
  const n = Math.min(ab.bout.trace.length, ba.bout.trace.length);
  for (let i = 0; i < n; i++) if (!ab.bout.trace[i].pin && !ba.bout.trace[i].pin) boutMirror = Math.max(boutMirror, Math.abs(ab.bout.trace[i].x + ba.bout.trace[i].x));
  if ((ab.bout.winner ?? 'none') !== ({ me: 'opp', opp: 'me' }[ba.bout.winner] ?? 'none')) boutMirror = Infinity;
  if (ab.bout.breakTime !== null) timeMirror = Math.max(timeMirror, Math.abs(ab.bout.breakTime - ba.bout.breakTime) / Math.max(ab.bout.breakTime, 2.5 * BT.BOUT.dt / 0.03));
}
expect(
  twinMove < 1e-9 && keyMirror < 0.5 * DEG && boutMirror < 0.03 && timeMirror < 0.03,
  'Одинаковые спортсмены не сдвигают замок; обмен сторонами зеркалит схватку',
  `сдвиг близнецов ${twinMove.toExponential(1)}; ключевые кадры срыва до ${(keyMirror / DEG).toFixed(2)}°, путь замка до ${(boutMirror * 100).toFixed(1)}%, время срыва до ${(timeMirror * 100).toFixed(1)}% (точность решателя срыва; у стопа замок ползёт, и она сказывается сильнее)`,
);

// While the lock moves, both are at their limit: it moves at the speed where their limits meet.
let worstMeet = 0;
let headStart = true;
const boutPairs = [];
for (const a of TECHNIQUES) for (const b of TECHNIQUES) if (a.id !== b.id) boutPairs.push([a.id, b.id]);
for (const [a, b] of boutPairs) {
  const { res, bout, at } = boutOf(a, b);
  for (const e of bout.trace) {
    if (e.pin || e.rate === 0 || Math.abs(e.rate) >= BT.BOUT.maxRate) continue;
    for (const side of ['me', 'opp']) worstMeet = Math.max(worstMeet, Math.abs(Math.max(...e.links[side].map((k) => k.share)) - e.drive[side]));
  }
  if (Math.abs(res.margin) > 0.03 && Math.sign(at(0.6)) !== Math.sign(res.margin)) headStart = false;
}
expect(worstMeet < 1e-6, 'Пока замок движется, оба на пределе: он едет с той скоростью, при которой их пределы сходятся', `расхождение до ${worstMeet.toExponential(1)}, ${boutPairs.length} пар техник`);
expect(headStart, 'Кто сильнее в замке, тот и забирает его со старта', 'при равном старте, все пары с перевесом больше 3%');

// The start, the margin and fatigue.
const quick = boutOf('hook', 'hook', { start: 'me' });
const slow = boutOf('hook', 'hook', { start: 'opp' });
expect(
  quick.at(0.5) > 0.05 && Math.abs(quick.at(0.5) + slow.at(0.5)) < 0.01,
  'Кто быстрее со старта, тот забирает замок у равного',
  `крюк против крюка, на 30 мс раньше и круче набор: через 0,5 с у него −${BT.yieldAt(quick.path, quick.at(0.5)).amount.toFixed(0)}° кисти`,
);
const breakTimes = [1.6, 2, 3].map((k) => boutOf('hook', 'hook', { capsMe: scaled(k) }).bout);
expect(
  breakTimes.every((b) => b.winner === 'me') && breakTimes[0].breakTime > breakTimes[1].breakTime && breakTimes[1].breakTime > breakTimes[2].breakTime,
  'Чем больше перевес, тем быстрее ломает: уступающий держит больше, чем изометрически, и тормозит замок',
  `сильнее в 1,6 / 2 / 3 раза: слом на ${breakTimes.map((b) => b.breakTime.toFixed(2)).join(' / ')} с`,
);
let tiring = true;
for (const { bout } of [quick, boutOf('hook', 'top')]) {
  bout.trace.forEach((e, i) => {
    if (i && (e.fresh.me > bout.trace[i - 1].fresh.me + 1e-12 || e.fresh.opp > bout.trace[i - 1].fresh.opp + 1e-12)) tiring = false;
  });
}
const held = quick.bout.trace.filter((e) => e.t >= quick.bout.stall.since);
expect(
  tiring && held[held.length - 1].kg < held[0].kg,
  'Силы в схватке не восстанавливаются; в стопе сила в замке падает — оба устают',
  `стоп крюк/крюк: ${held[0].kg.toFixed(1)} → ${held[held.length - 1].kg.toFixed(1)} кг за ${(held[held.length - 1].t - held[0].t).toFixed(1)} с`,
);

// What the model says about where locks stand.
const quickStop = quick.bout.stall ? quick.bout.stall.x : null;
const sideQuick = boutOf('side', 'side', { start: 'me' }).bout;
const hookTopBout = boutOf('hook', 'top').bout;
expect(
  quickStop !== null && quickStop > 0.5 && quickStop < 0.99 && sideQuick.winner === 'me' && hookTopBout.stall && hookTopBout.stall.x > 0.1 && hookTopBout.stall.x < 0.6,
  'Кисть, отобранная наполовину, встаёт: уступающий выигрывает рычаг; боковое, начавшись, идёт до конца',
  `крюк/крюк с быстрым стартом — стоп на ${BT.yieldAt(quick.path, quickStop).amount.toFixed(0)}° его кисти; крюк/верх — стоп на ${BT.yieldAt(boutOf('hook', 'top').path, hookTopBout.stall.x).amount.toFixed(0)}° подъёма; боковое/боковое — слом за ${sideQuick.time.toFixed(2)} с`,
);

// ── the table and the pin by the WAF rules (render/stage.js, MatchSolver.boutPath) ──
console.log('\nСтол и пин по правилам WAF');
const ST = await import('../armwrestling/src/render/stage.js');
const { PAD_DISTANCE: PD, PAD_LATERAL: PL } = await import('../armwrestling/src/data/match.js');
const lay = ST.tableLayout(PD, PL);
const WAF = ST.TABLE;
const cmOf = (v) => v * 10;
// The drawing, in each athlete's frame (across from his left side edge, forward from his edge):
// elbow pads 18 cm square, 2.5 cm from the edge, from 40 to 58 cm across (centred 4 cm to his
// right of the centre line); each elbow sits on its pad's inner part, ELBOW_RIGHT of the centre line.
const padOff = [lay.pads[0][0] - lay.cx, lay.pads[1][0] - lay.cx].map(cmOf);
const backs = [cmOf(lay.pads[0][1] - WAF.pad.size / 2 - lay.near), cmOf(lay.far - lay.pads[1][1] - WAF.pad.size / 2)];
const over = match('hook', 'top');
// The lock closes its last rounding gap by moving the opponent a fraction of a millimetre.
const onPad = (x, pad) => Math.abs(x - pad[0]) < WAF.pad.size / 2;
const elbowsOn = onPad(0, lay.pads[0]) && onPad(over.offset.x, lay.pads[1]) && Math.abs(over.offset.x - PL) < 0.01;
// Across from my left side edge (world +x is my left): my pad's sides.
const fromMyLeft = (x) => cmOf(lay.cx + WAF.top.width / 2 - x);
const mySides = [fromMyLeft(lay.pads[0][0] + WAF.pad.size / 2), fromMyLeft(lay.pads[0][0] - WAF.pad.size / 2)];
expect(
  Math.abs(cmOf(WAF.top.width) - 90) < 0.01 && Math.abs(cmOf(WAF.top.depth) - 66) < 0.01 && Math.abs(cmOf(WAF.pad.size) - 18) < 0.01 &&
    Math.abs(padOff[0] + 4) < 0.01 && Math.abs(padOff[1] - 4) < 0.01 && Math.abs(mySides[0] - 40) < 0.01 && Math.abs(mySides[1] - 58) < 0.01 &&
    backs.every((b) => Math.abs(b - 2.5) < 0.01) && elbowsOn,
  'Стол 90 × 66 см; подушки под локоть 18 × 18 по диагонали: от 40 до 58 см от левой кромки своего спортсмена, в 2,5 см от его края; локти на их внутренней части',
  `центры подушек ${padOff.map((v) => v.toFixed(1)).join(' и ')} см от центральной линии; локти ${cmOf(PL / 2).toFixed(1)} см вправо от неё`,
);
// The touch pads: 30 × 5 × 10 cm, each on its athlete's left, slanted; the drawing's three distances.
let touchOk = true;
const touchNotes = [];
for (const side of ['me', 'opp']) {
  const [a, b, c, d] = lay.touch[side];
  const len = cmOf(Math.hypot(b[0] - a[0], b[1] - a[1]));
  const wid = cmOf(Math.hypot(d[0] - a[0], d[1] - a[1]));
  const leftSign = side === 'me' ? 1 : -1; // my left is +x
  const forwardSign = side === 'me' ? 1 : -1;
  const edgeX = lay.cx + (leftSign * WAF.top.width) / 2; // his left side edge
  const across = (p) => cmOf(leftSign * (edgeX - p[0])); // from his left side edge
  const fwd = (p) => cmOf(side === 'me' ? p[1] - lay.near : lay.far - p[1]); // from his edge
  const pad = lay.pads[side === 'me' ? 0 : 1];
  const padLeft = across([pad[0] + (leftSign * WAF.pad.size) / 2, 0]);
  const padFar = fwd([0, pad[1] + (forwardSign * WAF.pad.size) / 2]);
  // The inner side (a → b) where it is level with the elbow pad's far side.
  const t = (padFar - fwd(a)) / (fwd(b) - fwd(a));
  const gap = padLeft - (across(a) + t * (across(b) - across(a)));
  const slant = (Math.atan2(Math.abs(across(b) - across(a)), Math.abs(fwd(b) - fwd(a))) * 180) / Math.PI;
  const onLeft = [a, b, c, d].every((p) => leftSign * (p[0] - lay.cx) > 0);
  const square = Math.abs((b[0] - a[0]) * (d[0] - a[0]) + (b[1] - a[1]) * (d[1] - a[1])) < 1e-9;
  touchOk &&= Math.abs(len - 30) < 0.01 && Math.abs(wid - 5) < 0.01 && square && Math.abs(across(a) - 14) < 0.01 && Math.abs(across(c) - 24) < 0.01 && Math.abs(gap - 17) < 0.01 && onLeft && slant > 20 && slant < 40 && fwd(a) > fwd(b);
  touchNotes.push(`${len.toFixed(0)}×${wid.toFixed(0)} см под ${slant.toFixed(1)}°: углы в ${across(a).toFixed(1)} и ${across(c).toFixed(1)} см от кромки, ${gap.toFixed(1)} см от подушки`);
}
expect(
  touchOk && Math.abs(cmOf(lay.touchTop - lay.top) - 10) < 0.01,
  'Валики 30 × 5 × 10 см у каждого спортсмена слева, под углом — дальним концом к кромке и рукояти: по чертежу 14 и 24 см от боковой кромки, 17 см от подушки под локоть',
  touchNotes[0],
);
// A pin: the loser's hand, wrist line to fingertips, at or below the winner's pad's top.
let pinsOk = true;
let pinCount = 0;
const pinNotes = [];
// The trunk in the break and the pin: the winner's shoulder may not swing
// against his hand; in a side pressure it goes with it; his trunk's turns stay
// within their ranges.
let against = 0;
let againstAt = '';
let sideAlong = Infinity;
let sideTurn = Infinity;
let trunkOver = 0;
let trunkMost = { angle: 0, at: '' };
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    const r = match(a.id, b.id);
    const path = solver.boutPath(r);
    for (const key of ['forward', 'backward']) {
      const br = path[key];
      if (br.slip) continue;
      const winner = br.loser === 'me' ? 'opp' : 'me';
      const rig = solver[winner].rig;
      const posed = (f) => {
        solver.opp.outer.position.copy(r.offset);
        solver.opp.outer.updateMatrixWorld(true);
        rig.update(f[winner]);
        return [rig.body.getWorldPosition(new THREE.Vector3()).x, rig.hand.getWorldPosition(new THREE.Vector3()).x];
      };
      const [sh0, hand0] = posed(br.frames[0]);
      for (const f of br.frames) {
        const [sh, hand] = posed(f);
        if (Math.abs(hand - hand0) > 0.05 && Math.sign(sh - sh0) !== Math.sign(hand - hand0) && Math.abs(sh - sh0) > against) {
          against = Math.abs(sh - sh0);
          againstAt = `${a.id}/${b.id}`;
        }
        for (const q of ['turn', 'bend', 'lean']) {
          const v = f[winner][q] ?? 0;
          trunkOver = Math.max(trunkOver, v - L[q][1], L[q][0] - v);
          if (Math.abs(v) > trunkMost.angle) trunkMost = { angle: Math.abs(v), at: `${a.id}/${b.id} ${q}` };
        }
      }
      if (a.id === 'side' && b.id === 'side') {
        // Along the hand, at the end of the break: the side pressure is driven with the body.
        const fb = br.frames[br.breakFrames - 1];
        const [sh, hand] = posed(fb);
        sideAlong = Math.min(sideAlong, (sh - sh0) * Math.sign(hand - hand0));
        sideTurn = Math.min(sideTurn, Math.max(...['turn', 'bend', 'lean'].map((q) => Math.abs(fb[winner][q] ?? 0))));
      }
      pinCount++;
      const h = br.heights;
      const reached = br.pinned && h.at(-1) <= 0 && h.slice(0, -1).every((v) => v > 0);
      if (!reached) {
        pinsOk = false;
        pinNotes.push(`${a.id}/${b.id} ${key}: ${h.at(-1).toFixed(1)} см`);
      }
    }
  }
}
expect(
  pinsOk,
  'Пин по правилам 5.3.2 и 5.2.8: срыв доводится до валика победителя (у него слева), пока кисть проигравшего — от линии запястья до кончиков пальцев — не коснётся его верха или не уйдёт ниже',
  pinsOk ? `${pinCount} путей, во всех парах техник` : pinNotes.join('; '),
);

expect(
  against < 0.5,
  'В срыве и дожиме корпус победителя не уходит против его кисти: он ведёт срыв и не уступает — плечо держится всюду, кроме направления его тяги, иначе цепь через подушку выдавила бы в корпус то, чего не может рука на пределе',
  `плечо против кисти — до ${cmOf(against).toFixed(1)} см (${againstAt}); кисть идёт до валика ~25 см`,
);
expect(
  sideAlong > 0.4 && sideTurn > 8 * DEG,
  'Боковое ведут корпусом: у победителя есть запас в поворотах корпуса, и плечо идёт за кистью к его валику',
  `боковое/боковое: плечо вслед за кистью ${cmOf(sideAlong).toFixed(1)} см к концу срыва, корпус до ${(sideTurn / DEG).toFixed(0)}°`,
);
expect(
  trunkOver < 1 * DEG,
  'Корпус победителя поворачивается в пределах подвижности: скручивание ±40°, наклон вбок ±30°, вперёд до 45°, назад до 25°',
  `больше всего ${(trunkMost.angle / DEG).toFixed(0)}° (${trunkMost.at}); за пределом ${(Math.max(0, trunkOver) / DEG).toFixed(1)}°`,
);

// Where on its pad the elbow sits is not in the rules: centred on the pads the
// forearms lean in and the wrists bend back, and a hook loses its cup.
expect(
  over.poses.me.flex > 5 && match('hook', 'hook').poses.me.flex > 20,
  'Крюк в замке остаётся крюком: кисть в капинге и против верха, и против крюка',
  `капинг ${Math.round(over.poses.me.flex)}° против верха, ${Math.round(match('hook', 'hook').poses.me.flex)}° против крюка (цель техники 28°)`,
);

// ── the humerus: what its distal third carries (armwrestling/src/data/match.js, #humerus) ──
console.log('\nПлечевая кость');
let worstTwist = 0;
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    const res = match(a.id, b.id);
    for (const side of ['me', 'opp']) {
      const ir = res[side].find((d) => d.joint === 'ir').torque;
      worstTwist = Math.max(worstTwist, Math.abs(res.humerus[side].torsion - ir) / Math.max(ir, 1));
    }
  }
}
expect(worstTwist < 1e-6, 'Кручение плечевой кости в нижней трети — это и есть нагрузка внутренней ротации плеча', `расхождение до ${(worstTwist * 100).toExponential(1)}%`);
const sideSide = match('side', 'side');
const twistOf = (r) => r.humerus.me.torsion;
expect(
  twistOf(sideSide) > twistOf(match('hook', 'hook')) && twistOf(sideSide) > twistOf(match('top', 'top')) && Math.abs(twistOf(sideSide) - TYPICAL.shoulderIR) < 0.5,
  'Боковое против бокового скручивает плечевую кость сильнее всего: на всю силу внутренней ротации',
  `кручение ${twistOf(sideSide).toFixed(0)} Н·м (крюк/крюк ${twistOf(match('hook', 'hook')).toFixed(0)}, верх/верх ${twistOf(match('top', 'top')).toFixed(0)}), изгиб ${sideSide.humerus.me.bending.toFixed(0)} Н·м`,
);

// ── from the gym to the model (armwrestling/src/data/tests.js), and what it takes to win ──
const T = await import('../armwrestling/src/data/tests.js');
const { jointDemands } = await import('../armwrestling/src/data/mechanics.js');
const { EXERCISES: EXS, poseAt: poseOf, RHYTHM: RH } = await import('../armwrestling/src/data/exercises.js');
const { ACTIONS } = await import('../armwrestling/src/data/strength.js');
const { profileCaps } = await import('../armwrestling/src/data/match.js');
console.log('\nВеса из зала');
const probe = new Rig({ probe: true });
let worstConvert = 0;
for (const [id, t] of Object.entries(T.TESTS)) {
  if (!t.exercise) continue;
  // 12 kg for 5 reps on the app's cable: at the hardest point of the rep, the statics must load the
  // joint with exactly the maximum the converter gives.
  const ex = EXS.find((e) => e.id === t.exercise);
  const cable = ex.variants.find((v) => v.resist.kind === 'cable').resist;
  const kg = T.oneRepMax(12, 5);
  const torque = Math.max(
    ...[0.02, RH.up, (RH.up + RH.top) / 2, RH.top].map((u) => jointDemands(probe, poseOf(ex, u).rad, cable, kg * T.G, TYPICAL).find((d) => d.joint === t.joint).torque),
  );
  worstConvert = Math.max(worstConvert, Math.abs(torque / T.maxFromEntry(id, { kg: 12, reps: 5 }) - 1));
}
expect(worstConvert < 0.01, 'Вес на тросе в упражнении приложения → максимум: статика даёт тот же момент на суставе', `расхождение до ${(worstConvert * 100).toFixed(2)}%`);
const roundTrip = Math.max(...ACTIONS.map((a) => Math.abs(T.maxFromEntry(a.id, T.entryFromMax(a.id, TYPICAL[a.id])) / TYPICAL[a.id] - 1)));
expect(roundTrip < 1e-9, 'Максимум → вес → максимум сходится для каждого движения');
let needsOk = true;
let needsDetail = '';
for (const [me, opp, prof] of [['hook', 'top', 'toproller'], ['top', 'top', 'stronger'], ['press', 'hook', 'same'], ['hook', 'hook', 'hooker']]) {
  const settings = { me, opp, grip: { ...DEFAULT_GRIP, rotation: naturalRotation(me, opp) }, capsMe: TYPICAL, capsOpp: profileCaps(prof, TYPICAL) };
  const target = 0.031;
  const { list, result } = solver.needs(settings, { target });
  const short = { ...TYPICAL };
  for (const n of list) short[n.action.id] = n.from + 0.9 * (n.to - n.from);
  const almost = solver.solve({ ...settings, capsMe: short }).margin;
  if (!(result.margin >= target - 1e-3 && almost < target && list.length)) needsOk = false;
  needsDetail ||= `${list.map((n) => `${n.action.name.toLowerCase()} +${Math.round((n.to / n.from - 1) * 100)}%`).join(', ')}: ${pct(result.margin)}, с 90% прибавки ${pct(almost)}`;
}
const already = solver.needs({ me: 'hook', opp: 'top', grip: { ...DEFAULT_GRIP, rotation: naturalRotation('hook', 'top') }, capsMe: TYPICAL, capsOpp: TYPICAL }, { target: 0 });
expect(
  needsOk && already.list.length === 0,
  'Чего не хватает до победы: с этой прибавкой выигрываешь, с 90% от неё — ещё нет; кто и так выигрывает, тому ничего не нужно',
  `крюк против верховика — ${needsDetail}`,
);

// ── the clasp: fingers wrap the other hand, thumbs lock (armwrestling/src/render/grasp.js) ──
const { graspEachOther, interpenetration } = await import('../armwrestling/src/render/grasp.js');
const { PAD_DISTANCE, PAD_LATERAL } = await import('../armwrestling/src/data/match.js');
// Two full rigs placed the way main.js places them: mirrored, the opponent turned 180°.
const placed = (opponent) => {
  const outer = new THREE.Group();
  const mirror = new THREE.Group();
  mirror.scale.x = -1;
  outer.add(mirror);
  const r = new Rig();
  mirror.add(r.root);
  if (opponent) {
    outer.rotation.y = Math.PI;
    outer.position.set(PAD_LATERAL, 0, PAD_DISTANCE);
  }
  return { outer, rig: r };
};
const handMe = placed(false);
const handOpp = placed(true);
// The pad of one thumb against the knuckle of the other, both ways round: from the
// pad to the other thumb's bone, less the two thumbs' half-thicknesses.
const thumbPad = (r) => new THREE.Vector3(0, r.thumb.lens[2] * 0.7, 0).applyMatrix4(r.thumb.joints[2].matrixWorld);
const thumbBone = (r) => [0, 1].map((i) => [
  new THREE.Vector3().setFromMatrixPosition(r.thumb.joints[i].matrixWorld),
  new THREE.Vector3(0, r.thumb.lens[i], 0).applyMatrix4(r.thumb.joints[i].matrixWorld),
]);
const toBone = (p, r) => Math.min(...thumbBone(r).map(([a, b]) => new THREE.Line3(a, b).closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p)));
const thumbLock = (a, b) =>
  Math.max(toBone(thumbPad(a), b) - a.thumb.radii[2] - b.thumb.radii[1], toBone(thumbPad(b), a) - b.thumb.radii[2] - a.thumb.radii[1]);
let deepest = 0;
let worstThumbs = 0;
for (const a of TECHNIQUES) {
  for (const b of TECHNIQUES) {
    for (const [depth, height] of [[0, 0], [0.5, 0], [1, 0], [0.1, 2], [1, -2]]) {
      const r = match(a.id, b.id, { depth, height });
      handMe.outer.updateMatrixWorld(true);
      handOpp.outer.position.copy(r.offset);
      handOpp.outer.updateMatrixWorld(true);
      handMe.rig.update(r.poses.meRad);
      handOpp.rig.update(r.poses.oppRad);
      graspEachOther(handMe.rig, handOpp.rig);
      deepest = Math.max(deepest, interpenetration(handMe.rig, handOpp.rig).worst);
      worstThumbs = Math.max(worstThumbs, thumbLock(handMe.rig, handOpp.rig));
    }
  }
}
console.log('\nЗахват кистей');
expect(
  deepest < 0.05,
  'Пальцы обхватывают кисть соперника и не проходят сквозь неё',
  `самое глубокое перекрытие ${(deepest * 10).toFixed(1)} см (мягкие ткани ~1 см)`,
);
expect(
  worstThumbs < 0.1,
  'Большие пальцы в замке: подушечка каждого лежит на большом пальце другого',
  `зазор до ${(Math.max(0, worstThumbs) * 10).toFixed(1)} см`,
);

console.log(failures ? `\n${failures} нарушений` : '\nВсе сопротивления мешают движению, все векторы усилия ведут его.');
console.log(warnings ? `${warnings} предупреждений — строки с «!» выше.` : 'Предупреждений нет.');
process.exit(failures ? 1 : 0);
