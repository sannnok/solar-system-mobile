/**
 * The competition table, built to the WAF stand-up table in world space (dm),
 * and the lights that only it uses.
 *
 *   tabletop    91.4 × 66.0 cm; 101.6 cm from the floor to its top. The
 *               athletes stand at the long edges, facing along z.
 *   elbow pads  7 × 7 × 2 in (17.8 × 17.8 × 5.1 cm), one under each elbow.
 *               The rig's elbow centre sits 2.8 cm over its pad, so the pad's
 *               top is at y = 0.14 and the tabletop below it.
 *   hand pegs   1 in across, 6 in high, upright, midway along each short edge
 *               and 1 in in from it: the left hand holds the one on its left,
 *               so in a right-arm match the two pegs face each other across
 *               the table.
 * The touch pads are left out: the model does not pin anyone. The thickness of
 * the top and the frame are not in the rules; they are what such tables have.
 */

import * as THREE from 'three';

const CM = 0.1; // dm
const PAD = { size: 17.8 * CM, height: 5.1 * CM, top: 0.14, reach: 0.4 }; // reach: elbow to the pad's inner edge
const TOP = { width: 91.4 * CM, depth: 66.0 * CM, thick: 4 * CM, height: 101.6 * CM };
const PEG = { radius: 1.27 * CM, height: 15.2 * CM, inset: 2.54 * CM + 1.27 * CM };

/** The table's measurements (dm), for the data export. */
export const TABLE = { pad: PAD, top: TOP, peg: PEG };

/** Where the table is, in world dm, for a pair of elbows `padDistance` apart (mine at the origin). */
export function tableLayout(padDistance) {
  const top = PAD.top - PAD.height; // the tabletop's surface
  const centre = padDistance / 2;
  return {
    top,
    floor: top - TOP.height,
    centre,
    halfWidth: TOP.width / 2,
    near: centre - TOP.depth / 2,
    far: centre + TOP.depth / 2,
    // Each pad sits a little behind its elbow, so the elbow is near the pad's front.
    pads: [-(PAD.size / 2 - PAD.reach), padDistance + (PAD.size / 2 - PAD.reach)],
  };
}

/** The surface under a point: the tabletop if it is over the table, else the floor. */
export function groundUnder(layout, x, z) {
  const over = Math.abs(x) <= layout.halfWidth && z >= layout.near && z <= layout.far;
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

/** Lights go in the scene, and so does the table: it is the same for both athletes. */
export function createStage(scene, { padDistance }) {
  scene.add(new THREE.HemisphereLight(0x9fc8ff, 0x0b0f16, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 8, 5);
  scene.add(key);

  const L = tableLayout(padDistance);
  const table = new THREE.Group();
  scene.add(table);

  // The top, with a faint grid and a mint outline.
  const top = new THREE.Mesh(
    new THREE.BoxGeometry(TOP.width, TOP.thick, TOP.depth),
    new THREE.MeshStandardMaterial({ map: gridTexture(6, 4.5), roughness: 0.85, metalness: 0.1 }),
  );
  top.position.set(0, L.top - TOP.thick / 2, L.centre);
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
  beam(2 * legX, apron, 0.12, 0, yApron, L.centre - legZ);
  beam(2 * legX, apron, 0.12, 0, yApron, L.centre + legZ);
  beam(0.12, apron, 2 * legZ, -legX, yApron, L.centre);
  beam(0.12, apron, 2 * legZ, legX, yApron, L.centre);
  const legH = L.top - TOP.thick - L.floor;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(0.5, legH, 0.5, sx * legX, L.floor + legH / 2, L.centre + sz * legZ);
  for (const sz of [-1, 1]) beam(2 * legX, 0.35, 0.35, 0, L.floor + 2.2, L.centre + sz * legZ);

  // Elbow pads, under each elbow.
  const padMat = new THREE.MeshStandardMaterial({ color: 0x1d2838, roughness: 0.75 });
  const padGeo = padGeometry();
  for (const z of L.pads) {
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(0, L.top, z);
    table.add(pad);
  }

  // Hand pegs: mine on my left (world +x — the rig is mirrored), the opponent's on his.
  const chrome = new THREE.MeshStandardMaterial({ color: 0x8b97a6, metalness: 0.9, roughness: 0.25 });
  const pegGeo = new THREE.CylinderGeometry(PEG.radius, PEG.radius, PEG.height, 20);
  const baseGeo = new THREE.CylinderGeometry(PEG.radius * 2.2, PEG.radius * 2.6, 0.08, 24);
  for (const side of [1, -1]) {
    const x = side * (TOP.width / 2 - PEG.inset);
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
  floor.position.set(0, L.floor, L.centre);
  table.add(floor);

  return L;
}
