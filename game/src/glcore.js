// glcore.js — hand-written WebGL1 core: shader programs, mesh builder, draw.
// No library. All shaders below are original to this game.
import { mat4Identity } from './util.js';

export function createContext(canvas) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL unavailable');
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  return gl;
}

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error('shader compile: ' + gl.getShaderInfoLog(s));
  }
  return s;
}

export function createProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('program link: ' + gl.getProgramInfoLog(p));
  }
  const uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    uniforms[info.name] = gl.getUniformLocation(p, info.name);
  }
  const attribs = {};
  const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
  for (let i = 0; i < na; i++) {
    const info = gl.getActiveAttrib(p, i);
    attribs[info.name] = gl.getAttribLocation(p, info.name);
  }
  return { program: p, uniforms, attribs };
}

// Small GLSL value-noise used by the lit fragment shader for grain/streaks.
const NOISE_GLSL = `
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

export const LIT_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vWorld;
varying float vFogDepth;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNormal = mat3(uModel) * aNormal;
  vColor = aColor;
  vec4 v = uView * w;
  vFogDepth = -v.z;
  gl_Position = uProj * v;
}
`;

export const LIT_FS = `
precision mediump float;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vWorld;
varying float vFogDepth;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform vec3 uCamPos;
uniform float uFogNear;
uniform float uFogFar;
uniform float uEmissive;
uniform float uAlpha;
uniform float uShine;
uniform float uTime;
${NOISE_GLSL}
void main(){
  vec3 col = vColor;
  // Fine procedural grain: rock grain, grass mottle, snow wind-streaks.
  float grain = vnoise(vWorld.xz * 0.55 + vWorld.y * 0.37);
  float fine = vnoise(vWorld.xz * 2.6 + vWorld.y * 1.9);
  col *= 0.90 + 0.20 * grain;
  col *= 0.94 + 0.12 * fine;
  // Snow streaks: stretched noise along the wind direction on near-white faces.
  float snowiness = smoothstep(0.72, 0.92, (col.r + col.g + col.b) / 3.0);
  float streak = vnoise(vec2(vWorld.x * 0.10 + vWorld.z * 0.55, vWorld.z * 0.06));
  col *= 1.0 - snowiness * 0.10 * (1.0 - streak);
  vec3 n = normalize(vNormal);
  vec3 sun = normalize(uSunDir);
  float dif = max(dot(n, sun), 0.0);
  // Shadowed faces stay blue-grey, never black: strong ambient floor.
  vec3 lit = col * (0.62 + 0.58 * dif);
  // Sky-coloured specular for canopy / glossy paint.
  vec3 viewDir = normalize(uCamPos - vWorld);
  float spec = pow(max(dot(reflect(-sun, n), viewDir), 0.0), 26.0) * uShine;
  lit += vec3(0.75, 0.85, 1.0) * spec;
  lit += col * uEmissive;
  float f = smoothstep(uFogNear, uFogFar, vFogDepth);
  lit = mix(lit, uFogColor, f);
  gl_FragColor = vec4(lit, uAlpha);
}
`;

export const SKY_VS = `
attribute vec3 aPos;
uniform mat4 uProj;
uniform mat4 uView;
varying vec3 vDir;
void main(){
  vDir = aPos;
  vec4 v = uView * vec4(aPos, 1.0);
  gl_Position = uProj * v;
  gl_Position.z = gl_Position.w;
}
`;

export const SKY_FS = `
precision mediump float;
varying vec3 vDir;
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.08, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(max(h, 0.0), 0.55));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * (pow(s, 600.0) * 2.2 + pow(s, 24.0) * 0.28 + pow(s, 6.0) * 0.10);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const WATER_VS = `
attribute vec3 aPos;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
varying vec3 vWorld;
varying float vFogDepth;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vec4 v = uView * w;
  vFogDepth = -v.z;
  gl_Position = uProj * v;
}
`;

export const WATER_FS = `
precision mediump float;
varying vec3 vWorld;
varying float vFogDepth;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform vec3 uCamPos;
uniform float uFogNear;
uniform float uFogFar;
uniform float uTime;
${NOISE_GLSL}
void main(){
  vec3 deep = vec3(0.015, 0.16, 0.42);
  vec3 skyRef = vec3(0.30, 0.52, 0.78);
  vec3 viewDir = normalize(uCamPos - vWorld);
  float fres = pow(1.0 - max(viewDir.y, 0.0), 2.0);
  vec3 col = mix(deep, skyRef, 0.35 + 0.55 * fres);
  // Moving shimmer streaks.
  float sh = vnoise(vec2(vWorld.x * 0.12 + uTime * 0.35, vWorld.z * 0.30 - uTime * 0.22));
  float sh2 = vnoise(vec2(vWorld.x * 0.55 - uTime * 0.18, vWorld.z * 0.45 + uTime * 0.12));
  col += vec3(0.10, 0.14, 0.16) * sh * sh2;
  // Bright sun-glint streak that follows the camera.
  vec3 n = vec3(0.0, 1.0, 0.0);
  vec3 refl = reflect(-normalize(uSunDir), n);
  float glint = pow(max(dot(refl, viewDir), 0.0), 90.0);
  float lane = exp(-abs(vWorld.x - uCamPos.x) * 0.012);
  col += vec3(1.0, 0.95, 0.75) * (glint * 2.4 + lane * 0.10 * sh);
  float f = smoothstep(uFogNear, uFogFar, vFogDepth);
  col = mix(col, uFogColor, f);
  gl_FragColor = vec4(col, 0.94);
}
`;

export const TEX_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
varying vec2 vUV;
void main(){
  vUV = aUV;
  gl_Position = uProj * uView * uModel * vec4(aPos, 1.0);
}
`;

export const TEX_FS = `
precision mediump float;
varying vec2 vUV;
uniform sampler2D uTex;
uniform vec3 uTint;
uniform float uAlpha;
uniform float uAdditive;
void main(){
  vec4 t = texture2D(uTex, vUV);
  vec3 col = t.rgb * uTint;
  float a = t.a * uAlpha;
  if (uAdditive > 0.5) { gl_FragColor = vec4(col * a, a); }
  else { gl_FragColor = vec4(col, a); }
}
`;

export function makePrograms(gl) {
  return {
    lit: createProgram(gl, LIT_VS, LIT_FS),
    sky: createProgram(gl, SKY_VS, SKY_FS),
    water: createProgram(gl, WATER_VS, WATER_FS),
    tex: createProgram(gl, TEX_VS, TEX_FS),
  };
}

// --- Mesh builder: accumulate positions/normals/colors/indices, then upload.
export class MeshBuilder {
  constructor() {
    this.pos = []; this.nor = []; this.col = []; this.idx = [];
  }
  vertex(x, y, z, nx, ny, nz, r, g, b) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(r, g, b);
    return this.pos.length / 3 - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  // Quad from 4 corners with a flat normal computed from the first edge pair.
  quadCorners(p1, p2, p3, p4, color) {
    const ux = p2[0] - p1[0], uy = p2[1] - p1[1], uz = p2[2] - p1[2];
    const vx = p4[0] - p1[0], vy = p4[1] - p1[1], vz = p4[2] - p1[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const [r, g, b] = color;
    const a = this.vertex(p1[0], p1[1], p1[2], nx, ny, nz, r, g, b);
    const bb = this.vertex(p2[0], p2[1], p2[2], nx, ny, nz, r, g, b);
    const c = this.vertex(p3[0], p3[1], p3[2], nx, ny, nz, r, g, b);
    const d = this.vertex(p4[0], p4[1], p4[2], nx, ny, nz, r, g, b);
    this.quad(a, bb, c, d);
  }
  triCorners(p1, p2, p3, color) {
    const ux = p2[0] - p1[0], uy = p2[1] - p1[1], uz = p2[2] - p1[2];
    const vx = p3[0] - p1[0], vy = p3[1] - p1[1], vz = p3[2] - p1[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const [r, g, b] = color;
    const a = this.vertex(p1[0], p1[1], p1[2], nx, ny, nz, r, g, b);
    const bb = this.vertex(p2[0], p2[1], p2[2], nx, ny, nz, r, g, b);
    const c = this.vertex(p3[0], p3[1], p3[2], nx, ny, nz, r, g, b);
    this.tri(a, bb, c);
  }
  // Axis-aligned box centred at (cx,cy,cz), optionally rotated around Y.
  box(cx, cy, cz, sx, sy, sz, color, rotY = 0) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const corners = [
      [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
      [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
    ];
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const P = corners.map(([x, y, z]) => [cx + x * c + z * s, cy + y, cz - x * s + z * c]);
    this.quadCorners(P[4], P[5], P[6], P[7], color); // front +z
    this.quadCorners(P[1], P[0], P[3], P[2], color); // back -z
    this.quadCorners(P[5], P[1], P[2], P[6], color); // right +x
    this.quadCorners(P[0], P[4], P[7], P[3], color); // left -x
    this.quadCorners(P[3], P[7], P[6], P[2], color); // top +y
    this.quadCorners(P[0], P[1], P[5], P[4], color); // bottom -y
  }
  // Cone with apex at top, base circle at y=0, pointing +y. segments around.
  cone(cx, cy, cz, radius, height, color, segments = 8) {
    const apex = [cx, cy + height, cz];
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * radius, cy, cz + Math.sin(a0) * radius];
      const p1 = [cx + Math.cos(a1) * radius, cy, cz + Math.sin(a1) * radius];
      this.triCorners(apex, p1, p0, color);
    }
    // base cap (facing down, rarely seen)
    const centre = this.vertex(cx, cy, cz, 0, -1, 0, color[0], color[1], color[2]);
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
      const p0 = this.vertex(cx + Math.cos(a0) * radius, cy, cz + Math.sin(a0) * radius, 0, -1, 0, color[0], color[1], color[2]);
      const p1 = this.vertex(cx + Math.cos(a1) * radius, cy, cz + Math.sin(a1) * radius, 0, -1, 0, color[0], color[1], color[2]);
      this.tri(centre, p1, p0);
    }
  }
  // Loft: octagon rings along +z. stations: [{z, rx, ry, color}] — rx horizontal
  // radius, ry vertical radius; per-vertex colour can vary by side band via bandFn.
  loft(stations, sides, bandFn) {
    const rings = [];
    for (const st of stations) {
      const ring = [];
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const x = Math.cos(a) * st.rx, y = Math.sin(a) * st.ry;
        const col = bandFn ? bandFn(a, st) : st.color;
        const n = [Math.cos(a), Math.sin(a), 0];
        ring.push(this.vertex(x, y, st.z, n[0], n[1], n[2], col[0], col[1], col[2]));
      }
      rings.push(ring);
    }
    for (let s = 0; s < rings.length - 1; s++) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        this.quad(rings[s][i], rings[s + 1][i], rings[s + 1][j], rings[s][j]);
      }
    }
    return rings;
  }
  // Torus centred at origin in the XY plane (hole along Z). Returns nothing.
  torus(radius, tube, radialSegs, tubeSegs, color) {
    const ringIdx = [];
    for (let i = 0; i <= radialSegs; i++) {
      const u = (i / radialSegs) * Math.PI * 2;
      const row = [];
      for (let j = 0; j <= tubeSegs; j++) {
        const v = (j / tubeSegs) * Math.PI * 2;
        const cx = Math.cos(u) * radius, cy = Math.sin(u) * radius;
        const nx = Math.cos(v) * Math.cos(u), ny = Math.cos(v) * Math.sin(u), nz = Math.sin(v);
        const x = cx + nx * tube, y = cy + ny * tube, z = nz * tube;
        row.push(this.vertex(x, y, z, nx, ny, nz, color[0], color[1], color[2]));
      }
      ringIdx.push(row);
    }
    for (let i = 0; i < radialSegs; i++) {
      for (let j = 0; j < tubeSegs; j++) {
        this.quad(ringIdx[i][j], ringIdx[i + 1][j], ringIdx[i + 1][j + 1], ringIdx[i][j + 1]);
      }
    }
  }
  build(gl) {
    const mesh = {
      count: this.idx.length,
      vbo: gl.createBuffer(),
      ibo: gl.createBuffer(),
      stride: 36,
    };
    const nVerts = this.pos.length / 3;
    const verts = new Float32Array(nVerts * 9);
    for (let i = 0; i < nVerts; i++) {
      verts[i * 9] = this.pos[i * 3]; verts[i * 9 + 1] = this.pos[i * 3 + 1]; verts[i * 9 + 2] = this.pos[i * 3 + 2];
      verts[i * 9 + 3] = this.nor[i * 3]; verts[i * 9 + 4] = this.nor[i * 3 + 1]; verts[i * 9 + 5] = this.nor[i * 3 + 2];
      verts[i * 9 + 6] = this.col[i * 3]; verts[i * 9 + 7] = this.col[i * 3 + 1]; verts[i * 9 + 8] = this.col[i * 3 + 2];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(this.idx), gl.STATIC_DRAW);
    return mesh;
  }
}

// Textured quad mesh (clouds / glow sprites): positions + uvs, dynamic.
export function makeQuadMesh(gl) {
  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  return {
    vbo, ibo, count: 6,
    // verts: 4 x (x,y,z,u,v)
    update(verts) {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    },
  };
}

export function drawLitMesh(gl, prog, mesh, proj, view, model, opts) {
  gl.useProgram(prog.program);
  gl.uniformMatrix4fv(prog.uniforms.uProj, false, proj);
  gl.uniformMatrix4fv(prog.uniforms.uView, false, view);
  gl.uniformMatrix4fv(prog.uniforms.uModel, false, model);
  gl.uniform3fv(prog.uniforms.uSunDir, opts.sunDir);
  gl.uniform3fv(prog.uniforms.uFogColor, opts.fogColor);
  gl.uniform3fv(prog.uniforms.uCamPos, opts.camPos);
  gl.uniform1f(prog.uniforms.uFogNear, opts.fogNear);
  gl.uniform1f(prog.uniforms.uFogFar, opts.fogFar);
  gl.uniform1f(prog.uniforms.uEmissive, opts.emissive || 0);
  gl.uniform1f(prog.uniforms.uAlpha, opts.alpha === undefined ? 1 : opts.alpha);
  gl.uniform1f(prog.uniforms.uShine, opts.shine || 0);
  gl.uniform1f(prog.uniforms.uTime, opts.time || 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
  gl.enableVertexAttribArray(prog.attribs.aPos);
  gl.vertexAttribPointer(prog.attribs.aPos, 3, gl.FLOAT, false, 36, 0);
  gl.enableVertexAttribArray(prog.attribs.aNormal);
  gl.vertexAttribPointer(prog.attribs.aNormal, 3, gl.FLOAT, false, 36, 12);
  gl.enableVertexAttribArray(prog.attribs.aColor);
  gl.vertexAttribPointer(prog.attribs.aColor, 3, gl.FLOAT, false, 36, 24);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
  gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
}

export function drawTexQuad(gl, prog, quad, proj, view, model, tex, tint, alpha, additive) {
  gl.useProgram(prog.program);
  gl.uniformMatrix4fv(prog.uniforms.uProj, false, proj);
  gl.uniformMatrix4fv(prog.uniforms.uView, false, view);
  gl.uniformMatrix4fv(prog.uniforms.uModel, false, model);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(prog.uniforms.uTex, 0);
  gl.uniform3fv(prog.uniforms.uTint, tint);
  gl.uniform1f(prog.uniforms.uAlpha, alpha);
  gl.uniform1f(prog.uniforms.uAdditive, additive ? 1 : 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad.vbo);
  gl.enableVertexAttribArray(prog.attribs.aPos);
  gl.vertexAttribPointer(prog.attribs.aPos, 3, gl.FLOAT, false, 20, 0);
  gl.enableVertexAttribArray(prog.attribs.aUV);
  gl.vertexAttribPointer(prog.attribs.aUV, 2, gl.FLOAT, false, 20, 12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quad.ibo);
  if (additive) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE); }
  gl.drawElements(gl.TRIANGLES, quad.count, gl.UNSIGNED_SHORT, 0);
  if (additive) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
}

export function makeTextureFromCanvas(gl, canvas) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

export const IDENTITY = mat4Identity();
