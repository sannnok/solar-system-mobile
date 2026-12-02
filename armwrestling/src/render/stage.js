/**
 * The competition table, built to the WAF stand-up table in world space (dm),
 * and the lights that only it uses.
 *
 *   tabletop    91.4 × 66.0 cm; 101.6 cm from the floor to its top. The
 *               athletes stand at the long edges, facing along z.
 *   elbow pads  7 × 7 × 2 in (17.8 × 17.8 × 5.1 cm), 2 in from each
 *               athlete's edge. On a right-arm table each crosses the centre
 *               line by ½ in to its athlete's right, so the two sit
 *               diagonally, 2 × 7.6 cm apart across the table. The rules fix
 *               the pads, not where on them the elbow is: the model puts each
 *               elbow on its pad's inner part, ELBOW_RIGHT of the centre line,
 *               where the forearms stand nearly upright in the lock (centred on
 *               the pads, 15 cm apart, the wrists bend back about 1° a cm and a
 *               hook loses its cup). The rig's elbow centre sits 2.8 cm over its
 *               pad, so the pad's top is at y = 0.14 and the tabletop below it.
 *   touch pads  10 × 4 in (25.4 cm long, 10.2 cm high), one on each
 *               athlete's left, between his elbow pad and his hand peg, on his
 *               half: he pins his opponent there, drawing the beaten hand
 *               across to his own side. For a right-arm table the rules
 *               measure them from the elbow pad's left side: 5 in out from its
 *               inside corner, and the outer corner 2¾ in from the peg (the
 *               drawing is not to hand here, so the slant and the 4 in width
 *               follow from those distances). A pin is any part of the loser's
 *               hand from the natural wrist line to the fingertips touching or
 *               going below the pad's top (WAF rules, 5.3.2), on the winner's
 *               side (5.2.8).
 *   hand pegs   1 in across, 6 in high, upright, midway along each short edge
 *               and 1 in in from it: the left hand holds the one on its left,
 *               so in a right-arm match the two pegs face each other across
 *               the table.
 * The thickness of the top and the frame are not in the rules; they are what
 * such tables have.
 */

import * as THREE from 'three';

const CM = 0.1; // dm
const PAD = { size: 17.8 * CM, height: 5.1 * CM, top: 0.14, edge: 5.1 * CM, overlap: 1.3 * CM };
const TOP = { width: 91.4 * CM, depth: 66.0 * CM, thick: 4 * CM, height: 101.6 * CM };
const PEG = { radius: 1.27 * CM, height: 15.2 * CM, inset: 2.54 * CM + 1.27 * CM };
const TOUCH = { length: 25.4 * CM, height: 10.2 * CM, width: 10.2 * CM, out: 12.7 * CM, edge: 1.3 * CM, toPeg: 7.0 * CM };
/** Where each elbow sits: this far to its athlete's right of the centre line, dm (on the pad's inner part). */
export const ELBOW_RIGHT = 0.2;

/** The table's measurements (dm), for the data export. */
export const TABLE = { pad: PAD, top: TOP, peg: PEG, touch: TOUCH };

/**
 * Each athlete's touch pad in his own table frame, dm: `left` towards his left
 * from the table's centre line, `forward` from his edge towards the middle.
 * Its inner corner is 5 in out from his elbow pad's inside (front left)
 * corner, on the way to his peg; its outer corner 2¾ in short of the peg, 10 in
 * on; its 4 in of width lies towards his edge. Corners in order: inner, outer,
 * then across.
 */
function touchCorners() {
  const inside = [PAD.overlap, PAD.edge + PAD.size]; // his elbow pad's front left corner
  const peg = [TOP.width / 2 - PEG.inset, TOP.depth / 2];
  const toward = [peg[0] - inside[0], peg[1] - inside[1]];
  const d = Math.hypot(...toward);
  const a = [inside[0] + (TOUCH.out * toward[0]) / d, inside[1] + (TOUCH.out * toward[1]) / d];
  // The outer corner: TOUCH.length from a and TOUCH.toPeg from the peg, on his side of the line.
  const dx = peg[0] - a[0];
  const dy = peg[1] - a[1];
  const D = Math.hypot(dx, dy);
  const along = (TOUCH.length ** 2 - TOUCH.toPeg ** 2 + D * D) / (2 * D);
  const h = Math.sqrt(Math.max(0, TOUCH.length ** 2 - along * along));
  const m = [a[0] + (along * dx) / D, a[1] + (along * dy) / D];
  const options = [[m[0] - (h * dy) / D, m[1] + (h * dx) / D], [m[0] + (h * dy) / D, m[1] - (h * dx) / D]];
  const b = options[0][1] < options[1][1] ? options[0] : options[1];
  const u = [(b[0] - a[0]) / TOUCH.length, (b[1] - a[1]) / TOUCH.length];
  const n = u[0] > 0 ? [u[1], -u[0]] : [-u[1], u[0]]; // across, towards his edge
  const w = TOUCH.width;
  return [a, b, [b[0] + w * n[0], b[1] + w * n[1]], [a[0] + w * n[0], a[1] + w * n[1]]];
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
  // Pads 2 in from the edges, each off the centre line to its athlete's right.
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
    pads: [world('me', [PAD.size / 2 - PAD.overlap, padZ]), world('opp', [PAD.size / 2 - PAD.overlap, padZ])],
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

  // Touch pads, angled, beside each elbow pad on its athlete's right.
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
