/**
 * The competition table, built to the WAF stand-up table drawing, in world
 * space (dm), and the lights that only it uses. Each athlete's measurements
 * below are in his own frame: across the table from his left side edge, and
 * forward from his own edge.
 *
 *   tabletop    90 × 66 cm; 102 cm from the floor to its top. The athletes
 *               stand at the long edges, facing along z.
 *   elbow pads  18 × 18 × 5 cm, 2.5 cm from each athlete's edge, from 40 to
 *               58 cm across: centred 4 cm to his right of the centre line, so
 *               on a right-arm table the two sit diagonally, 8 cm apart across
 *               it. The rules fix the pads, not where on them the elbow is:
 *               the model puts each elbow ELBOW_RIGHT of the centre line, on
 *               the pad's inner part, where the forearms stand nearly upright
 *               in the lock (15 cm apart, the wrists bend back about 1° a cm
 *               and a hook loses its cup). The rig's elbow centre sits 2.8 cm
 *               over its pad, so the pad's top is at y = 0.14 and the tabletop
 *               below it.
 *   touch pads  30 cm long, 5 cm wide, 10 cm high, one on each athlete's
 *               left, slanted: its far end out towards his side edge and his
 *               peg, its near end in towards his elbow pad. On the drawing its
 *               inner far corner is 14 cm from his side edge, its outer near
 *               corner 24 cm, and its inner side passes 17 cm left of his elbow
 *               pad at the level of the pad's far side; the slant (about 29°
 *               from the line between the athletes) follows from those. He pins
 *               his opponent there, drawing the beaten hand across to his own
 *               left. A pin is any part of the loser's hand from the natural
 *               wrist line to the fingertips touching or going below the pad's
 *               top (WAF rules, 5.3.2), on the winner's side (5.2.8).
 *   hand pegs   3 cm across, 15 cm high, upright, midway along each short
 *               edge: the left hand holds the one on its left, so in a
 *               right-arm match the two pegs face each other across the table.
 * The thickness of the top, the frame and how far in the pegs stand are not on
 * the drawing; they are what such tables have.
 */

import * as THREE from 'three';

const CM = 0.1; // dm
/** `offset`: the pad's centre to its athlete's right of the centre line. */
const PAD = { size: 18 * CM, height: 5 * CM, top: 0.14, edge: 2.5 * CM, offset: 4 * CM };
const TOP = { width: 90 * CM, depth: 66 * CM, thick: 4 * CM, height: 102 * CM };
const PEG = { radius: 1.5 * CM, height: 15 * CM, inset: 2.5 * CM + 1.5 * CM };
/**
 * `inner`: his side edge to the pad's inner far corner; `outer`: to its outer
 * near corner; `gap`: his elbow pad's left side to the pad's inner side, level
 * with the elbow pad's far side.
 */
const TOUCH = { length: 30 * CM, width: 5 * CM, height: 10 * CM, inner: 14 * CM, outer: 24 * CM, gap: 17 * CM };
/** Where each elbow sits: this far to its athlete's right of the centre line, dm (on the pad's inner part). */
export const ELBOW_RIGHT = 0.2;

/** The table's measurements (dm), for the data export. */
export const TABLE = { pad: PAD, top: TOP, peg: PEG, touch: TOUCH };

/**
 * Where each athlete's free hand holds his peg: the peg's axis runs through
 * the fist, `left` of the table's centre line towards his left and level
 * with the midpoint between the elbows along the table, dm; `y`, the fist's
 * centre (world). The fist sits with its top just under the peg's top — its
 * centre FIST below it, half a fist's width and a little: an estimate, the
 * rules only say he holds the peg.
 */
const FIST = 0.45;
export const PEG_HOLD = { left: TOP.width / 2 - PEG.inset, y: PAD.top - PAD.height + PEG.height - FIST };

/** The touch pad's slant from the line between the athletes, radians: the drawing's two corners 10 cm apart across. */
export const TOUCH_SLANT = (() => {
  const { length: L, width: w } = TOUCH;
  return Math.asin((TOUCH.outer - TOUCH.inner) / Math.hypot(L, w)) + Math.atan2(w, L);
})();

/**
 * Each athlete's touch pad in his own table frame, dm: `left` towards his left
 * from the table's centre line, `forward` from his edge towards the middle.
 * Corners in order: inner far, inner near, outer near, outer far (inner faces
 * his elbow pad).
 */
export function touchCorners() {
  const a = TOUCH_SLANT;
  const d = [Math.sin(a), -Math.cos(a)]; // along the pad, far end to near, in (across from his side edge, forward)
  const n = [Math.cos(a), Math.sin(a)]; // across it, outer side to inner
  const padLeft = TOP.width / 2 + PAD.offset - PAD.size / 2; // his elbow pad's left side, from his side edge
  const padFar = PAD.edge + PAD.size;
  const innerFar = [TOUCH.inner, padFar + (padLeft - TOUCH.gap - TOUCH.inner) / Math.tan(a)];
  const outerFar = [innerFar[0] - TOUCH.width * n[0], innerFar[1] - TOUCH.width * n[1]];
  const near = (p) => [p[0] + TOUCH.length * d[0], p[1] + TOUCH.length * d[1]];
  return [innerFar, near(innerFar), near(outerFar), outerFar].map(([x, forward]) => [TOP.width / 2 - x, forward]);
}

/**
 * Where the loser's hand is driven in a pin, from the WINNER's elbow (dm, to
 * the winner's left and forward): the middle of the winner's touch pad; and
 * how high the pad's top is (world y). `elbowForward` is the winner's elbow
 * from his edge.
 */
export function touchPadFromElbow(elbowForward) {
  const c = touchCorners();
  const at = [(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2];
  return { left: at[0] + ELBOW_RIGHT, forward: at[1] - elbowForward, top: PAD.top - PAD.height + TOUCH.height };
}

/**
 * Where the table is, in world dm: my elbow at the origin, the opponent's
 * `padDistance` along z and `lateral` to my left (+x: the rig is mirrored, so
 * my right is −x). The centre line runs between the elbows.
 */
export function tableLayout(padDistance, lateral = 0) {
  const top = PAD.top - PAD.height; // the tabletop's surface
  const centre = padDistance / 2;
  const near = centre - TOP.depth / 2;
  const far = centre + TOP.depth / 2;
  const cx = lateral / 2;
  // Pads 2.5 cm from the edges, each centred off the centre line to its athlete's right.
  const padZ = PAD.edge + PAD.size / 2;
  // An athlete's frame to world: mine has my right at −x and my forward at +z; his the other way.
  const world = (side, [right, forward]) => (side === 'me' ? [cx - right, near + forward] : [cx + right, far - forward]);
  const touch = Object.fromEntries(['me', 'opp'].map((side) => [side, touchCorners().map(([left, forward]) => world(side, [-left, forward]))]));
  return {
    top,
    floor: top - TOP.height,
    centre,
    cx,
    halfWidth: TOP.width / 2,
    near,
    far,
    pads: [world('me', [PAD.offset, padZ]), world('opp', [PAD.offset, padZ])],
    elbowForward: { me: -near, opp: far - padDistance },
    touch,
    touchTop: top + TOUCH.height,
  };
}

/** The surface under a point: the tabletop if it is over the table, else the floor. */
export function groundUnder(layout, x, z) {
  const over = Math.abs(x - layout.cx) <= layout.halfWidth && z >= layout.near && z <= layout.far;
  return over ? layout.top : layout.floor;
}

function gridTexture(repeatX, repeatY) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0d131c';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(111, 208, 255, 0.10)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(111, 208, 255, 0.05)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo((i * size) / 4, 0);
    ctx.lineTo((i * size) / 4, size);
    ctx.moveTo(0, (i * size) / 4);
    ctx.lineTo(size, (i * size) / 4);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = 4;
  return texture;
}

/** A soft pool of light on the floor, so the table stands on something. */
function floorTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(111, 208, 255, 0.16)');
  g.addColorStop(0.5, 'rgba(111, 208, 255, 0.05)');
  g.addColorStop(1, 'rgba(111, 208, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** A pad: a rounded square block with softened edges, standing on y = 0. */
function padGeometry() {
  const s = PAD.size / 2;
  const r = 0.25;
  const bevel = 0.06;
  const shape = new THREE.Shape();
  const a = s - r - bevel;
  shape.moveTo(-a, -s + bevel);
  shape.lineTo(a, -s + bevel);
  shape.quadraticCurveTo(s - bevel, -s + bevel, s - bevel, -a);
  shape.lineTo(s - bevel, a);
  shape.quadraticCurveTo(s - bevel, s - bevel, a, s - bevel);
  shape.lineTo(-a, s - bevel);
  shape.quadraticCurveTo(-s + bevel, s - bevel, -s + bevel, a);
  shape.lineTo(-s + bevel, -a);
  shape.quadraticCurveTo(-s + bevel, -s + bevel, -a, -s + bevel);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: PAD.height - 2 * bevel,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 4,
    curveSegments: 8,
  });
  // Extruded along +z from the shape in xy: stand it up so it rises along +y from y = 0.
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevel, 0);
  return geometry;
}

/** A touch pad: a soft bar on the tabletop, its footprint the four corners given (world x, z). */
function touchPad(corners, material) {
  const [p1, p2, , p4] = corners;
  const along = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const across = Math.hypot(p4[0] - p1[0], p4[1] - p1[1]);
  const r = Math.min(across, TOUCH.height) / 2 - 0.02;
  const shape = new THREE.Shape();
  // The bar's cross-section: a box with a rounded top, across × height.
  shape.moveTo(-across / 2, 0);
  shape.lineTo(across / 2, 0);
  shape.lineTo(across / 2, TOUCH.height - r);
  shape.quadraticCurveTo(across / 2, TOUCH.height, across / 2 - r, TOUCH.height);
  shape.lineTo(-across / 2 + r, TOUCH.height);
  shape.quadraticCurveTo(-across / 2, TOUCH.height, -across / 2, TOUCH.height - r);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: along, bevelEnabled: false, curveSegments: 6 });
  geometry.translate(0, 0, -along / 2);
  const mesh = new THREE.Mesh(geometry, material);
  const cx = (corners[0][0] + corners[2][0]) / 2;
  const cz = (corners[0][1] + corners[2][1]) / 2;
  mesh.position.set(cx, 0, cz);
  mesh.rotation.y = Math.atan2(p2[0] - p1[0], p2[1] - p1[1]);
  return mesh;
}

/** Lights go in the scene, and so does the table: it is the same for both athletes. */
export function createStage(scene, { padDistance, lateral = 0 }) {
  scene.add(new THREE.HemisphereLight(0x9fc8ff, 0x0b0f16, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 8, 5);
  scene.add(key);

  const L = tableLayout(padDistance, lateral);
  const table = new THREE.Group();
  scene.add(table);

  // The top, with a faint grid and a mint outline.
  const top = new THREE.Mesh(
    new THREE.BoxGeometry(TOP.width, TOP.thick, TOP.depth),
    new THREE.MeshStandardMaterial({ map: gridTexture(6, 4.5), roughness: 0.85, metalness: 0.1 }),
  );
  top.position.set(L.cx, L.top - TOP.thick / 2, L.centre);
  table.add(top);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(top.geometry),
    new THREE.LineBasicMaterial({ color: 0x3cf2c0, transparent: true, opacity: 0.22 }),
  );
  edges.position.copy(top.position);
  table.add(edges);

  // The frame: an apron under the top, four legs, and a foot rail on each athlete's side.
  const steel = new THREE.MeshStandardMaterial({ color: 0x222b37, metalness: 0.7, roughness: 0.45 });
  const beam = (w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), steel);
    m.position.set(x, y, z);
    table.add(m);
  };
  const inset = 0.45;
  const apron = 0.7;
  const yApron = L.top - TOP.thick - apron / 2;
  const legX = TOP.width / 2 - inset;
  const legZ = TOP.depth / 2 - inset;
  beam(2 * legX, apron, 0.12, L.cx, yApron, L.centre - legZ);
  beam(2 * legX, apron, 0.12, L.cx, yApron, L.centre + legZ);
  beam(0.12, apron, 2 * legZ, L.cx - legX, yApron, L.centre);
  beam(0.12, apron, 2 * legZ, L.cx + legX, yApron, L.centre);
  const legH = L.top - TOP.thick - L.floor;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(0.5, legH, 0.5, L.cx + sx * legX, L.floor + legH / 2, L.centre + sz * legZ);
  for (const sz of [-1, 1]) beam(2 * legX, 0.35, 0.35, L.cx, L.floor + 2.2, L.centre + sz * legZ);

  // Elbow pads, diagonal: each off the centre line to its athlete's right, under his elbow.
  const padMat = new THREE.MeshStandardMaterial({ color: 0x1d2838, roughness: 0.75 });
  const padGeo = padGeometry();
  for (const [x, z] of L.pads) {
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(x, L.top, z);
    table.add(pad);
  }

  // Touch pads, slanted, on each athlete's left.
  const touchMat = new THREE.MeshStandardMaterial({ color: 0x2a2233, roughness: 0.7 });
  for (const side of ['me', 'opp']) {
    const bar = touchPad(L.touch[side], touchMat);
    bar.position.y = L.top;
    table.add(bar);
  }

  // Hand pegs: mine on my left (world +x — the rig is mirrored), the opponent's on his.
  const chrome = new THREE.MeshStandardMaterial({ color: 0x8b97a6, metalness: 0.9, roughness: 0.25 });
  const pegGeo = new THREE.CylinderGeometry(PEG.radius, PEG.radius, PEG.height, 20);
  const baseGeo = new THREE.CylinderGeometry(PEG.radius * 2.2, PEG.radius * 2.6, 0.08, 24);
  for (const side of [1, -1]) {
    const x = L.cx + side * (TOP.width / 2 - PEG.inset);
    const peg = new THREE.Mesh(pegGeo, chrome);
    peg.position.set(x, L.top + PEG.height / 2, L.centre);
    const base = new THREE.Mesh(baseGeo, steel);
    base.position.set(x, L.top + 0.04, L.centre);
    table.add(peg, base);
  }

  // The floor, where the legs stand.
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(16, 48),
    new THREE.MeshBasicMaterial({ map: floorTexture(), transparent: true, depthWrite: false }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(L.cx, L.floor, L.centre);
  table.add(floor);

  return L;
}
