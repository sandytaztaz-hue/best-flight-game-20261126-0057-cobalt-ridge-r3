// world.js — the Cobalt Ridge valley: heightfield terrain, blue lake, sky dome,
// drifting clouds, conifer forest, boulders, valley road, airbase runway.
// All geometry is generated from a seeded height function written for this game.
import { mulberry32, makeNoise2, clamp, lerp, smoothstep } from './util.js';
import { MeshBuilder, makeQuadMesh, makeTextureFromCanvas, IDENTITY } from './glcore.js';

export const WATER_Y = 32;
export const LAKE = { cx: -60, cz: -650, rx: 430, rz: 390 };

// The course: start, 7 gates, runway threshold.
export const LEGS = [
  { name: 'Valley Entry', par: 42 },
  { name: 'Lake Crossing', par: 38 },
  { name: 'Ridge Pass', par: 46 },
  { name: 'Snow Peak', par: 52 },
  { name: 'Glacier Turn', par: 48 },
  { name: 'Airbase Approach', par: 40 },
  { name: 'Runway Landing', par: 36 },
];
export const GATES = [
  { x: 60, y: 150, z: -1150 },
  { x: -80, y: 132, z: -700 },
  { x: 180, y: 265, z: -300 },
  { x: -140, y: 425, z: 150 },
  { x: 220, y: 385, z: 550 },
  { x: -40, y: 185, z: 950 },
  { x: 0, y: 92, z: 1350 },
];
export const START_POS = { x: 0, y: 165, z: -1500 };
export const RUNWAY = { x: 0, z0: 1480, z1: 1920, y: 47 };

const noise = makeNoise2(20261126);
const detailNoise = makeNoise2(777);

function distToCourse(x, z) {
  // Distance to the polyline through start + gates + runway centre.
  const pts = [[START_POS.x, START_POS.z]];
  for (const g of GATES) pts.push([g.x, g.z]);
  pts.push([RUNWAY.x, 1700]);
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    t = clamp(t, 0, 1);
    const px = ax + dx * t, pz = az + dz * t;
    best = Math.min(best, Math.hypot(x - px, z - pz));
  }
  return best;
}

function inLake(x, z) {
  const ex = (x - LAKE.cx) / LAKE.rx, ez = (z - LAKE.cz) / LAKE.rz;
  return ex * ex + ez * ez;
}

export function terrainHeight(x, z) {
  const d = distToCourse(x, z);
  // Valley carve: low floor near the course, steep walls, high far ridges.
  const valley = smoothstep(90, 640, d);
  // Gentle rolling floor near the course, rougher ground on the walls.
  let h = ((noise.fbm(x * 0.0011 + 7.3, z * 0.0011 + 2.1, 3) - 0.5) * 120
    + (noise.fbm(x * 0.0042, z * 0.0042 + 9.0, 2) - 0.5) * 40) * (0.35 + 0.65 * valley);
  h += valley * 430 + smoothstep(480, 1150, d) * 300;
  // Ridge detail so walls are not smooth.
  h += valley * (noise.fbm(x * 0.006 + 3.0, z * 0.006, 2) - 0.5) * 170;
  // Named peaks.
  const peaks = [
    [-950, -500, 760, 420], [950, 250, 700, 430], [-780, 950, 780, 400],
    [820, 1250, 640, 420], [-420, -1350, 620, 380], [620, -1250, 580, 380],
    [-1150, 500, 720, 380], [1150, -700, 660, 380],
  ];
  for (const [px, pz, ph, pr] of peaks) {
    const dd = Math.hypot(x - px, z - pz) / pr;
    h += ph * Math.exp(-dd * dd * 2.2);
  }
  // Lake basin: flatten to the water floor inside the ellipse.
  const e = inLake(x, z);
  if (e < 1.15) h = lerp(h, 24, smoothstep(1.15, 0.55, e));
  // Runway plateau.
  const rdx = Math.max(Math.abs(x - RUNWAY.x) - 95, 0);
  const rdz = Math.max(Math.max(RUNWAY.z0 - z, z - RUNWAY.z1), 0);
  const rd = Math.hypot(rdx, rdz);
  h = lerp(h, RUNWAY.y - 1, smoothstep(170, 55, rd));
  return h;
}

function terrainColor(x, z, h, slope) {
  const n1 = noise.fbm(x * 0.008 + 1.0, z * 0.008 + 4.0, 2);
  const n2 = detailNoise.fbm(x * 0.02, z * 0.02, 2);
  // Shore sand near the waterline.
  if (h < 36 && inLake(x, z) < 1.25) return [0.74, 0.70, 0.52];
  // Snow: high, and higher on gentle slopes; patchy, never a hard band.
  const snowLine = 430 + (n1 - 0.5) * 150 - slope * 260;
  const snow = smoothstep(snowLine, snowLine + 90, h) * (0.55 + 0.45 * n2);
  if (snow > 0.55) {
    const s = 0.88 + 0.08 * n2;
    return [s, s + 0.01, s + 0.03];
  }
  // Rock on steep faces and high ground.
  if (slope > 0.55 || h > 470) {
    const r = 0.40 + 0.12 * n2, g = 0.37 + 0.10 * n1, b = 0.35 + 0.09 * n2;
    return [r, g, b];
  }
  // Forest floor patches.
  if (n1 > 0.60 && h > 55 && h < 380 && slope < 0.45) {
    return [0.09 + 0.05 * n2, 0.26 + 0.06 * n1, 0.09 + 0.04 * n2];
  }
  // Patchwork fields on the valley floor: varied green / tan rectangles,
  // one seeded colour per field cell, with darker hedgerow seams.
  if (h < 130 && slope < 0.28 && distToCourse(x, z) < 420 && inLake(x, z) > 1.05) {
    const cellX = Math.floor(x / 95), cellZ = Math.floor(z / 75);
    const cellHash = detailNoise.noise(cellX * 0.37 + 11.1, cellZ * 0.41 + 5.7);
    const seamX = Math.abs((x / 95) - Math.floor(x / 95) - 0.5) > 0.47;
    const seamZ = Math.abs((z / 75) - Math.floor(z / 75) - 0.5) > 0.46;
    if (seamX || seamZ) return [0.16 + 0.05 * n2, 0.30 + 0.05 * n1, 0.12];
    const fields = [
      [0.42, 0.62, 0.24], [0.28, 0.50, 0.18], [0.72, 0.62, 0.35],
      [0.45, 0.52, 0.22], [0.55, 0.68, 0.34], [0.62, 0.58, 0.30],
      [0.33, 0.55, 0.26], [0.78, 0.70, 0.45],
    ];
    const f = fields[Math.floor(cellHash * fields.length) % fields.length];
    const m = 0.92 + 0.16 * n2;
    return [f[0] * m, f[1] * m, f[2] * m];
  }
  // Mottled meadow grass.
  return [
    0.20 + 0.14 * n1 + 0.05 * n2,
    0.40 + 0.13 * n2,
    0.15 + 0.09 * n1,
  ];
}

function buildTerrain(gl) {
  const x0 = -1350, x1 = 1350, z0 = -1750, z1 = 2150;
  const step = 27;
  const nx = Math.floor((x1 - x0) / step) + 1;
  const nz = Math.floor((z1 - z0) / step) + 1;
  const heights = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) heights[j * nx + i] = terrainHeight(x0 + i * step, z0 + j * step);
  }
  const b = new MeshBuilder();
  const idx = (i, j) => j * nx + i;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * step, z = z0 + j * step, h = heights[idx(i, j)];
      const hx = heights[idx(Math.min(i + 1, nx - 1), j)] - heights[idx(Math.max(i - 1, 0), j)];
      const hz = heights[idx(i, Math.min(j + 1, nz - 1))] - heights[idx(i, Math.max(j - 1, 0))];
      const slope = clamp(Math.hypot(hx, hz) / (2 * step), 0, 1.4);
      let ny = 1 / Math.hypot(hx / (2 * step), hz / (2 * step), 1);
      const nrm = [-(hx / (2 * step)) * ny, ny, -(hz / (2 * step)) * ny];
      const col = terrainColor(x, z, h, slope);
      b.vertex(x, h, z, nrm[0], nrm[1], nrm[2], col[0], col[1], col[2]);
    }
  }
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      b.quad(idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1));
    }
  }
  return b.build(gl);
}

// Raw position-only buffer (sky dome, water plane).
function buildPosMesh(gl, positions, indices) {
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  return { vbo, ibo, count: indices.length };
}

function buildSky(gl) {
  const pos = [], idx = [];
  const R = 3800, segs = 20, rings = 10;
  for (let j = 0; j <= rings; j++) {
    const phi = (j / rings) * Math.PI * 0.52; // from zenith down past horizon
    for (let i = 0; i <= segs; i++) {
      const th = (i / segs) * Math.PI * 2;
      pos.push(
        R * Math.sin(phi) * Math.cos(th),
        R * Math.cos(phi) - 40,
        R * Math.sin(phi) * Math.sin(th),
      );
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * (segs + 1) + i, b = a + 1, c = a + segs + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return buildPosMesh(gl, pos, idx);
}

function buildWater(gl) {
  const pos = [], idx = [];
  const gx = 26, gz = 22;
  const x0 = LAKE.cx - LAKE.rx - 30, x1 = LAKE.cx + LAKE.rx + 30;
  const z0 = LAKE.cz - LAKE.rz - 30, z1 = LAKE.cz + LAKE.rz + 30;
  for (let j = 0; j <= gz; j++) {
    for (let i = 0; i <= gx; i++) {
      pos.push(x0 + ((x1 - x0) * i) / gx, WATER_Y, z0 + ((z1 - z0) * j) / gz);
    }
  }
  for (let j = 0; j < gz; j++) {
    for (let i = 0; i < gx; i++) {
      const a = j * (gx + 1) + i, b = a + 1, c = a + gx + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  return buildPosMesh(gl, pos, idx);
}

function cloudTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  const blobs = [
    [70, 78, 52], [120, 62, 58], [175, 76, 50], [100, 88, 46], [150, 90, 44],
    [45, 90, 34], [205, 92, 36], [128, 78, 62], [85, 66, 38], [165, 64, 36],
  ];
  for (const [x, y, r] of blobs) {
    const grad = g.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.6, 'rgba(238,242,248,0.55)');
    grad.addColorStop(1, 'rgba(210,220,235,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Grey-blue shaded underside.
  const shade = g.createLinearGradient(0, 60, 0, 128);
  shade.addColorStop(0, 'rgba(120,135,160,0)');
  shade.addColorStop(1, 'rgba(120,135,160,0.35)');
  g.fillStyle = shade;
  g.fillRect(0, 0, 256, 128);
  return c;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return c;
}

function buildTrees(gl) {
  const rand = mulberry32(4242);
  const b = new MeshBuilder();
  let placed = 0, tries = 0;
  while (placed < 340 && tries < 6000) {
    tries++;
    const x = -1250 + rand() * 2500;
    const z = -1650 + rand() * 3700;
    const h = terrainHeight(x, z);
    if (h < 55 || h > 380) continue;
    if (inLake(x, z) < 1.2) continue;
    if (distToCourse(x, z) < 58) continue;
    if (Math.abs(x - RUNWAY.x) < 130 && z > RUNWAY.z0 - 120 && z < RUNWAY.z1 + 120) continue;
    const slope = Math.abs(terrainHeight(x + 6, z) - terrainHeight(x - 6, z)) / 12;
    if (slope > 0.5) continue;
    const s = 0.8 + rand() * 0.9;
    const g1 = 0.10 + rand() * 0.08, g2 = 0.24 + rand() * 0.10;
    const trunk = [0.30, 0.20, 0.13];
    const dark = [g1 * 0.8, g2 * 0.85, g1 * 0.8];
    const mid = [g1, g2, g1];
    const top = [g1 * 1.15, g2 * 1.1, g1 * 1.1];
    b.box(x, h + 1.4 * s, z, 0.7 * s, 2.8 * s, 0.7 * s, trunk, rand() * 3);
    b.cone(x, h + 2.4 * s, z, 3.6 * s, 5.2 * s, dark, 7);
    b.cone(x, h + 5.2 * s, z, 2.7 * s, 4.6 * s, mid, 7);
    b.cone(x, h + 7.8 * s, z, 1.8 * s, 4.0 * s, top, 7);
    placed++;
  }
  return b.build(gl);
}

function buildRocks(gl) {
  const rand = mulberry32(991);
  const b = new MeshBuilder();
  let placed = 0, tries = 0;
  while (placed < 140 && tries < 3000) {
    tries++;
    const x = -1250 + rand() * 2500;
    const z = -1650 + rand() * 3700;
    const h = terrainHeight(x, z);
    if (h < 45) continue;
    if (inLake(x, z) < 1.15) continue;
    if (distToCourse(x, z) < 46) continue;
    const s = 1.5 + rand() * 3.5;
    const grey = 0.36 + rand() * 0.16;
    const col = [grey, grey * 0.94, grey * 0.88];
    b.box(x, h + s * 0.32, z, s * 1.6, s * 0.9, s * 1.3, col, rand() * 6.28);
    placed++;
  }
  return b.build(gl);
}

function roadPoint(t) {
  // Polyline through start + gates, offset east by 55 m.
  const pts = [[START_POS.x + 55, START_POS.z]];
  for (const g of GATES) pts.push([g.x + 55, g.z]);
  pts.push([RUNWAY.x + 55, 1750]);
  const total = pts.length - 1;
  const ft = clamp(t, 0, 0.9999) * total;
  const i = Math.floor(ft), f = ft - i;
  const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
  return [lerp(ax, bx, f), lerp(az, bz, f)];
}

function buildRoad(gl) {
  const b = new MeshBuilder();
  const N = 90;
  const asphalt = [0.13, 0.13, 0.14];
  for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N;
    const [x0, z0] = roadPoint(t0), [x1, z1] = roadPoint(t1);
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const px = (-dz / len) * 3.6, pz = (dx / len) * 3.6;
    const y0 = terrainHeight(x0, z0) + 0.6, y1 = terrainHeight(x1, z1) + 0.6;
    b.quadCorners([x0 - px, y0, z0 - pz], [x0 + px, y0, z0 + pz], [x1 + px, y1, z1 + pz], [x1 - px, y1, z1 - pz], asphalt);
    if (i % 2 === 0) {
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, my = (y0 + y1) / 2 + 0.08;
      const qx = (dx / len) * 2.2, qz = (dz / len) * 2.2;
      const wx = (-dz / len) * 0.35, wz = (dx / len) * 0.35;
      b.quadCorners(
        [mx - qx - wx, my, mz - qz - wz], [mx - qx + wx, my, mz - qz + wz],
        [mx + qx + wx, my, mz + qz + wz], [mx + qx - wx, my, mz + qz - wz],
        [0.85, 0.78, 0.35],
      );
    }
  }
  return b.build(gl);
}

function buildRunway(gl) {
  const b = new MeshBuilder();
  const y = RUNWAY.y + 0.4;
  // Asphalt strip.
  b.quadCorners(
    [RUNWAY.x - 26, y, RUNWAY.z0], [RUNWAY.x + 26, y, RUNWAY.z0],
    [RUNWAY.x + 26, y, RUNWAY.z1], [RUNWAY.x - 26, y, RUNWAY.z1],
    [0.16, 0.16, 0.17],
  );
  // Threshold bars and centreline dashes.
  for (const zz of [RUNWAY.z0 + 14, RUNWAY.z1 - 14]) {
    for (let k = -2; k <= 2; k++) {
      const cx = RUNWAY.x + k * 9;
      b.quadCorners(
        [cx - 3, y + 0.1, zz - 8], [cx + 3, y + 0.1, zz - 8],
        [cx + 3, y + 0.1, zz + 8], [cx - 3, y + 0.1, zz + 8],
        [0.92, 0.92, 0.90],
      );
    }
  }
  for (let zz = RUNWAY.z0 + 60; zz < RUNWAY.z1 - 40; zz += 40) {
    b.quadCorners(
      [RUNWAY.x - 1.6, y + 0.1, zz], [RUNWAY.x + 1.6, y + 0.1, zz],
      [RUNWAY.x + 1.6, y + 0.1, zz + 18], [RUNWAY.x - 1.6, y + 0.1, zz + 18],
      [0.92, 0.92, 0.90],
    );
  }
  // Tower: shaft + glass cab + roof, east of the runway.
  const tx = RUNWAY.x + 72, tz = 1660;
  const ty = terrainHeight(tx, tz);
  b.box(tx, ty + 20, tz, 9, 40, 9, [0.62, 0.60, 0.56]);
  b.box(tx, ty + 43, tz, 16, 7, 16, [0.55, 0.72, 0.85]);
  b.box(tx, ty + 47.5, tz, 18, 1.6, 18, [0.25, 0.25, 0.28]);
  // Hangar block.
  b.box(RUNWAY.x - 70, ty + 7, tz + 60, 34, 14, 24, [0.45, 0.48, 0.52]);
  b.box(RUNWAY.x - 70, ty + 7, tz + 47, 20, 10, 1.5, [0.20, 0.22, 0.26]);
  return b.build(gl);
}

function buildShore(gl) {
  const b = new MeshBuilder();
  const N = 48;
  const sand = [0.78, 0.74, 0.55];
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
    const inner = 0.96, outer = 1.10;
    b.quadCorners(
      [LAKE.cx + Math.cos(a0) * LAKE.rx * inner, WATER_Y + 0.5, LAKE.cz + Math.sin(a0) * LAKE.rz * inner],
      [LAKE.cx + Math.cos(a0) * LAKE.rx * outer, WATER_Y + 0.5, LAKE.cz + Math.sin(a0) * LAKE.rz * outer],
      [LAKE.cx + Math.cos(a1) * LAKE.rx * outer, WATER_Y + 0.5, LAKE.cz + Math.sin(a1) * LAKE.rz * outer],
      [LAKE.cx + Math.cos(a1) * LAKE.rx * inner, WATER_Y + 0.5, LAKE.cz + Math.sin(a1) * LAKE.rz * inner],
      sand,
    );
  }
  return b.build(gl);
}

export const WEATHERS = [
  {
    name: 'Clear Dawn', fogColor: [0.72, 0.80, 0.90], fogNear: 700, fogFar: 3400,
    zenith: [0.36, 0.58, 0.86], horizon: [0.82, 0.88, 0.94], sunColor: [1.0, 0.88, 0.66],
    sunDir: [0.55, 0.55, 0.30], cloudAlpha: 0.85, cloudCount: 26, hudTint: 'dawn',
  },
  {
    name: 'Light Cloud', fogColor: [0.78, 0.82, 0.88], fogNear: 600, fogFar: 2900,
    zenith: [0.42, 0.60, 0.84], horizon: [0.86, 0.89, 0.92], sunColor: [1.0, 0.95, 0.80],
    sunDir: [0.45, 0.62, 0.35], cloudAlpha: 0.95, cloudCount: 34, hudTint: 'cloud',
  },
  {
    name: 'Valley Mist', fogColor: [0.82, 0.84, 0.86], fogNear: 260, fogFar: 1500,
    zenith: [0.58, 0.66, 0.74], horizon: [0.88, 0.89, 0.90], sunColor: [0.95, 0.90, 0.80],
    sunDir: [0.30, 0.70, 0.30], cloudAlpha: 0.7, cloudCount: 18, hudTint: 'mist',
  },
  {
    name: 'Golden Dusk', fogColor: [0.86, 0.70, 0.52], fogNear: 600, fogFar: 3000,
    zenith: [0.30, 0.38, 0.62], horizon: [0.98, 0.72, 0.42], sunColor: [1.0, 0.62, 0.30],
    sunDir: [0.75, 0.28, 0.20], cloudAlpha: 0.9, cloudCount: 24, hudTint: 'dusk',
  },
];

export function buildWorld(gl) {
  const rand = mulberry32(31337);
  const clouds = [];
  for (let i = 0; i < 34; i++) {
    clouds.push({
      x: -1400 + rand() * 2800,
      y: 520 + rand() * 320,
      z: -1700 + rand() * 3800,
      w: 180 + rand() * 260,
      h: 55 + rand() * 70,
      drift: 2.5 + rand() * 4,
      alpha: 0.55 + rand() * 0.35,
    });
  }
  // Small puffy white clouds low over the valley, visible in the play shot.
  for (let i = 0; i < 16; i++) {
    clouds.push({
      x: -900 + rand() * 1800,
      y: 320 + rand() * 180,
      z: -1400 + rand() * 3000,
      w: 90 + rand() * 90,
      h: 30 + rand() * 32,
      drift: 3 + rand() * 3,
      alpha: 0.75 + rand() * 0.25,
    });
  }
  const cars = [];
  const carColors = [[0.75, 0.15, 0.12], [0.12, 0.35, 0.75], [0.85, 0.80, 0.75], [0.15, 0.60, 0.25], [0.90, 0.60, 0.10], [0.45, 0.45, 0.50]];
  for (let i = 0; i < 6; i++) {
    cars.push({ t: rand(), speed: 0.004 + rand() * 0.004, color: carColors[i] });
  }
  return {
    terrain: buildTerrain(gl),
    water: buildWater(gl),
    sky: buildSky(gl),
    trees: buildTrees(gl),
    rocks: buildRocks(gl),
    road: buildRoad(gl),
    runway: buildRunway(gl),
    shore: buildShore(gl),
    clouds,
    cars,
    cloudTex: makeTextureFromCanvas(gl, cloudTexture()),
    glowTex: makeTextureFromCanvas(gl, glowTexture()),
    quad: makeQuadMesh(gl),
  };
}

export { roadPoint };
