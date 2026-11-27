// aircraft.js — the Cobalt Ridge jet, rings, rival ghost and rescue helicopter.
// Every mesh is built from primitives here; the livery is cobalt blue with
// orange cheatlines wrapping the fuselage and wings.
import { MeshBuilder } from './glcore.js';

const GREY_TOP = [0.82, 0.83, 0.86];
const GREY_BELLY = [0.52, 0.54, 0.58];
const COBALT = [0.04, 0.24, 0.66];
const COBALT_DARK = [0.03, 0.16, 0.45];
const ORANGE = [0.96, 0.45, 0.07];
const DARK_LINE = [0.22, 0.23, 0.26];

// Livery band by angle around the fuselage: cobalt cheatline on the sides,
// orange pinstripe below it, light grey on top, darker belly below.
function liveryBand(angle) {
  const s = Math.sin(angle);
  if (Math.abs(s) < 0.30) return COBALT;
  if (s < -0.30 && s > -0.54) return ORANGE;
  if (s > 0.86) return COBALT; // cobalt spine stripe along the top
  if (s > 0.55) return GREY_TOP;
  if (s < -0.55) return GREY_BELLY;
  return [0.68, 0.69, 0.72];
}

export function buildJet(gl) {
  const body = new MeshBuilder();
  // Fuselage loft, nose at +z.
  body.loft([
    { z: -4.6, rx: 0.52, ry: 0.46 },
    { z: -3.2, rx: 0.82, ry: 0.78 },
    { z: -1.0, rx: 0.96, ry: 0.90 },
    { z: 1.4, rx: 0.86, ry: 0.84 },
    { z: 3.0, rx: 0.60, ry: 0.58 },
    { z: 4.2, rx: 0.30, ry: 0.28 },
    { z: 4.9, rx: 0.05, ry: 0.05 },
  ], 10, (a) => liveryBand(a));
  // Intake humps tucked under the wing roots (never hanging below the belly).
  body.box(0.95, -0.35, -0.6, 0.5, 0.5, 3.4, [0.55, 0.56, 0.60]);
  body.box(-0.95, -0.35, -0.6, 0.5, 0.5, 3.4, [0.55, 0.56, 0.60]);
  // Swept main wings: grey root panel, cobalt outer panel, orange tip rail.
  for (const side of [1, -1]) {
    const x0 = 0.7 * side, xm = 2.15 * side, x1 = 3.6 * side, x2 = 4.7 * side;
    // Root half (grey) and outer half (cobalt), top faces.
    body.quadCorners([x0, 0.10, 0.9], [xm, 0.10, -0.25], [xm, 0.10, -2.25], [x0, 0.10, -1.6], GREY_TOP);
    body.quadCorners([xm, 0.10, -0.25], [x1, 0.10, -1.4], [x1, 0.10, -2.9], [xm, 0.10, -2.25], COBALT);
    // Undersides.
    body.quadCorners([x0, -0.06, -1.6], [xm, -0.06, -2.25], [xm, -0.06, -0.25], [x0, -0.06, 0.9], GREY_BELLY);
    body.quadCorners([xm, -0.06, -2.25], [x1, -0.06, -2.9], [x1, -0.06, -1.4], [xm, -0.06, -0.25], COBALT_DARK);
    // Cobalt tip panel.
    body.quadCorners([x1, 0.10, -1.4], [x2, 0.10, -1.9], [x2, 0.10, -3.1], [x1, 0.10, -2.9], COBALT);
    body.quadCorners([x1, -0.06, -2.9], [x2, -0.06, -3.1], [x2, -0.06, -1.9], [x1, -0.06, -1.4], COBALT_DARK);
    // Orange tip rail.
    body.box(x2, 0.02, -2.5, 0.22, 0.16, 1.3, ORANGE);
    // Horizontal stabiliser.
    const sx0 = 0.5 * side, sx1 = 2.3 * side;
    body.quadCorners([sx0, 0.28, -3.4], [sx1, 0.28, -4.0], [sx1, 0.28, -4.9], [sx0, 0.28, -4.4], GREY_TOP);
    body.quadCorners([sx0, 0.16, -4.4], [sx1, 0.16, -4.9], [sx1, 0.16, -4.0], [sx0, 0.16, -3.4], GREY_BELLY);
  }
  // Vertical tail fin: cobalt with an orange slash.
  body.quadCorners([0.10, 0.6, -3.6], [-0.10, 0.6, -3.6], [-0.10, 2.6, -4.9], [0.10, 2.6, -4.9], COBALT);
  body.quadCorners([0.10, 0.6, -4.6], [-0.10, 0.6, -4.6], [-0.10, 1.5, -4.9], [0.10, 1.5, -4.9], ORANGE);
  // Twin tailpipes (mid-grey so they never read as black slabs).
  for (const side of [1, -1]) {
    body.box(0.55 * side, -0.1, -4.7, 0.55, 0.55, 0.45, [0.42, 0.44, 0.47]);
  }
  const bodyMesh = body.build(gl);

  // Canopy: bright sky-coloured half-ellipsoid with a strong specular.
  const can = new MeshBuilder();
  const rings = 8, segs = 10;
  const cz0 = 0.9, cz1 = 3.1;
  const ringPts = [];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const z = cz0 + (cz1 - cz0) * t;
    const prof = Math.sin(Math.PI * (0.12 + 0.88 * t)) * 0.62 * (1 - t * 0.25) + 0.08;
    const row = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI; // top half only
      const x = Math.cos(a) * prof;
      const y = 0.55 + Math.sin(a) * prof * 0.85;
      row.push(can.vertex(x, y, z, Math.cos(a) * 0.4, Math.sin(a), 0.2, 0.62, 0.80, 0.96));
    }
    ringPts.push(row);
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      can.quad(ringPts[j][i], ringPts[j + 1][i], ringPts[j + 1][i + 1], ringPts[j][i + 1]);
    }
  }
  const canopyMesh = can.build(gl);

  // Panel rings: thin dark hoops around the fuselage.
  const ring = new MeshBuilder();
  ring.torus(1.0, 0.045, 20, 6, DARK_LINE);
  const panelRingMesh = ring.build(gl);

  // Afterburner flames: orange cones pointing backwards.
  const fl = new MeshBuilder();
  fl.cone(0, 0, 0, 0.30, 2.4, [1.0, 0.55, 0.12], 8);
  const flameMesh = fl.build(gl);

  // Nav lights: red port, green starboard.
  const nav = new MeshBuilder();
  nav.box(-4.7, 0.02, -2.5, 0.22, 0.18, 0.3, [0.9, 0.1, 0.1]);
  nav.box(4.7, 0.02, -2.5, 0.22, 0.18, 0.3, [0.1, 0.9, 0.2]);
  const navMesh = nav.build(gl);

  return { body: bodyMesh, canopy: canopyMesh, panelRing: panelRingMesh, flame: flameMesh, nav: navMesh };
}

export function buildGateRing(gl, radius, color) {
  const b = new MeshBuilder();
  b.torus(radius, 1.1, 28, 8, color);
  return b.build(gl);
}

export function buildCoin(gl) {
  const b = new MeshBuilder();
  b.torus(1.6, 0.45, 14, 6, [1.0, 0.78, 0.15]);
  return b.build(gl);
}

export function buildHeli(gl) {
  const body = new MeshBuilder();
  body.box(0, 0, 0, 2.2, 1.8, 4.6, [0.85, 0.25, 0.12]); // red rescue body
  body.box(0, 0.4, 3.4, 0.7, 0.7, 4.2, [0.85, 0.25, 0.12]); // tail boom
  body.box(0, 1.3, -0.6, 1.8, 0.7, 2.2, [0.65, 0.82, 0.95]); // glass nose
  body.box(-1.1, -1.1, 1.2, 0.25, 1.0, 0.25, [0.3, 0.3, 0.32]); // skids
  body.box(1.1, -1.1, 1.2, 0.25, 1.0, 0.25, [0.3, 0.3, 0.32]);
  body.box(-1.1, -1.1, -1.2, 0.25, 1.0, 0.25, [0.3, 0.3, 0.32]);
  body.box(1.1, -1.1, -1.2, 0.25, 1.0, 0.25, [0.3, 0.3, 0.32]);
  const bodyMesh = body.build(gl);
  const rot = new MeshBuilder();
  rot.box(0, 0, 0, 9.5, 0.12, 0.5, [0.2, 0.2, 0.22]);
  rot.box(0, 0, 0, 0.5, 0.12, 9.5, [0.2, 0.2, 0.22]);
  const rotorMesh = rot.build(gl);
  return { body: bodyMesh, rotor: rotorMesh };
}
