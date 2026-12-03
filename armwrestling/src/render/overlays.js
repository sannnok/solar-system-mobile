/**
 * What the eye can't see on a real arm: the athlete's force (mint), the
 * resistance — a cable (grey) or the opponent's pull (amber) — and live
 * joint-angle readouts. In a match, glowing spots show where the grip holds
 * and how hard: palm on palm, each one's fingers, the thumb lock; and under
 * each elbow, how the pad pushes it (up, and by friction along the table).
 *
 * Arrows ignore depth so they stay readable through muscle and skin.
 */

import * as THREE from 'three';
import { HANDLE, PRON_AXIS, RADIAL_HEAD } from './rig.js';
import { placeBetween, v3 } from './shapes.js';

const FORCE = 0x3cf2c0;
// Where a grip holds. `fixed` colours a zone that has no limit of its own (the palms just press).
const ZONES = [
  { id: 'palm', fixed: 0x8fd8ff },
  { id: 'me' },
  { id: 'opp' },
  { id: 'thumbs' },
];
const COLD = new THREE.Color(0x2a6aa0);
const WARM = new THREE.Color(0xf29a2e);
const HOT = new THREE.Color(0xff3347);
const RESIST = 0xb8c4d2;
const OPPONENT = 0xffa04d;
const PAD = 0x8fd8ff;
const ELBOW_DROP = 0.28; // dm from the elbow centre to the pad's surface

function arrowMaterial(color) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false });
}

function makeArrow(color) {
  const material = arrowMaterial(color);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1, 12).translate(0, 0.5, 0), material);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.28, 16).translate(0, 0.14, 0), material);
  const group = new THREE.Group();
  group.add(shaft, head);
  group.renderOrder = 10;
  shaft.renderOrder = head.renderOrder = 10;
  group.userData = { material, setLength(length) {
    shaft.scale.y = Math.max(length - 0.28, 0.01);
    head.position.y = Math.max(length - 0.28, 0.01);
  } };
  return group;
}

/** A partial ring with a head, turning positively about the group's +Z. */
function makeArcArrow(color, radius, arc = Math.PI * 1.15) {
  const material = arrowMaterial(color);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.04, 8, 64, arc), material);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 16), material);
  head.position.set(Math.cos(arc) * radius, Math.sin(arc) * radius, 0);
  head.rotation.z = arc;
  const group = new THREE.Group();
  const spin = new THREE.Group();
  spin.add(ring, head);
  group.add(spin);
  ring.renderOrder = head.renderOrder = 10;
  group.userData = { material, spin };
  return group;
}

export class Overlays {
  /** `ground(x, z)` is the height a cable post stands on there: the tabletop or the floor. */
  constructor(scene, rig, labelLayer, { ground = () => 0 } = {}) {
    this.scene = scene;
    this.rig = rig;
    this.ground = ground;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.resist = makeArrow(RESIST);
    this.opponent = makeArrow(OPPONENT);
    this.group.add(this.resist, this.opponent);
    this.linears = []; // pool of athlete-force arrows
    this.arcs = new Map();
    this.active = []; // [{ def, arrow }] for the current exercise

    const cableMat = new THREE.MeshStandardMaterial({ color: 0x9aa6b4, metalness: 0.6, roughness: 0.4 });
    this.cable = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 8).translate(0, 0.5, 0), cableMat);
    this.pulley = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.05, 10, 28), cableMat);
    this.post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1, 12).translate(0, 0.5, 0), cableMat);
    scene.add(this.cable, this.pulley, this.post);

    this.labels = {
      joint: label(labelLayer, 'label label--joint'),
      elbow: label(labelLayer, 'label'),
      danger: label(labelLayer, 'label label--danger'),
      opponent: label(labelLayer, 'label label--opponent'),
      oppElbow: label(labelLayer, 'label'),
    };
    this.visible = true;
    // Match mode: my pull (mint) and the opponent's (amber) from the shared grip.
    this.mine = makeArrow(FORCE);
    this.group.add(this.mine);
    this.mine.visible = false;
    this.pads = [makeArrow(PAD), makeArrow(PAD)];
    // What each free hand does to its peg, from the fist.
    this.pegs = [makeArrow(PAD), makeArrow(PAD)];
    for (const arrow of [...this.pads, ...this.pegs]) {
      arrow.visible = false;
      this.group.add(arrow);
    }
    this.match = null;
    this.zones = ZONES.map((z) => {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(1, 20, 14),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      mesh.renderOrder = 9;
      mesh.visible = false;
      this.group.add(mesh);
      return { ...z, mesh, load: 0, share: 0 };
    });
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this._d = new THREE.Vector3();
  }

  configure(exercise, variant) {
    this.exercise = exercise;
    this.resistDef = variant.resist;
    for (const arrow of [...this.linears, ...this.arcs.values()]) arrow.visible = false;

    // An exercise has one athlete force (`force`) or several (`forces`).
    let linear = 0;
    this.active = [].concat(exercise.forces ?? exercise.force).map((def) => {
      if (def.kind === 'linear') {
        if (!this.linears[linear]) {
          this.linears[linear] = makeArrow(FORCE);
          this.group.add(this.linears[linear]);
        }
        return { def, arrow: this.linears[linear++] };
      }
      return { def, arrow: this.#arc(def) };
    });
    for (const { arrow } of this.active) arrow.visible = this.visible;

    // A cable needs its pulley; an opponent's pull is just an arrow at the grip.
    const cable = this.resistDef.kind === 'cable';
    for (const mesh of [this.cable, this.pulley, this.post]) mesh.visible = cable;
    this.resist.visible = cable && this.visible;
    this.opponent.visible = !cable && this.visible;
    if (cable) {
      // Anchors are in rig space; the rig root may be mirrored.
      const anchor = this.rig.root.localToWorld(v3(...this.resistDef.anchor));
      this.anchor = anchor;
      this.pulley.position.copy(anchor);
      this.pulley.lookAt(0, anchor.y, 0);
      const base = this.ground(anchor.x, anchor.z);
      this.post.position.set(anchor.x, base, anchor.z);
      this.post.scale.set(1, Math.max(anchor.y - 0.18 - base, 0.01), 1);
    }
  }

  /**
   * A rotation arrow lives in the frame it turns in. `about: 'pronation'`
   * turns it about the real forearm rotation axis (radial head → ulnar head)
   * at the given height, rather than the forearm's long axis.
   */
  #arc(def) {
    const frame = def.about === 'pronation' ? 'forearm' : def.frame;
    const key = `${frame}:${def.radius}`;
    if (!this.arcs.has(key)) {
      const arc = makeArcArrow(FORCE, def.radius);
      this.rig[frame].add(arc);
      this.arcs.set(key, arc);
    }
    const arc = this.arcs.get(key);
    let axis;
    if (def.about === 'pronation') {
      axis = PRON_AXIS.clone();
      arc.position.copy(RADIAL_HEAD).addScaledVector(PRON_AXIS, (def.height - RADIAL_HEAD.y) / PRON_AXIS.y);
    } else {
      axis = v3(...def.axis).normalize();
      arc.position.set(...def.at);
    }
    // Point the arc's +Z along the axis it turns about (flipped for negative turns).
    arc.quaternion.setFromUnitVectors(v3(0, 0, 1), axis.multiplyScalar(def.sign));
    arc.userData.spin.rotation.z = def.start ?? 0;
    return arc;
  }

  /**
   * Enter match mode with { contact, fMe, fOpp, oppRig, pads: { me, opp },
   * pegs: { me, opp }, free: [my free arm, his] } (world space; pads — the
   * pad's push on each elbow — and pegs — each free hand's push on its peg —
   * in newtons, pegs may be null), or leave it with null. Exercise visuals are
   * hidden while it lasts.
   */
  setMatch(match) {
    this.match = match;
    const on = Boolean(match);
    for (const arrow of this.pads) arrow.visible = on && this.visible && Boolean(match.pads);
    for (const arrow of this.pegs) arrow.visible = on && this.visible && Boolean(match.pegs);
    for (const mesh of [this.cable, this.pulley, this.post, this.resist]) mesh.visible = !on && this.resistDef?.kind === 'cable' && (mesh !== this.resist || this.visible);
    this.opponent.visible = on ? this.visible : this.visible && this.resistDef?.kind !== 'cable';
    for (const { arrow } of this.active) arrow.visible = !on && this.visible;
    this.mine.visible = on && this.visible;
    if (!on) {
      hide(this.labels.oppElbow);
      this.setZones(null);
    }
  }

  /**
   * The grip's pressure spots: { id: { at (world), load (N), share (0..1 of
   * what that spot can hold, or null) } }, or null to hide them. Size grows
   * with the load, colour with the share — blue easy, orange working, red at
   * the limit.
   */
  setZones(zones) {
    const max = zones ? Math.max(1, ...Object.values(zones).map((z) => z.load)) : 1;
    for (const z of this.zones) {
      const data = zones?.[z.id];
      z.mesh.visible = Boolean(data && data.load > 0.5) && this.visible;
      if (!data) {
        z.load = 0;
        continue;
      }
      z.mesh.position.copy(data.at);
      z.mesh.scale.setScalar(0.05 + 0.13 * Math.sqrt(data.load / max));
      const color = z.mesh.material.color;
      if (z.fixed || data.share === null) color.setHex(z.fixed ?? 0x8fd8ff);
      else {
        const x = Math.min(1, data.share);
        color.copy(COLD).lerp(WARM, Math.min(1, x / 0.6));
        if (x > 0.6) color.lerp(HOT, (x - 0.6) / 0.4);
      }
      z.mesh.material.opacity = 0.75;
      z.load = data.load;
    }
  }

  setVisible(visible) {
    this.visible = visible;
    if (this.match) {
      this.mine.visible = visible;
      this.opponent.visible = visible;
      for (const arrow of this.pads) arrow.visible = visible && Boolean(this.match.pads);
      for (const arrow of this.pegs) arrow.visible = visible && Boolean(this.match.pegs);
      for (const z of this.zones) z.mesh.visible = visible && z.load > 0.5;
      return;
    }
    const cable = this.resistDef?.kind === 'cable';
    this.resist.visible = visible && cable;
    this.opponent.visible = visible && !cable;
    for (const { arrow } of this.active) arrow.visible = visible;
  }

  update({ pose, effort, camera, width, height, ghost, danger }) {
    const ex = this.exercise;
    const rig = this.rig;
    const { _a: a, _b: b, _d: d } = this;
    const strength = 0.3 + 0.7 * effort;

    // Screen-space labels.
    const show = (lbl, world, text) => {
      if (!text) return hide(lbl);
      const p = world.clone().project(camera);
      if (p.z > 1) return hide(lbl);
      lbl.hidden = false;
      if (lbl.textContent !== text) {
        lbl.textContent = text;
        lbl.dataset.w = String(lbl.offsetWidth);
      }
      // Keep labels on screen: near an edge they slide in rather than clip.
      const w = Number(lbl.dataset.w) || 0;
      const x = THREE.MathUtils.clamp(((p.x + 1) / 2) * width, 8, width - w - 14);
      lbl.style.transform = `translate(${x}px, ${((1 - p.y) / 2) * height}px)`;
    };
    if (this.match) {
      const m = this.match;
      const length = 1.1 + 0.15 * Math.sin(performance.now() / 260); // a little tension
      for (const [arrow, dir] of [[this.mine, m.fMe], [this.opponent, m.fOpp]]) {
        arrow.position.copy(m.contact);
        arrow.quaternion.setFromUnitVectors(v3(0, 1, 0), dir);
        arrow.userData.setLength(length);
        arrow.userData.material.opacity = 0.9;
      }
      // The pads under the elbows: the arrow ends where the elbow meets the pad.
      if (m.pads) {
        const pegs = m.pegs ? [m.pegs.me, m.pegs.opp] : [];
        const most = Math.max(1, m.pads.me.length(), m.pads.opp.length(), ...pegs.map((F) => F.length()));
        [[rig, m.pads.me], [m.oppRig, m.pads.opp]].forEach(([r, R], i) => {
          const arrow = this.pads[i];
          arrow.visible = this.visible && R.length() > 1;
          if (!arrow.visible) return;
          const len = 0.25 + (0.6 * R.length()) / most;
          d.copy(R).normalize();
          r.forearm.getWorldPosition(a);
          a.y -= ELBOW_DROP;
          arrow.position.copy(a).addScaledVector(d, -len);
          arrow.quaternion.setFromUnitVectors(v3(0, 1, 0), d);
          arrow.userData.setLength(len);
          arrow.userData.material.opacity = 0.8;
        });
        // The free hands: from the fist, the way it pushes the peg, on the pads' scale.
        pegs.forEach((F, i) => {
          const arrow = this.pegs[i];
          arrow.visible = this.visible && F.length() > 1;
          if (!arrow.visible) return;
          m.free[i].hand.localToWorld(a.copy(HANDLE.center));
          arrow.position.copy(a);
          arrow.quaternion.setFromUnitVectors(v3(0, 1, 0), d.copy(F).normalize());
          arrow.userData.setLength(0.25 + (0.6 * F.length()) / most);
          arrow.userData.material.opacity = 0.8;
        });
      }
      for (const lbl of [this.labels.joint, this.labels.danger]) hide(lbl);
      if (this.visible) {
        show(this.labels.opponent, b.copy(m.contact).addScaledVector(m.fOpp, length + 0.2), 'Соперник');
      } else hide(this.labels.opponent);
      const mine = Math.round(THREE.MathUtils.radToDeg(rig.elbowAngle()));
      show(this.labels.elbow, rig.forearm.localToWorld(b.set(0.55, -0.1, 0.3)), `Ты · локоть ${mine}°`);
      const theirs = Math.round(THREE.MathUtils.radToDeg(m.oppRig.elbowAngle()));
      show(this.labels.oppElbow, m.oppRig.forearm.localToWorld(b.set(0.55, -0.1, 0.3)), `Соперник · локоть ${theirs}°`);
      return;
    }

    const r = this.resistDef;
    if (r.kind === 'cable') {
      // Cable from the handle to the pulley; resistance arrow along it.
      rig.hand.localToWorld(a.copy(HANDLE[r.attach]));
      placeBetween(this.cable, a, this.anchor);
      this.cable.scale.y = a.distanceTo(this.anchor);
      d.subVectors(this.anchor, a).normalize();
      this.resist.position.copy(a);
      this.resist.quaternion.setFromUnitVectors(v3(0, 1, 0), d);
      this.resist.userData.setLength(0.5 + 0.5 * effort);
      this.resist.userData.material.opacity = 0.55;
      hide(this.labels.opponent);
    } else {
      // The opponent's pull, from the point where his hand grips yours.
      rig.hand.localToWorld(a.copy(v3(...r.at)));
      d.set(...r.dir).transformDirection(rig.root.matrixWorld);
      const length = 0.7 + 0.7 * effort;
      this.opponent.position.copy(a);
      this.opponent.quaternion.setFromUnitVectors(v3(0, 1, 0), d);
      this.opponent.userData.setLength(length);
      this.opponent.userData.material.opacity = 0.85;
      if (this.visible) show(this.labels.opponent, b.copy(a).addScaledVector(d, length + 0.15), 'Соперник');
      else hide(this.labels.opponent);
    }

    for (const { def: f, arrow } of this.active) {
      if (f.kind === 'linear') {
        rig.hand.localToWorld(a.copy(HANDLE[f.at]));
        d.set(...f.dir);
        // `world` directions are given in rig space, so they go through the (mirrored) root.
        d.transformDirection((f.world ? rig.root : rig.hand).matrixWorld);
        arrow.position.copy(a);
        arrow.quaternion.setFromUnitVectors(v3(0, 1, 0), d);
        arrow.userData.setLength(0.55 + 0.6 * effort);
      } else {
        const k = 0.9 + 0.15 * effort;
        arrow.scale.set(k, k, k);
      }
      arrow.userData.material.opacity = strength;
    }

    show(this.labels.joint, rig.hand.localToWorld(b.set(0.45, 0.3, 0)), ex.readout(pose));
    const elbow = Math.round(THREE.MathUtils.radToDeg(rig.elbowAngle()));
    show(this.labels.elbow, rig.forearm.localToWorld(b.set(0.55, -0.1, 0.3)), `Локоть ${elbow}°`);
    if (danger && ghost) {
      show(this.labels.danger, ghost.upper.localToWorld(b.set(-0.5, 1.4, 0)), '⚠ Скручивание плечевой кости');
    } else hide(this.labels.danger);
  }
}

function label(layer, className) {
  const el = document.createElement('div');
  el.className = className;
  el.hidden = true;
  layer.append(el);
  return el;
}

function hide(el) {
  el.hidden = true;
}
