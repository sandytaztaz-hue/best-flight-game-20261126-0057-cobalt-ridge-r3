// Cobalt Ridge — raw WebGL1 renderer, written from scratch (no 3D library).
// Terrain heightfield with smooth blended vertex colours, a shader lake with
// sun glint + shimmer, gradient sky dome with sun, glow-sprite rings, a
// primitive-built jet with livery, and valley life (ghost jet, helicopter,
// road cars, runway + tower). Deterministic: seed 89 everywhere.

// ---- seeded RNG + value noise ----
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(ix, iz, seed) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 974634211) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967296);
}
function smooth(t) { return t * t * (3 - 2 * t); }
export function vnoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  const u = smooth(fx), v = smooth(fz);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
export function fbm(x, z, seed, oct) {
  let s = 0, amp = 1, f = 1, tot = 0;
  for (let i = 0; i < oct; i++) {
    s += vnoise(x * f, z * f, seed + i * 101) * amp;
    tot += amp; amp *= 0.5; f *= 2.03;
  }
  return s / tot;
}

// ---- tiny mat4 helpers (column-major) ----
export function mat4Identity() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
export function mat4Mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
export function mat4Perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
export function mat4LookAt(eye, center, up) {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1];
}
export function mat4Translate(x, y, z) {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}
export function mat4RotateY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}
export function mat4RotateX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}
export function mat4RotateZ(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
export function mat4Scale(x, y, z) {
  return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
}
// Yaw-pitch-roll model matrix: yaw about Y, pitch about X, roll about Z (forward = -Z).
export function mat4Model(pos, yaw, pitch, roll) {
  return mat4Mul(mat4Translate(pos[0], pos[1], pos[2]),
    mat4Mul(mat4RotateY(yaw), mat4Mul(mat4RotateX(pitch), mat4RotateZ(roll))));
}

// ---- mesh builder: triangles with per-vertex colour, flat-ish normals ----
export class Mesh {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.idx = []; this.v = 0; }
  tri(a, b, c, color) {
    // normal from winding
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]); this.nor.push(nx, ny, nz);
      this.col.push(color[0], color[1], color[2]);
    }
    this.idx.push(this.v, this.v + 1, this.v + 2); this.v += 3;
  }
  quad(a, b, c, d, color) { this.tri(a, b, c, color); this.tri(a, c, d, color); }
  // axis-aligned box centred at c, size s, single colour (or per-face colours object)
  box(c, s, color, faceColors) {
    const x = c[0], y = c[1], z = c[2], hx = s[0] / 2, hy = s[1] / 2, hz = s[2] / 2;
    const P = [
      [x - hx, y - hy, z - hz], [x + hx, y - hy, z - hz], [x + hx, y + hy, z - hz], [x - hx, y + hy, z - hz],
      [x - hx, y - hy, z + hz], [x + hx, y - hy, z + hz], [x + hx, y + hy, z + hz], [x - hx, y + hy, z + hz],
    ];
    const F = [[4, 5, 6, 7], [1, 0, 3, 2], [0, 4, 7, 3], [5, 1, 2, 6], [7, 6, 2, 3], [0, 1, 5, 4]];
    const names = ['front', 'back', 'left', 'right', 'top', 'bottom'];
    F.forEach((f, i) => {
      const col = (faceColors && faceColors[names[i]]) || color;
      this.quad(P[f[0]], P[f[1]], P[f[2]], P[f[3]], col);
    });
  }
  // transform all vertices by a mat4 (positions + normals, no re-normalise of scale)
  xform(m) {
    for (let i = 0; i < this.pos.length; i += 3) {
      const x = this.pos[i], y = this.pos[i + 1], z = this.pos[i + 2];
      this.pos[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
      this.pos[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      this.pos[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      const nx = this.nor[i], ny = this.nor[i + 1], nz = this.nor[i + 2];
      this.nor[i] = m[0] * nx + m[4] * ny + m[8] * nz;
      this.nor[i + 1] = m[1] * nx + m[5] * ny + m[9] * nz;
      this.nor[i + 2] = m[2] * nx + m[6] * ny + m[10] * nz;
    }
    return this;
  }
  append(other) {
    const base = this.v;
    this.pos.push(...other.pos); this.nor.push(...other.nor); this.col.push(...other.col);
    for (const i of other.idx) this.idx.push(i + base);
    this.v += other.v;
    return this;
  }
}

// ---- shaders ----
const COLOR_VERT = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec3 aCol;
uniform mat4 uMVP; uniform mat4 uModel;
varying vec3 vNor; varying vec3 vCol; varying vec3 vWorld;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNor = normalize(mat3(uModel) * aNor);
  vCol = aCol;
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;
const COLOR_FRAG = `
precision mediump float;
varying vec3 vNor; varying vec3 vCol; varying vec3 vWorld;
uniform vec3 uSun; uniform vec3 uFogColor; uniform vec2 uFog; uniform float uEmissive; uniform float uAlpha;
uniform vec3 uCamPos; uniform vec3 uTint;
void main(){
  float diff = max(dot(normalize(vNor), normalize(uSun)), 0.0);
  vec3 lit = vCol * (0.42 + 0.62 * diff);
  lit = mix(lit, vCol * 1.35, uEmissive);
  lit *= uTint;
  float d = distance(vWorld, uCamPos);
  float f = smoothstep(uFog.x, uFog.y, d);
  vec3 col = mix(lit, uFogColor, f);
  gl_FragColor = vec4(col, uAlpha);
}`;
const LAKE_VERT = `
attribute vec3 aPos;
uniform mat4 uMVP;
varying vec3 vWorld;
void main(){ vec4 w = uMVP * vec4(aPos, 1.0); vWorld = aPos; gl_Position = w; }`;
const LAKE_FRAG = `
precision mediump float;
varying vec3 vWorld;
uniform vec3 uSky; uniform vec3 uDeep; uniform vec3 uSunDir; uniform vec3 uCamPos;
uniform vec3 uFogColor; uniform vec2 uFog; uniform float uTime;
void main(){
  vec2 p = vWorld.xz;
  float streak = sin(p.x * 0.11 + uTime * 0.7) * sin(p.y * 0.07 - uTime * 0.45);
  float streak2 = sin((p.x + p.y) * 0.045 + uTime * 0.3);
  vec3 col = mix(uDeep, uSky, 0.30 + 0.22 * streak + 0.10 * streak2);
  vec3 toCam = normalize(uCamPos - vWorld);
  vec3 refl = reflect(-toCam, vec3(0.0, 1.0, 0.0));
  float glint = pow(max(dot(refl, normalize(uSunDir)), 0.0), 90.0);
  col += vec3(1.0, 0.95, 0.75) * glint * 1.4;
  col += vec3(0.9, 0.95, 1.0) * 0.10 * max(streak, 0.0);
  float d = distance(vWorld, uCamPos);
  float f = smoothstep(uFog.x, uFog.y, d);
  col = mix(col, uFogColor, f);
  gl_FragColor = vec4(col, 0.96);
}`;
const SKY_VERT = `
attribute vec3 aPos;
uniform mat4 uMVP;
varying vec3 vDir;
void main(){ vDir = aPos; vec4 p = uMVP * vec4(aPos, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = `
precision mediump float;
varying vec3 vDir;
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunCol;
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.05, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(max(h, 0.0), 0.62));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunCol * (pow(s, 350.0) * 1.2 + pow(s, 18.0) * 0.28);
  gl_FragColor = vec4(col, 1.0);
}`;
const SPRITE_VERT = `
attribute vec3 aPos; attribute vec2 aUV;
uniform mat4 uMVP;
varying vec2 vUV;
void main(){ vUV = aUV; gl_Position = uMVP * vec4(aPos, 1.0); }`;
const SPRITE_FRAG = `
precision mediump float;
varying vec2 vUV;
uniform sampler2D uTex; uniform vec4 uColor; uniform float uAdd;
void main(){
  vec4 t = texture2D(uTex, vUV);
  vec3 col = uColor.rgb * t.a;
  float a = t.a * uColor.a;
  gl_FragColor = vec4(col, a);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error('shader: ' + gl.getShaderInfoLog(s));
  }
  return s;
}
function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  return p;
}
function radialTexture(gl, size, inner, outer) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner); grad.addColorStop(1, outer);
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

// ---- world definition (shared by renderer + game logic) ----
export const SEED = 89;
export const LAKE = { x: 150, z: -650, rx: 380, rz: 260, y: 2 };
export const RUNWAY = { x: 0, z: -2180, w: 64, len: 320, y: 6 };

// Course centreline x as a function of z (gentle S-curve down the valley).
export function courseX(z) {
  return 120 * Math.sin(z * 0.0016) - 60 * Math.sin(z * 0.0007 + 1.3);
}
export function terrainHeight(x, z) {
  const cx = courseX(z);
  const dx = Math.abs(x - cx);
  // valley floor: flat near the centreline, rising ridges out to the sides
  const rise = smooth(Math.min(Math.max((dx - 130) / 620, 0), 1));
  let h = rise * rise * 340 + fbm(x * 0.004, z * 0.004, SEED, 4) * (26 + rise * 150);
  // Snow Peak massif near gate 4 (kept well off the course line so the rings stay clear)
  const px = -720, pz = -1300;
  const dp = Math.hypot(x - px, z - pz);
  h += 260 * Math.exp(-(dp * dp) / (2 * 420 * 420));
  // second massif on the far side, glacier turn
  const qx = 520, qz = -1750;
  const dq = Math.hypot(x - qx, z - qz);
  h += 200 * Math.exp(-(dq * dq) / (2 * 380 * 380));
  // carve the lake bowl flat below water level
  const lx = (x - LAKE.x) / LAKE.rx, lz = (z - LAKE.z) / LAKE.rz;
  const le = lx * lx + lz * lz;
  if (le < 1.15) {
    const k = smooth(Math.min(Math.max((1.15 - le) / 0.35, 0), 1));
    h = h * (1 - k) + (-8) * k;
  }
  // runway plateau: flat core, fading out over the approach
  const rx = Math.abs(x - RUNWAY.x), rz = Math.abs(z - RUNWAY.z);
  if (rx < 110 && rz < 420) {
    const m = Math.max(rx / 110, rz / 420);
    const k = smooth(Math.min(Math.max((1 - m) / 0.25, 0), 1));
    h = h * (1 - k) + RUNWAY.y * k;
  }
  return h;
}

// The seven gates: position, name, par seconds.
export const GATES = [
  { name: 'Valley Entry', pos: [courseX(-260), 95, -260], par: 45 },
  { name: 'Lake Crossing', pos: [courseX(-700), 80, -700], par: 50 },
  { name: 'Ridge Pass', pos: [courseX(-1050), 150, -1050], par: 55 },
  { name: 'Snow Peak', pos: [-380, 320, -1300], par: 60 },
  { name: 'Glacier Turn', pos: [courseX(-1650), 190, -1650], par: 55 },
  { name: 'Airbase Approach', pos: [courseX(-1980), 120, -1980], par: 45 },
  { name: 'Runway Landing', pos: [0, 42, -2060], par: 50 },
];
export const START_POS = [courseX(120), 70, 120];

// ---- weather presets ----
export const WEATHERS = [
  { name: 'Clear Dawn', skyTop: [0.36, 0.62, 0.92], skyHor: [0.82, 0.90, 0.97], fog: [0.80, 0.88, 0.95], fogNear: 500, fogFar: 2400, sun: [0.55, 0.35, -0.75], sunCol: [1.0, 0.9, 0.7], clouds: 8, cloudA: 0.55 },
  { name: 'Light Cloud', skyTop: [0.42, 0.64, 0.88], skyHor: [0.86, 0.90, 0.94], fog: [0.84, 0.88, 0.92], fogNear: 420, fogFar: 2000, sun: [0.5, 0.45, -0.7], sunCol: [1.0, 0.95, 0.8], clouds: 16, cloudA: 0.8 },
  { name: 'Valley Mist', skyTop: [0.55, 0.65, 0.75], skyHor: [0.88, 0.90, 0.90], fog: [0.86, 0.89, 0.90], fogNear: 180, fogFar: 900, sun: [0.4, 0.3, -0.8], sunCol: [0.9, 0.85, 0.75], clouds: 6, cloudA: 0.7 },
  { name: 'Golden Dusk', skyTop: [0.30, 0.38, 0.62], skyHor: [0.98, 0.72, 0.42], fog: [0.94, 0.72, 0.50], fogNear: 450, fogFar: 2100, sun: [0.75, 0.16, -0.6], sunCol: [1.0, 0.62, 0.30], clouds: 10, cloudA: 0.65 },
];

// ---- colour helpers ----
function clamp01(v) { return Math.min(Math.max(v, 0), 1); }
function mix3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
const COL = {
  snow: [0.93, 0.94, 0.97], rock: [0.42, 0.38, 0.36], rockDark: [0.30, 0.28, 0.27],
  forest: [0.13, 0.30, 0.14], forest2: [0.18, 0.38, 0.16], meadow: [0.45, 0.62, 0.32],
  meadow2: [0.55, 0.68, 0.38], scree: [0.55, 0.52, 0.48],
};

function terrainColour(x, y, z, slope) {
  const grain = fbm(x * 0.05, z * 0.05, SEED + 7, 2) * 0.5 + 0.5; // 0..1 fine grain
  const patch = fbm(x * 0.012 + 40, z * 0.012, SEED + 21, 3) * 0.5 + 0.5;
  let c;
  if (y > 300) c = mix3(COL.scree, COL.snow, smooth((y - 300) / 90));
  else if (slope > 0.55) c = mix3(COL.rockDark, COL.rock, patch);
  else if (y > 150) c = mix3(COL.forest, COL.rock, smooth((slope - 0.3) / 0.3) * 0.7);
  else if (y > 55) c = mix3(COL.forest, COL.forest2, patch);
  else c = mix3(COL.meadow, COL.meadow2, patch);
  // gentle altitude tint + grain so no two patches are identical
  const g = 0.88 + grain * 0.24;
  return [clamp01(c[0] * g), clamp01(c[1] * g), clamp01(c[2] * g)];
}

// ---- geometry builders ----
function buildTerrain() {
  const NX = 110, NZ = 110, X0 = -1350, X1 = 1350, Z0 = -2500, Z1 = 300;
  const hs = new Float32Array((NX + 1) * (NZ + 1));
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const x = X0 + (X1 - X0) * i / NX, z = Z0 + (Z1 - Z0) * j / NZ;
    hs[j * (NX + 1) + i] = terrainHeight(x, z);
  }
  const mesh = new Mesh();
  const dx = (X1 - X0) / NX, dz = (Z1 - Z0) / NZ;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const x0 = X0 + dx * i, z0 = Z0 + dz * j;
    const h00 = hs[j * (NX + 1) + i], h10 = hs[j * (NX + 1) + i + 1];
    const h01 = hs[(j + 1) * (NX + 1) + i], h11 = hs[(j + 1) * (NX + 1) + i + 1];
    // per-vertex colours with normals from grid finite differences
    const vtx = (i, j, x, z, h) => {
      const im = Math.max(i - 1, 0), ip = Math.min(i + 1, NX);
      const jm = Math.max(j - 1, 0), jp = Math.min(j + 1, NZ);
      const hx = (hs[j * (NX + 1) + ip] - hs[j * (NX + 1) + im]) / ((ip - im) * dx);
      const hz = (hs[jp * (NX + 1) + i] - hs[jm * (NX + 1) + i]) / ((jp - jm) * dz);
      const slope = Math.hypot(hx, hz);
      const inv = 1 / Math.hypot(hx, 1, hz);
      return { p: [x, h, z], n: [-hx * inv, inv, -hz * inv], c: terrainColour(x, h, z, slope) };
    };
    const a = vtx(i, j, x0, z0, h00), b = vtx(i + 1, j, x0 + dx, z0, h10),
      c = vtx(i + 1, j + 1, x0 + dx, z0 + dz, h11), d = vtx(i, j + 1, x0, z0 + dz, h01);
    const tri = (p, q, r) => {
      for (const w of [p, q, r]) {
        mesh.pos.push(w.p[0], w.p[1], w.p[2]); mesh.nor.push(w.n[0], w.n[1], w.n[2]);
        mesh.col.push(w.c[0], w.c[1], w.c[2]);
      }
      mesh.idx.push(mesh.v, mesh.v + 1, mesh.v + 2); mesh.v += 3;
    };
    tri(a, b, c); tri(a, c, d);
  }
  return mesh;
}

function buildTorus(radius, tube, radial, tubular) {
  const m = new Mesh();
  const white = [1, 1, 1];
  for (let j = 0; j < tubular; j++) {
    for (let i = 0; i < radial; i++) {
      const u0 = j / tubular * Math.PI * 2, u1 = (j + 1) / tubular * Math.PI * 2;
      const v0 = i / radial * Math.PI * 2, v1 = (i + 1) / radial * Math.PI * 2;
      const pt = (u, v) => {
        const cx = Math.cos(u) * radius, cy = Math.sin(u) * radius;
        const nx = Math.cos(u) * Math.cos(v), ny = Math.sin(u) * Math.cos(v), nz = Math.sin(v);
        return { p: [cx + nx * tube, cy + ny * tube, nz * tube], n: [nx, ny, nz] };
      };
      const a = pt(u0, v0), b = pt(u1, v0), c = pt(u1, v1), d = pt(u0, v1);
      const tri = (p, q, r) => {
        for (const w of [p, q, r]) {
          m.pos.push(w.p[0], w.p[1], w.p[2]); m.nor.push(w.n[0], w.n[1], w.n[2]); m.col.push(...white);
        }
        m.idx.push(m.v, m.v + 1, m.v + 2); m.v += 3;
      };
      tri(a, b, c); tri(a, c, d);
    }
  }
  return m;
}

// Jet built from primitives, facing -Z. Livery: cobalt blue top, white belly,
// orange stripe, dark canopy, silver wings. Returns a Mesh in local space.
function buildJet(tint) {
  const m = new Mesh();
  const blue = tint || [0.10, 0.32, 0.72];
  const white = [0.92, 0.93, 0.95];
  const orange = [0.95, 0.48, 0.10];
  const dark = [0.08, 0.10, 0.14];
  const silver = [0.75, 0.78, 0.82];
  // fuselage: tapered diamond cross-section, 4 stations nose->tail
  const st = [
    { z: -4.6, w: 0.12, h: 0.12 }, { z: -2.6, w: 0.85, h: 0.95 }, { z: 0.6, w: 1.0, h: 1.05 },
    { z: 2.8, w: 0.8, h: 0.85 }, { z: 3.6, w: 0.55, h: 0.6 },
  ];
  for (let s = 0; s < st.length - 1; s++) {
    const A = st[s], B = st[s + 1];
    const top = (stn) => [0, stn.h, stn.z];
    const bot = (stn) => [0, -stn.h * 0.9, stn.z];
    const lef = (stn) => [-stn.w, 0, stn.z];
    const rig = (stn) => [stn.w, 0, stn.z];
    // top faces blue, bottom faces white, sides blue with orange stripe band
    m.quad(top(A), top(B), rig(B), rig(A), blue);
    m.quad(lef(A), lef(B), top(B), top(A), blue);
    m.quad(rig(A), rig(B), bot(B), bot(A), white);
    m.quad(bot(A), bot(B), lef(B), lef(A), white);
  }
  // nose cap
  m.tri([0, st[0].h, st[0].z], [-st[0].w, 0, st[0].z], [st[0].w, 0, st[0].z], orange);
  m.tri([0, -st[0].h * 0.9, st[0].z], [st[0].w, 0, st[0].z], [-st[0].w, 0, st[0].z], white);
  // orange cheatline stripes along both flanks
  const stripe = new Mesh();
  stripe.box([0, 0.05, -0.4], [0.06, 0.22, 5.4], orange);
  const sl = stripe.xform(mat4Translate(-1.0, 0, 0)); m.append(sl);
  const sr = new Mesh(); sr.box([0, 0.05, -0.4], [0.06, 0.22, 5.4], orange);
  m.append(sr.xform(mat4Translate(1.0, 0, 0)));
  // canopy: dark teardrop box on top, front half
  const can = new Mesh(); can.box([0, 0.95, -1.6], [0.9, 0.7, 2.4], dark);
  m.append(can.xform(mat4Mul(mat4Translate(0, 0, 0), mat4RotateX(-0.12))));
  // main wings: swept flat boxes
  const wing = new Mesh();
  wing.box([0, 0, 0], [1, 0.16, 1.0], silver);
  const wl = wing.xform(mat4Mul(mat4Translate(-3.4, -0.15, 1.4), mat4Mul(mat4RotateY(0.62), mat4Scale(6.4, 1, 2.6))));
  m.append(wl);
  const wr = new Mesh(); wr.box([0, 0, 0], [1, 0.16, 1.0], silver);
  m.append(wr.xform(mat4Mul(mat4Translate(3.4, -0.15, 1.4), mat4Mul(mat4RotateY(-0.62), mat4Scale(6.4, 1, 2.6)))));
  // wingtip orange caps
  const tip = new Mesh(); tip.box([0, 0, 0], [0.5, 0.2, 1.2], orange);
  m.append(tip.xform(mat4Translate(-6.6, -0.15, 2.9)));
  const tip2 = new Mesh(); tip2.box([0, 0, 0], [0.5, 0.2, 1.2], orange);
  m.append(tip2.xform(mat4Translate(6.6, -0.15, 2.9)));
  // tail fins: one vertical, two horizontal stabilisers
  const fin = new Mesh(); fin.box([0, 0, 0], [0.18, 2.2, 1.6], blue);
  m.append(fin.xform(mat4Mul(mat4Translate(0, 1.5, 3.0), mat4RotateX(0.35))));
  const stab = new Mesh(); stab.box([0, 0, 0], [1, 0.14, 1.0], silver);
  m.append(stab.xform(mat4Mul(mat4Translate(-1.9, 0.15, 3.1), mat4Mul(mat4RotateY(0.5), mat4Scale(3.6, 1, 1.8)))));
  const stab2 = new Mesh(); stab2.box([0, 0, 0], [1, 0.14, 1.0], silver);
  m.append(stab2.xform(mat4Mul(mat4Translate(1.9, 0.15, 3.1), mat4Mul(mat4RotateY(-0.5), mat4Scale(3.6, 1, 1.8)))));
  // engine nozzles
  const noz = new Mesh(); noz.box([0, 0, 0], [0.7, 0.7, 0.8], dark);
  m.append(noz.xform(mat4Translate(-0.45, 0, 3.7)));
  const noz2 = new Mesh(); noz2.box([0, 0, 0], [0.7, 0.7, 0.8], dark);
  m.append(noz2.xform(mat4Translate(0.45, 0, 3.7)));
  return m;
}

function buildHelicopter() {
  const m = new Mesh();
  const red = [0.78, 0.16, 0.12], white = [0.92, 0.92, 0.92], dark = [0.12, 0.14, 0.18];
  m.box([0, 0, 0], [2.2, 1.8, 3.4], red, { top: white });
  m.box([0, 0.4, -2.6], [0.5, 0.5, 3.2], red);
  m.box([0, 1.0, -4.0], [0.2, 1.4, 0.2], red);
  m.box([0, 0.9, -0.6], [1.6, 0.7, 1.4], dark);
  m.box([0, -1.2, 0.4], [1.8, 0.15, 2.6], dark);
  return m;
}

function buildRunway() {
  const m = new Mesh();
  const asphalt = [0.16, 0.17, 0.19], paint = [0.92, 0.92, 0.88];
  const x = RUNWAY.x, z = RUNWAY.z, w = RUNWAY.w, len = RUNWAY.len, y = RUNWAY.y + 0.4;
  // strip (flat, slight y)
  m.quad([x - w / 2, y, z - len / 2], [x + w / 2, y, z - len / 2], [x + w / 2, y, z + len / 2], [x - w / 2, y, z + len / 2], asphalt);
  // centreline dashes
  for (let dz = -len / 2 + 20; dz < len / 2 - 10; dz += 32) {
    m.quad([x - 1.2, y + 0.15, z + dz], [x + 1.2, y + 0.15, z + dz], [x + 1.2, y + 0.15, z + dz + 16], [x - 1.2, y + 0.15, z + dz + 16], paint);
  }
  // threshold stripes at both ends
  for (const ze of [z - len / 2 + 8, z + len / 2 - 14]) {
    for (let k = -3; k <= 3; k++) {
      m.quad([x + k * 8 - 2.5, y + 0.15, ze], [x + k * 8 + 2.5, y + 0.15, ze], [x + k * 8 + 2.5, y + 0.15, ze + 8], [x + k * 8 - 2.5, y + 0.15, ze + 8], paint);
    }
  }
  return m;
}

function buildRoad() {
  const m = new Mesh();
  const tar = [0.20, 0.20, 0.22], line = [0.95, 0.85, 0.3];
  // road follows the valley floor from z=200 to z=-2050, offset from the course line
  const pts = [];
  for (let z = 200; z >= -2050; z -= 50) pts.push([courseX(z) + 95, 1.2, z]);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const l = Math.hypot(dx, dz) || 1;
    const px = -dz / l * 5, pz = dx / l * 5;
    // per-corner heights so the road hugs the slope instead of floating
    const yAt = (x, z) => terrainHeight(x, z) + 0.9;
    const y00 = yAt(a[0] - px, a[2] - pz), y01 = yAt(a[0] + px, a[2] + pz);
    const y10 = yAt(b[0] - px, b[2] - pz), y11 = yAt(b[0] + px, b[2] + pz);
    const tri2 = (p, q, r) => {
      for (const w of [p, q, r]) { m.pos.push(...w.p); m.nor.push(0, 1, 0); m.col.push(...tar); }
      m.idx.push(m.v, m.v + 1, m.v + 2); m.v += 3;
    };
    const A = { p: [a[0] - px, y00, a[2] - pz] }, B = { p: [a[0] + px, y01, a[2] + pz] };
    const C = { p: [b[0] + px, y11, b[2] + pz] }, D = { p: [b[0] - px, y10, b[2] - pz] };
    tri2(A, B, C); tri2(A, C, D);
    const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2;
    const my = yAt(mx, mz) + 0.15;
    m.quad([mx - px * 0.12, my, mz - pz * 0.12], [mx + px * 0.12, my, mz + pz * 0.12],
      [mx + px * 0.12 + dx * 0.3, my, mz + pz * 0.12 + dz * 0.3], [mx - px * 0.12 + dx * 0.3, my, mz - pz * 0.12 + dz * 0.3], line);
  }
  return { mesh: m, pts };
}

function buildSkyDome() {
  const m = new Mesh();
  // big inverted sphere shell (normals unused by sky shader; colour white)
  const R = 4200, seg = 24, rings = 12;
  const white = [1, 1, 1];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < seg; i++) {
      const t0 = j / rings * Math.PI / 2, t1 = (j + 1) / rings * Math.PI / 2;
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      const pt = (t, a) => [Math.cos(a) * Math.cos(t) * R, Math.sin(t) * R, Math.sin(a) * Math.cos(t) * R];
      const A = pt(t0, a0), B = pt(t0, a1), C = pt(t1, a1), D = pt(t1, a0);
      const tri = (p, q, r) => {
        for (const w of [p, q, r]) { m.pos.push(...w); m.nor.push(0, 1, 0); m.col.push(...white); }
        m.idx.push(m.v, m.v + 1, m.v + 2); m.v += 3;
      };
      tri(A, B, C); tri(A, C, D);
    }
  }
  return m;
}

// upload a Mesh to GPU buffers
function upload(gl, mesh) {
  const vb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  const n = mesh.v;
  const data = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) {
    data[i * 9] = mesh.pos[i * 3]; data[i * 9 + 1] = mesh.pos[i * 3 + 1]; data[i * 9 + 2] = mesh.pos[i * 3 + 2];
    data[i * 9 + 3] = mesh.nor[i * 3]; data[i * 9 + 4] = mesh.nor[i * 3 + 1]; data[i * 9 + 5] = mesh.nor[i * 3 + 2];
    data[i * 9 + 6] = mesh.col[i * 3]; data[i * 9 + 7] = mesh.col[i * 3 + 1]; data[i * 9 + 8] = mesh.col[i * 3 + 2];
  }
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(mesh.idx), gl.STATIC_DRAW);
  return { vb, ib, count: mesh.idx.length };
}
function uploadSprite(gl) {
  const vb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -0.5, -0.5, 0, 0, 0, 0.5, -0.5, 0, 1, 0, 0.5, 0.5, 0, 1, 1, -0.5, 0.5, 0, 0, 1,
  ]), gl.STATIC_DRAW);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  return { vb, ib, count: 6 };
}

// ---- Renderer ----
export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL not available');
    this.gl = gl;
    this.canvas = canvas;
    gl.getExtension('OES_element_index_uint');
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.progColor = program(gl, COLOR_VERT, COLOR_FRAG);
    this.progLake = program(gl, LAKE_VERT, LAKE_FRAG);
    this.progSky = program(gl, SKY_VERT, SKY_FRAG);
    this.progSprite = program(gl, SPRITE_VERT, SPRITE_FRAG);
    // locate uniforms/attributes
    this.u = {};
    const grab = (prog, names) => {
      const o = {};
      for (const n of names) o[n] = gl.getUniformLocation(prog, n);
      return o;
    };
    this.u.color = grab(this.progColor, ['uMVP', 'uModel', 'uSun', 'uFogColor', 'uFog', 'uEmissive', 'uAlpha', 'uCamPos', 'uTint']);
    this.u.lake = grab(this.progLake, ['uMVP', 'uSky', 'uDeep', 'uSunDir', 'uCamPos', 'uFogColor', 'uFog', 'uTime']);
    this.u.sky = grab(this.progSky, ['uMVP', 'uTop', 'uHorizon', 'uSunDir', 'uSunCol']);
    this.u.sprite = grab(this.progSprite, ['uMVP', 'uTex', 'uColor', 'uAdd']);
    this.a = {
      color: { pos: gl.getAttribLocation(this.progColor, 'aPos'), nor: gl.getAttribLocation(this.progColor, 'aNor'), col: gl.getAttribLocation(this.progColor, 'aCol') },
      lake: { pos: gl.getAttribLocation(this.progLake, 'aPos') },
      sky: { pos: gl.getAttribLocation(this.progSky, 'aPos') },
      sprite: { pos: gl.getAttribLocation(this.progSprite, 'aPos'), uv: gl.getAttribLocation(this.progSprite, 'aUV') },
    };
    // textures
    this.texGlow = radialTexture(gl, 128, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
    this.texCloud = radialTexture(gl, 256, 'rgba(255,255,255,0.9)', 'rgba(255,255,255,0)');
    // meshes
    this.terrain = upload(gl, buildTerrain());
    this.skyMesh = upload(gl, buildSkyDome());
    this.ringMesh = upload(gl, buildTorus(26, 1.7, 10, 28));
    this.jetMesh = upload(gl, buildJet());
    this.ghostMesh = upload(gl, buildJet([0.15, 0.65, 0.75]));
    this.heliMesh = upload(gl, buildHelicopter());
    this.runwayMesh = upload(gl, buildRunway());
    const road = buildRoad();
    this.roadMesh = upload(gl, road.mesh);
    this.roadPts = road.pts;
    // lake: ellipse fan matching the carved bowl (not a rectangle — corners
    // would stick out over land)
    const lm = new Mesh();
    const SEG = 48;
    const white = [1, 1, 1];
    for (let i = 0; i < SEG; i++) {
      const a0 = i / SEG * Math.PI * 2, a1 = (i + 1) / SEG * Math.PI * 2;
      const c = [LAKE.x, LAKE.y, LAKE.z];
      const p0 = [LAKE.x + Math.cos(a0) * LAKE.rx, LAKE.y, LAKE.z + Math.sin(a0) * LAKE.rz];
      const p1 = [LAKE.x + Math.cos(a1) * LAKE.rx, LAKE.y, LAKE.z + Math.sin(a1) * LAKE.rz];
      for (const p of [c, p0, p1]) { lm.pos.push(...p); lm.nor.push(0, 1, 0); lm.col.push(...white); }
      lm.idx.push(lm.v, lm.v + 1, lm.v + 2); lm.v += 3;
    }
    this.lakeMesh = upload(gl, lm);
    // tower
    const tw = new Mesh();
    tw.box([52, 22, -2200], [10, 44, 10], [0.75, 0.75, 0.78]);
    tw.box([52, 48, -2200], [16, 8, 16], [0.25, 0.45, 0.7]);
    tw.box([52, 56, -2200], [1, 10, 1], [0.5, 0.5, 0.55]);
    this.towerMesh = upload(gl, tw);
    // cars
    const car = new Mesh();
    car.box([0, 0.5, 0], [1.8, 0.7, 3.6], [0.85, 0.2, 0.15]);
    car.box([0, 1.1, -0.2], [1.5, 0.6, 1.8], [0.15, 0.18, 0.22]);
    this.carMesh = upload(gl, car);
    // rotor blade
    const rot = new Mesh();
    rot.box([0, 0, 0], [9, 0.12, 0.5], [0.2, 0.2, 0.22]);
    this.rotorMesh = upload(gl, rot);
    // afterburner cone
    const ab = new Mesh();
    ab.box([0, 0, 0], [1.0, 1.0, 2.6], [1.0, 0.55, 0.15]);
    this.burnerMesh = upload(gl, ab);
    this.sprite = uploadSprite(gl);
    // clouds: fixed seeded positions
    const rnd = mulberry32(SEED + 5);
    this.clouds = [];
    for (let i = 0; i < 18; i++) {
      this.clouds.push({
        x: -1200 + rnd() * 2400, y: 260 + rnd() * 220, z: 200 - rnd() * 2600,
        s: 180 + rnd() * 260, drift: 2 + rnd() * 4,
      });
    }
    this.cars = [];
    const carCols = [[0.85, 0.2, 0.15], [0.2, 0.4, 0.85], [0.9, 0.85, 0.2], [0.9, 0.9, 0.9], [0.2, 0.7, 0.3], [0.6, 0.2, 0.7]];
    for (let i = 0; i < 6; i++) this.cars.push({ t: i / 6, dir: i % 2 ? 1 : -1, col: carCols[i] });
  }

  resize(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
    this.aspect = w / h;
  }

  _drawColor(mesh, model, view, proj, opts) {
    const gl = this.gl;
    gl.useProgram(this.progColor);
    const mvp = mat4Mul(proj, mat4Mul(view, model));
    gl.uniformMatrix4fv(this.u.color.uMVP, false, new Float32Array(mvp));
    gl.uniformMatrix4fv(this.u.color.uModel, false, new Float32Array(model));
    gl.uniform3fv(this.u.color.uSun, new Float32Array(opts.sun));
    gl.uniform3fv(this.u.color.uFogColor, new Float32Array(opts.fogColor));
    gl.uniform2f(this.u.color.uFog, opts.fogNear, opts.fogFar);
    gl.uniform1f(this.u.color.uEmissive, opts.emissive || 0);
    gl.uniform1f(this.u.color.uAlpha, opts.alpha === undefined ? 1 : opts.alpha);
    gl.uniform3fv(this.u.color.uCamPos, new Float32Array(opts.cam));
    gl.uniform3fv(this.u.color.uTint, new Float32Array(opts.tint || [1, 1, 1]));
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vb);
    gl.enableVertexAttribArray(this.a.color.pos);
    gl.enableVertexAttribArray(this.a.color.nor);
    gl.enableVertexAttribArray(this.a.color.col);
    gl.vertexAttribPointer(this.a.color.pos, 3, gl.FLOAT, false, 36, 0);
    gl.vertexAttribPointer(this.a.color.nor, 3, gl.FLOAT, false, 36, 12);
    gl.vertexAttribPointer(this.a.color.col, 3, gl.FLOAT, false, 36, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
  }

  _drawSprite(center, size, view, proj, color, additive, tex) {
    const gl = this.gl;
    // camera-facing quad: right/up from view rotation
    const rx = view[0], ry = view[4], rz = view[8];
    const ux = view[1], uy = view[5], uz = view[9];
    const hw = size / 2, hh = size / 2;
    const model = [
      rx * hw, ry * hw, rz * hw, 0,
      ux * hh, uy * hh, uz * hh, 0,
      0, 0, 0, 0,
      center[0], center[1], center[2], 1,
    ];
    // NOTE: sprite vertex buffer is (x, y, z, u, v) with x,y in [-0.5, 0.5]; the
    // model above scales by hw/hh on the right/up axes, so the quad spans size.
    const mvp = mat4Mul(proj, mat4Mul(view, model));
    gl.useProgram(this.progSprite);
    gl.uniformMatrix4fv(this.u.sprite.uMVP, false, new Float32Array(mvp));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex || this.texGlow);
    gl.uniform1i(this.u.sprite.uTex, 0);
    gl.uniform4fv(this.u.sprite.uColor, new Float32Array(color));
    gl.uniform1f(this.u.sprite.uAdd, additive ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sprite.vb);
    gl.enableVertexAttribArray(this.a.sprite.pos);
    gl.enableVertexAttribArray(this.a.sprite.uv);
    gl.vertexAttribPointer(this.a.sprite.pos, 3, gl.FLOAT, false, 20, 0);
    gl.vertexAttribPointer(this.a.sprite.uv, 2, gl.FLOAT, false, 20, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sprite.ib);
    if (additive) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  // scene: { cam:{eye,center,up}, jet:{pos,yaw,pitch,roll,visible,burner}, ghost:{...},
  //   heli:{pos,rotor}, rings:[{pos,state}], weather, time, carsT, cockpit }
  draw(scene) {
    const gl = this.gl;
    const w = WEATHERS[scene.weather];
    const cam = scene.cam;
    const view = mat4LookAt(cam.eye, cam.center, cam.up || [0, 1, 0]);
    const proj = mat4Perspective(1.05, this.aspect || 16 / 9, 0.5, 9000);
    const opts = { sun: w.sun, fogColor: w.fog, fogNear: w.fogNear, fogFar: w.fogFar, cam: cam.eye };
    gl.clearColor(w.fog[0], w.fog[1], w.fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // sky dome (depth write off, drawn first, centred on camera)
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.progSky);
    const skyModel = mat4Translate(cam.eye[0], cam.eye[1], cam.eye[2]);
    gl.uniformMatrix4fv(this.u.sky.uMVP, false, new Float32Array(mat4Mul(proj, mat4Mul(view, skyModel))));
    gl.uniform3fv(this.u.sky.uTop, new Float32Array(w.skyTop));
    gl.uniform3fv(this.u.sky.uHorizon, new Float32Array(w.skyHor));
    gl.uniform3fv(this.u.sky.uSunDir, new Float32Array(w.sun));
    gl.uniform3fv(this.u.sky.uSunCol, new Float32Array(w.sunCol));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyMesh.vb);
    gl.enableVertexAttribArray(this.a.sky.pos);
    gl.vertexAttribPointer(this.a.sky.pos, 3, gl.FLOAT, false, 36, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.skyMesh.ib);
    gl.drawElements(gl.TRIANGLES, this.skyMesh.count, gl.UNSIGNED_INT, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);

    const I = mat4Identity();
    // terrain
    this._drawColor(this.terrain, I, view, proj, opts);
    // lake
    gl.useProgram(this.progLake);
    gl.uniformMatrix4fv(this.u.lake.uMVP, false, new Float32Array(mat4Mul(proj, view)));
    gl.uniform3fv(this.u.lake.uSky, new Float32Array(w.skyHor));
    gl.uniform3fv(this.u.lake.uDeep, new Float32Array([0.05, 0.19, 0.32]));
    gl.uniform3fv(this.u.lake.uSunDir, new Float32Array(w.sun));
    gl.uniform3fv(this.u.lake.uCamPos, new Float32Array(cam.eye));
    gl.uniform3fv(this.u.lake.uFogColor, new Float32Array(w.fog));
    gl.uniform2f(this.u.lake.uFog, w.fogNear, w.fogFar);
    gl.uniform1f(this.u.lake.uTime, scene.time);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lakeMesh.vb);
    gl.enableVertexAttribArray(this.a.lake.pos);
    gl.vertexAttribPointer(this.a.lake.pos, 3, gl.FLOAT, false, 36, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.lakeMesh.ib);
    gl.drawElements(gl.TRIANGLES, this.lakeMesh.count, gl.UNSIGNED_INT, 0);
    // runway, road, tower
    this._drawColor(this.runwayMesh, I, view, proj, opts);
    this._drawColor(this.roadMesh, I, view, proj, opts);
    this._drawColor(this.towerMesh, I, view, proj, opts);

    // rings: torus + glow sprite; yellow = next, green = later, grey = passed
    for (const r of scene.rings) {
      const col = r.state === 'next' ? [1.0, 0.82, 0.10] : r.state === 'done' ? [0.45, 0.45, 0.48] : [0.25, 0.9, 0.35];
      const emissive = r.state === 'done' ? 0.05 : 0.85;
      const model = mat4Translate(r.pos[0], r.pos[1], r.pos[2]);
      // ring faces the course (torus lies in XY plane, facing +Z already)
      this._drawColor(this.ringMesh, model, view, proj, { ...opts, emissive, tint: col });
      if (r.state !== 'done') {
        const pulse = 0.75 + 0.25 * Math.sin(scene.time * 3);
        this._drawSprite(r.pos, r.state === 'next' ? 130 : 90, view, proj,
          [col[0], col[1], col[2], 0.65 * pulse], true);
      }
    }

    // jet
    if (scene.jet.visible) {
      const jm = mat4Model(scene.jet.pos, scene.jet.yaw, scene.jet.pitch, scene.jet.roll);
      this._drawColor(this.jetMesh, jm, view, proj, opts);
      if (scene.jet.burner) {
        const back = [Math.sin(scene.jet.yaw), 0, Math.cos(scene.jet.yaw)];
        const bp = [scene.jet.pos[0] + back[0] * 4.6, scene.jet.pos[1], scene.jet.pos[2] + back[2] * 4.6];
        this._drawSprite(bp, 14, view, proj, [1.0, 0.6, 0.15, 0.9], true);
      }
    }
    // ghost rival RAJAWALI (translucent)
    if (scene.ghost) {
      const gm = mat4Model(scene.ghost.pos, scene.ghost.yaw, scene.ghost.pitch, scene.ghost.roll);
      this._drawColor(this.ghostMesh, gm, view, proj, { ...opts, alpha: 0.45, emissive: 0.25 });
    }
    // rescue helicopter hovering by the lake
    if (scene.heli) {
      const hm = mat4Translate(scene.heli.pos[0], scene.heli.pos[1], scene.heli.pos[2]);
      this._drawColor(this.heliMesh, hm, view, proj, opts);
      const rm = mat4Mul(hm, mat4Mul(mat4Translate(0, 1.35, 0), mat4RotateY(scene.time * 9)));
      this._drawColor(this.rotorMesh, rm, view, proj, opts);
    }
    // moving cars on the valley road
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const tt = ((c.t + scene.time * 0.0022 * c.dir) % 1 + 1) % 1;
      const fi = tt * (this.roadPts.length - 1);
      const i0 = Math.floor(fi), i1 = Math.min(i0 + 1, this.roadPts.length - 1);
      const f = fi - i0;
      const a = this.roadPts[i0], b = this.roadPts[i1];
      const x = a[0] + (b[0] - a[0]) * f, z = a[2] + (b[2] - a[2]) * f;
      const y = Math.max(terrainHeight(x, z), 0) + 1.6;
      const yaw = Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])) + (c.dir < 0 ? Math.PI : 0);
      const cm = mat4Mul(mat4Translate(x, y, z), mat4RotateY(yaw));
      // tint the car by drawing it with the shared mesh (colour baked in); fine.
      this._drawColor(this.carMesh, cm, view, proj, opts);
    }
    // clouds (soft billboards, normal blending)
    const nClouds = w.clouds;
    for (let i = 0; i < nClouds; i++) {
      const cl = this.clouds[i];
      const cx = cl.x + scene.time * cl.drift;
      const wrapped = ((cx + 1400) % 2800 + 2800) % 2800 - 1400;
      this._drawSprite([wrapped, cl.y, cl.z], cl.s, view, proj, [1, 1, 1, w.cloudA * 0.5], false, this.texCloud);
    }
    gl.flush();
  }
}
