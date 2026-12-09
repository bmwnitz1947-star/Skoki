// Demo mode: a stand-in for packfile.pak built in the browser, so the game can be played without the original
// files. Everything here is our own: hills generated from the numbers of the hill table (hills.js: in-run length
// and angle, K-point), a box-built jumper with his pose bank, skis, made-up opponents, a World Cup calendar and
// synthesised sounds. It is served through the same interface as Pak (has / get / list) and in the same file
// formats (ES models, DATA/PROFILE text, WAV), so the rest of the engine runs unchanged.
import { HILLS, QUALITY, NEAR_UNITS_PER_M, FAR_UNITS_PER_M, hillFiles, profileY, pointAtDistance } from './hills.js';

// ---------- small helpers ----------
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const hash = (str) => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const D2R = Math.PI / 180;

class Writer {
  constructor(cap = 1 << 16) { this.b = new Uint8Array(cap); this.dv = new DataView(this.b.buffer); this.p = 0; }
  need(n) {
    if (this.p + n <= this.b.length) return;
    let c = this.b.length * 2;
    while (c < this.p + n) c *= 2;
    const nb = new Uint8Array(c); nb.set(this.b); this.b = nb; this.dv = new DataView(nb.buffer);
  }
  u8(v) { this.need(1); this.b[this.p++] = v; }
  i8(v) { this.need(1); this.dv.setInt8(this.p++, v); }
  i16(v) { this.need(2); this.dv.setInt16(this.p, v, true); this.p += 2; }
  u16(v) { this.need(2); this.dv.setUint16(this.p, v, true); this.p += 2; }
  i32(v) { this.need(4); this.dv.setInt32(this.p, v, true); this.p += 4; }
  u32(v) { this.need(4); this.dv.setUint32(this.p, v >>> 0, true); this.p += 4; }
  tag(s) { for (const c of s) this.u8(c.charCodeAt(0)); }
  put(bytes) { this.need(bytes.length); this.b.set(bytes, this.p); this.p += bytes.length; }
  bytes() { return this.b.slice(0, this.p); }
}

// ---------- ES writer (the layout parseES reads; see es.js) ----------
// A mesh: { id, col: [r,g,b per vertex], groups: [{ mat, idx: [...] }], mats: [flags...], and either
// pos: [x,y,z per vertex] (static, model units) or frames: [Float32Array x,y,z per vertex] (animated) }.
// Every vertex has its own position (no sharing), so flat normals come per triangle.
const i16 = (v) => clamp(Math.round(v), -32768, 32767);
function normalsOf(p, groups, n) {
  const nrm = new Float32Array(n * 3);
  for (const g of groups) {
    for (let k = 0; k < g.idx.length; k += 3) {
      const a = g.idx[k] * 3, b = g.idx[k + 1] * 3, c = g.idx[k + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      for (const v of [a, b, c]) { nrm[v] = nx; nrm[v + 1] = ny; nrm[v + 2] = nz; }
    }
  }
  return nrm;
}
export function writeES(meshes) {
  const w = new Writer(1 << 20);
  w.tag('ES  '); w.i32(2); w.i32(0); w.i32(meshes.length);
  for (let k = 0; k < 4; k++) w.i32(0);
  for (const m of meshes) {
    const n = m.col.length / 3, anim = !!m.frames;
    const vs = new Writer(n * 16 + 8);
    for (let v = 0; v < n; v++) {
      const c = (m.col[v * 3] << 16) | (m.col[v * 3 + 1] << 8) | m.col[v * 3 + 2];
      if (anim) vs.u32((0x04 << 24) | c);
      else { vs.u32((0x01 << 24) | (i16(m.pos[v * 3]) & 0xffff)); vs.i16(i16(m.pos[v * 3 + 1])); vs.i16(i16(m.pos[v * 3 + 2])); vs.u32(c); }
    }
    vs.u32(0);
    const is = new Writer(1024);
    for (const g of m.groups) {
      for (let s = 0; s < g.idx.length; s += 3 * 60000) {
        const part = g.idx.slice(s, s + 3 * 60000);
        is.u16(g.mat); is.u16(part.length / 3);
        for (const x of part) is.u16(x);
      }
    }
    is.u16(0); is.u16(0);
    while (is.p % 4) is.u8(0);
    const frameSize = anim ? n * 12 : 0;
    let cx = 0, cy = 0, cz = 0, r = 0;
    const p0 = anim ? m.frames[0] : m.pos;
    for (let v = 0; v < n; v++) { cx += p0[v * 3] / n; cy += p0[v * 3 + 1] / n; cz += p0[v * 3 + 2] / n; }
    for (let v = 0; v < n; v++) r = Math.max(r, Math.hypot(p0[v * 3] - cx, p0[v * 3 + 1] - cy, p0[v * 3 + 2] - cz));
    w.tag('ESM ');
    for (const x of [m.id, 65536, Math.round(cx), Math.round(cy), Math.round(cz), Math.round(r), n, m.mats.length, anim ? m.frames.length : 1, frameSize, vs.p, is.p]) w.i32(x);
    w.i32(n); w.i32(0); w.i32(0); w.i32(0);
    w.put(vs.bytes());
    w.put(is.bytes());
    if (anim) {
      for (const f of m.frames) {
        const nr = normalsOf(f, m.groups, n);
        for (let v = 0; v < n; v++) {
          w.i16(i16(f[v * 3])); w.i16(0); w.i16(i16(f[v * 3 + 1])); w.i16(i16(f[v * 3 + 2]));
          w.i8(clamp(Math.round(nr[v * 3] * 64), -127, 127)); w.i8(clamp(Math.round(nr[v * 3 + 1] * 64), -127, 127)); w.i8(clamp(Math.round(nr[v * 3 + 2] * 64), -127, 127)); w.u8(0);
        }
      }
    }
    for (const flags of m.mats) { w.u32(flags); w.i32(-1); w.i32(-1); w.u32(0); }
    w.tag('esm ');
  }
  w.tag('es  ');
  return w.bytes();
}

// Triangles with per-triangle vertices, split into meshes of at most 60000 vertices.
// shade: a light direction for baked lighting (terrain), or null (lit at run time: the jumper).
class Geo {
  constructor({ scale = 1, shade = null, idBase = 0 } = {}) { this.scale = scale; this.shade = shade; this.idBase = idBase; this.chunks = []; this.newChunk(); }
  newChunk() { this.cur = { pos: [], col: [] }; this.chunks.push(this.cur); }
  tri(a, b, c, rgb) {
    if (this.cur.pos.length / 3 + 3 > 60000) this.newChunk();
    let [r, g, bl] = rgb;
    if (this.shade) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; } // terrain is two-sided: light the upper face
      const L = this.shade, d = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      const k = 0.62 + 0.42 * d;
      r *= k; g *= k; bl *= k;
    }
    const s = this.scale;
    for (const p of [a, b, c]) this.cur.pos.push(p[0] * s, p[1] * s, p[2] * s);
    for (let i = 0; i < 3; i++) this.cur.col.push(clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(bl), 0, 255));
  }
  quad(a, b, c, d, rgb) { this.tri(a, b, c, rgb); this.tri(a, c, d, rgb); }
  // Axis-aligned box from (x0,y0,z0) to (x1,y1,z1).
  box(x0, y0, z0, x1, y1, z1, rgb, top = rgb) {
    const P = (x, y, z) => [x, y, z];
    this.quad(P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1), top);
    this.quad(P(x0, y0, z0), P(x0, y0, z1), P(x1, y0, z1), P(x1, y0, z0), rgb);
    this.quad(P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0), rgb);
    this.quad(P(x0, y0, z1), P(x0, y1, z1), P(x1, y1, z1), P(x1, y0, z1), rgb);
    this.quad(P(x0, y0, z0), P(x0, y1, z0), P(x0, y1, z1), P(x0, y0, z1), rgb);
    this.quad(P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x1, y1, z0), rgb);
  }
  meshes() {
    return this.chunks.filter((c) => c.pos.length).map((c, i) => {
      const n = c.pos.length / 3;
      return { id: this.idBase + i, pos: c.pos, col: c.col, mats: [0], groups: [{ mat: 0, idx: Array.from({ length: n }, (_, k) => k) }] };
    });
  }
}

// ---------- hill profile ----------
// In-run: straight at the table's angle, a transition curve, a 6.5 m take-off table at -11 deg ending at the
// edge (x = 0). Landing hill: knoll from 3 m under the edge, steepening to the slope angle, steady to K, then
// flattening into the outrun. Half-widths: 1.6 m on the in-run, widening on the landing hill.
export function demoProfile(hill) {
  const alpha = hill.angle * D2R, gamma = 11 * D2R, table = 6.5, R1 = hill.k >= 150 ? 115 : 90;
  const inrun = [];
  // Walk back from the edge: table, curve (angle grows from gamma to alpha), straight.
  let x = 0, y = 0, s = 0;
  const step = 0.5;
  inrun.push({ x, y });
  while (s < hill.inrun) {
    let th;
    if (s < table) th = gamma;
    else th = Math.min(alpha, gamma + (s - table) / R1);
    x -= Math.cos(th) * step; y += Math.sin(th) * step; s += step;
    inrun.push({ x, y });
  }
  inrun.reverse();
  const beta = (34 + clamp((hill.k - 90) / 95, 0, 1) * 4) * D2R;
  const land = [];
  x = 0; y = -3; s = 0;
  const knollEnd = hill.k * 0.42, flatStart = hill.k * 1.05, flatLen = hill.k * 0.55, outrun = 110;
  const total = flatStart + flatLen + outrun;
  land.push({ x, y });
  while (s < total) {
    let th;
    if (s < knollEnd) th = 3 * D2R + (beta - 3 * D2R) * smooth(s / knollEnd);
    else if (s < flatStart) th = beta;
    else th = beta * (1 - smooth((s - flatStart) / flatLen));
    x += Math.cos(th) * step; y -= Math.sin(th) * step; s += step;
    land.push({ x, y });
  }
  const pts = [];
  const every = (arr, k) => arr.filter((_, i) => i % k === 0 || i === arr.length - 1);
  for (const p of every(inrun, 2)) pts.push({ x: p.x, y: p.y, w: 1.6 });
  for (const p of every(land, 2)) {
    const d = Math.hypot(p.x, p.y + 3);
    pts.push({ x: p.x, y: p.y, w: clamp(8 + p.x * 0.09, 8, 26) + (d > total - outrun ? 6 : 0) });
  }
  return pts;
}
const profileText = (pts) => pts.map((p) => `v ${p.x.toFixed(3)} ${p.y.toFixed(3)} ${p.w.toFixed(2)}`).join('\r\n') + '\r\n';

// ---------- hill scenery (near: 64 units/m, far: 16 units/m) ----------
const SNOW = [238, 243, 250], TRACK = [205, 220, 240], WOOD = [176, 84, 48], STEEL = [150, 156, 166];
const SUN = (() => { const v = [0.45, 0.8, 0.4]; const l = Math.hypot(...v); return v.map((x) => x / l); })();

function hillWorld(hill) {
  const pts = demoProfile(hill);
  const r = rng(hash(hill.stem));
  const last = pts[pts.length - 1], top = pts[0];
  const landY = (x) => (x >= 0 ? profileY(pts, x) : null);
  // Ground under and around the hill.
  const slopeBack = Math.tan((hill.angle - 12) * D2R);
  const baseY = (x) => {
    if (x >= 0) return profileY(pts, Math.min(x, last.x));
    return -3 + -x * slopeBack;
  };
  const halfW = (x) => {
    if (x < 0) return 1.6;
    let w = 8;
    for (const p of pts) if (p.x >= x) { w = p.w; break; }
    return x > last.x ? last.w : w;
  };
  const noise = (x, z) => Math.sin(x * 0.043 + z * 0.021) * 2.2 + Math.sin(x * 0.11 - z * 0.07) * 0.9 + Math.sin(z * 0.05) * 1.6;
  const ground = (x, z) => {
    const b = baseY(x), az = Math.abs(z);
    if (x < 0) {
      // The in-run stands on its tower: the ground stays below the track there.
      const under = Math.min(b, profileY(pts, Math.max(x, top.x)) - 1.2);
      const g = az < 8 ? under : under + (az - 8) * 0.18 + noise(x, z) * smooth((az - 8) / 30);
      return Math.min(g, b + (az - 8) * 0.35 + 20);
    }
    const w = halfW(x) + 3;
    if (az <= w) return b - 0.08;
    return b - 0.08 + (az - w) * 0.28 * (1 - smooth((x - last.x + 40) / 60) * 0.7) + noise(x, z) * smooth((az - w) / 25);
  };
  return { pts, r, last, top, landY, ground, halfW };
}

function nearModel(hill) {
  const W = hillWorld(hill), { pts, r, last, top, ground, halfW } = W;
  const g = new Geo({ scale: NEAR_UNITS_PER_M, shade: SUN, idBase: 0x100 });
  // Terrain grid.
  const x0 = top.x - 70, x1 = last.x + 70, zMax = 170, cell = 5;
  const nx = Math.ceil((x1 - x0) / cell), nz = Math.ceil((2 * zMax) / cell);
  const H = [];
  for (let i = 0; i <= nx; i++) { H.push([]); for (let k = 0; k <= nz; k++) H[i].push(ground(x0 + i * cell, -zMax + k * cell)); }
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      const xa = x0 + i * cell, xb = xa + cell, za = -zMax + k * cell, zb = za + cell;
      const v = (hash(`${i},${k}`) % 9) - 4, col = [SNOW[0] + v, SNOW[1] + v, SNOW[2] + v * 0.5];
      g.quad([xa, H[i][k], za], [xb, H[i + 1][k], za], [xb, H[i + 1][k + 1], zb], [xa, H[i][k + 1], zb], col);
    }
  }
  // Landing hill: a finer strip exactly on the profile, with distance lines every 10 m and the K line.
  const land = pts.filter((p) => p.x >= 0);
  for (let i = 1; i < land.length; i++) {
    const a = land[i - 1], b = land[i];
    for (let q = -2; q < 2; q++) {
      const za = (q / 2) * a.w, zb = ((q + 1) / 2) * a.w, zc = ((q + 1) / 2) * b.w, zd = (q / 2) * b.w;
      g.quad([a.x, a.y + 0.03, za], [b.x, b.y + 0.03, zd], [b.x, b.y + 0.03, zc], [a.x, a.y + 0.03, zb], SNOW);
    }
  }
  const line = (dist, col, wid = 0.25) => {
    const p = pointAtDistance(pts, dist), q = pointAtDistance(pts, dist + wid);
    g.quad([p.x, p.y + 0.06, -p.w], [q.x, q.y + 0.06, -q.w], [q.x, q.y + 0.06, q.w], [p.x, p.y + 0.06, p.w], col);
  };
  for (let d = Math.round(hill.k * 0.5 / 10) * 10; d <= hill.k * 1.25; d += 10) line(d, [70, 110, 190], 0.18);
  line(hill.k, [215, 30, 45], 0.45);
  // Side boards along the landing hill (blue / white) and fir branches marking the edge.
  for (let i = 4; i < land.length; i += 2) {
    const a = land[i - 2], b = land[i];
    if (a.x > hill.k * 1.5) break;
    const col = (i >> 1) % 2 ? [40, 90, 180] : [235, 238, 245];
    for (const sgn of [-1, 1]) g.quad([a.x, a.y, sgn * (a.w + 0.3)], [b.x, b.y, sgn * (b.w + 0.3)], [b.x, b.y + 0.9, sgn * (b.w + 0.3)], [a.x, a.y + 0.9, sgn * (a.w + 0.3)], col);
  }
  // In-run: the track (grooves), its rails and the tower under it.
  const inr = pts.filter((p) => p.x <= 0);
  for (let i = 1; i < inr.length; i++) {
    const a = inr[i - 1], b = inr[i];
    const strips = [[-1.6, -0.55, SNOW], [-0.55, -0.15, TRACK], [-0.15, 0.15, SNOW], [0.15, 0.55, TRACK], [0.55, 1.6, SNOW]];
    for (const [za, zb, col] of strips) g.quad([a.x, a.y + 0.01, za], [b.x, b.y + 0.01, za], [b.x, b.y + 0.01, zb], [a.x, a.y + 0.01, zb], col);
    for (const sgn of [-1, 1]) {
      g.quad([a.x, a.y, sgn * 1.7], [b.x, b.y, sgn * 1.7], [b.x, b.y + 0.9, sgn * 1.7], [a.x, a.y + 0.9, sgn * 1.7], WOOD);
      g.quad([a.x, a.y - 0.8, sgn * 1.75], [b.x, b.y - 0.8, sgn * 1.75], [b.x, b.y, sgn * 1.75], [a.x, a.y, sgn * 1.75], [120, 60, 40]);
    }
    g.quad([a.x, a.y - 0.8, -1.75], [b.x, b.y - 0.8, -1.75], [b.x, b.y - 0.8, 1.75], [a.x, a.y - 0.8, 1.75], [110, 70, 50]);
  }
  for (let x = top.x + 3; x < -4; x += 7) {
    const y = profileY(pts, x) - 0.8, gy = ground(x, 0) - 1;
    if (y - gy < 1) continue;
    for (const sgn of [-1, 1]) g.box(x - 0.25, gy, sgn * 1.4 - 0.25, x + 0.25, y, sgn * 1.4 + 0.25, STEEL);
    g.box(x - 0.15, gy + (y - gy) * 0.5, -1.4, x + 0.15, gy + (y - gy) * 0.5 + 0.3, 1.4, STEEL);
  }
  // Start hut at the top of the in-run.
  const ty = top.y;
  g.box(top.x - 5, ty - 1, -3, top.x + 0.5, ty + 4.5, 3, [190, 40, 50], [90, 90, 100]);
  // Judges' tower beside the landing hill, coaches' stand on the other side.
  const jx = hill.k * 0.62, jp = pointAtDistance(pts, hill.k * 0.7), jz = -(jp.w + 14), jg = ground(jx, jz) - 1;
  g.box(jx - 5, jg, jz - 4, jx + 5, jp.y + 12, jz + 4, [215, 215, 220], [120, 120, 130]);
  g.box(jx - 5.1, jp.y + 8, jz + 3.5, jx + 5.1, jp.y + 10.5, jz + 4.1, [40, 60, 90]);
  // Trees: dark green cones with trunks, kept off the hill and the outrun.
  const tree = (x, z, h) => {
    const y = ground(x, z) - 0.3, rad = h * 0.28, segs = 7;
    g.box(x - 0.2, y, z - 0.2, x + 0.2, y + h * 0.25, z + 0.2, [95, 70, 50]);
    const green = [34 + r() * 20, 85 + r() * 30, 52 + r() * 20];
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * 2 * Math.PI, a1 = ((s + 1) / segs) * 2 * Math.PI;
      g.tri([x + Math.cos(a0) * rad, y + h * 0.2, z + Math.sin(a0) * rad], [x, y + h, z], [x + Math.cos(a1) * rad, y + h * 0.2, z + Math.sin(a1) * rad], green);
    }
  };
  for (let n = 0; n < 420; n++) {
    const x = x0 + 10 + r() * (x1 - x0 - 20), side = r() < 0.5 ? -1 : 1;
    const z = side * (halfW(Math.max(0, x)) + 12 + r() * 140);
    if (x > last.x - 160 && Math.abs(z) < 75) continue; // outrun and stands
    if (x > hill.k * 0.5 && x < hill.k * 0.75 && z < 0 && z > -45) continue; // judges' tower
    tree(x, z, 7 + r() * 9);
  }
  // Spectators in the outrun: rows of colourful figures behind the barriers.
  const ox = last.x - 120;
  for (let row = 0; row < 7; row++) {
    for (let k = 0; k < 70; k++) {
      const x = ox + k * 1.4 + r() * 0.4, sgn = k % 2 ? 1 : -1, z = sgn * (last.w + 4 + row * 1.6);
      const y = ground(x, z) + row * 0.5;
      const coat = [[200, 30, 40], [240, 240, 240], [30, 70, 160], [240, 190, 40], [30, 120, 70], [200, 30, 40]][Math.floor(r() * 6)];
      g.box(x - 0.25, y, z - 0.2, x + 0.25, y + 1.3, z + 0.2, coat);
      g.box(x - 0.13, y + 1.3, z - 0.13, x + 0.13, y + 1.6, z + 0.13, [235, 200, 170]);
    }
  }
  for (const sgn of [-1, 1]) {
    const a = ox - 2, b = last.x + 4, z = sgn * (last.w + 2.5);
    g.quad([a, ground(a, z), z], [b, ground(b, z), z], [b, ground(b, z) + 1.1, z], [a, ground(a, z) + 1.1, z], [200, 30, 40]);
  }
  return writeES(g.meshes());
}

function farModel(hill) {
  const W = hillWorld(hill), { r, last } = W;
  const g = new Geo({ scale: FAR_UNITS_PER_M, shade: null, idBase: 0x200 });
  const R = 1900, cx = last.x * 0.4;
  // Sky dome with a vertical gradient.
  const hue = (hash(hill.stem) % 7) - 3;
  const sky = (t) => [clamp(205 - 135 * t + hue * 3, 0, 255), clamp(225 - 95 * t, 0, 255), clamp(245 - 45 * t, 0, 255)];
  const bands = 10, segs = 36;
  for (let b = 0; b < bands; b++) {
    const t0 = b / bands, t1 = (b + 1) / bands;
    const e0 = -0.08 + t0 * (Math.PI / 2 + 0.08), e1 = -0.08 + t1 * (Math.PI / 2 + 0.08);
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * 2 * Math.PI, a1 = ((s + 1) / segs) * 2 * Math.PI;
      const P = (e, a) => [cx + R * Math.cos(e) * Math.cos(a), last.y - 60 + R * Math.sin(e), R * Math.cos(e) * Math.sin(a)];
      g.tri(P(e0, a0), P(e0, a1), P(e1, a1), sky(t0));
      g.tri(P(e0, a0), P(e1, a1), P(e1, a0), sky(t0));
    }
  }
  // A ring of mountains: grey rock with snowy tops.
  const peaks = 48;
  const hgt = Array.from({ length: peaks }, () => 120 + r() * 380);
  for (let s = 0; s < peaks; s++) {
    const a0 = (s / peaks) * 2 * Math.PI, a1 = ((s + 1) / peaks) * 2 * Math.PI, am = (a0 + a1) / 2;
    const d = 1350 + r() * 250;
    const base = last.y - 40, h = hgt[s], h1 = hgt[(s + 1) % peaks];
    const P = (a, dd, y) => [cx + dd * Math.cos(a), y, dd * Math.sin(a)];
    const top = P(am, d - 60, base + h), snowA = P(a0, d - 30, base + h * 0.55), snowB = P(a1, d - 30, base + h1 * 0.55);
    g.tri(P(a0, d, base), top, P(a1, d, base), [120 + r() * 20, 128 + r() * 20, 140 + r() * 20]);
    g.tri(snowA, top, snowB, [240, 244, 250]);
  }
  // Snowy plain under everything.
  for (let s = 0; s < segs; s++) {
    const a0 = (s / segs) * 2 * Math.PI, a1 = ((s + 1) / segs) * 2 * Math.PI;
    const y = last.y - 1.5;
    g.tri([cx, y, 0], [cx + R * Math.cos(a1), y, R * Math.sin(a1)], [cx + R * Math.cos(a0), y, R * Math.sin(a0)], [228, 234, 244]);
  }
  return writeES(g.meshes());
}

// ---------- the jumper and his skis ----------
// Model frame: skis along +Z, up +Y, 700 units per metre (main.js SCALE), feet at y = 0. Joint angles in the
// side plane, from the vertical, positive = leaning forward (+Z). Pose bank: 218 frames, keyed like the game's
// (main.js POSE: crouch 16, take-off 24..40, flight 44, landing 64, standing 72, fall 200..216).
const UNITS = 700;
const KEYS = [
  [0, 'crouch'], [16, 'crouch'], [24, 'take0'], [40, 'take1'], [44, 'flight'], [52, 'flight'], [64, 'land'], [72, 'stand'],
  [200, 'stand0'], [208, 'fall0'], [216, 'fall1'], [217, 'fall1'],
];
// shin, thigh, torso: angle from vertical (deg, + forward); arm: direction from straight down (deg, + forward),
// spread: arms out sideways (deg); feet: telemark split (m); ski: V-angle of the skis (deg); lie: whole body
// rotated backwards (deg) for the fall.
const POSES = {
  crouch: { shin: 52, thigh: -70, torso: 82, arm: -78, spread: 8, feet: 0, ski: 0, lie: 0 },
  take0: { shin: 40, thigh: -40, torso: 70, arm: -60, spread: 10, feet: 0, ski: 0, lie: 0 },
  take1: { shin: 32, thigh: 20, torso: 58, arm: -40, spread: 12, feet: 0, ski: 8, lie: 0 },
  flight: { shin: 62, thigh: 68, torso: 72, arm: -112, spread: 14, feet: 0, ski: 17, lie: 0 },
  land: { shin: 30, thigh: -25, torso: 22, arm: 10, spread: 70, feet: 0.35, ski: 0, lie: 0 },
  stand: { shin: 6, thigh: 2, torso: 4, arm: -6, spread: 12, feet: 0, ski: 0, lie: 0 },
  stand0: { shin: 6, thigh: 2, torso: 4, arm: -6, spread: 12, feet: 0, ski: 0, lie: 0 },
  fall0: { shin: 10, thigh: -55, torso: -35, arm: 150, spread: 40, feet: 0, ski: 6, lie: 20 },
  fall1: { shin: 0, thigh: -5, torso: -10, arm: 170, spread: 60, feet: 0, ski: 10, lie: 82 },
};
function poseAt(f) {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] <= f) i++;
  const [fa, a] = KEYS[i], [fb, b] = KEYS[i + 1];
  const t = fb > fa ? smooth((f - fa) / (fb - fa)) : 0;
  const out = {};
  for (const k of Object.keys(POSES.crouch)) out[k] = POSES[a][k] + (POSES[b][k] - POSES[a][k]) * t;
  return out;
}

// Joint positions (metres) for a pose; side = -1 left, +1 right.
function skeleton(p) {
  const v = (deg, len) => [Math.sin(deg * D2R) * len, Math.cos(deg * D2R) * len]; // [z, y]
  const J = {};
  for (const side of [-1, 1]) {
    const fz = side * p.feet / 2;
    const ankle = [side * 0.12, 0.1, fz];
    const [sz, sy] = v(p.shin, 0.47);
    const knee = [side * 0.12, ankle[1] + sy, ankle[2] + sz];
    const [tz, ty] = v(p.thigh, 0.46);
    const hip = [side * 0.11, knee[1] + ty, knee[2] + tz];
    J[side] = { ankle, knee, hip };
  }
  const hip = [0, (J[-1].hip[1] + J[1].hip[1]) / 2, (J[-1].hip[2] + J[1].hip[2]) / 2];
  const [nz, ny] = v(p.torso, 0.62);
  const neck = [0, hip[1] + ny, hip[2] + nz];
  const [hz, hy] = v(p.torso * 0.85, 0.2);
  const head = [0, neck[1] + hy, neck[2] + hz];
  for (const side of [-1, 1]) {
    const sh = [side * 0.21, neck[1] - Math.cos(p.torso * D2R) * 0.05, neck[2] - Math.sin(p.torso * D2R) * 0.05];
    // Arm direction: from straight down, rotated forward by `arm` and out sideways by `spread`.
    const a = p.arm * D2R, s = p.spread * D2R;
    const dir = [side * Math.sin(s), -Math.cos(a) * Math.cos(s), Math.sin(a) * Math.cos(s)];
    const elbow = sh.map((c, i) => c + dir[i] * 0.31);
    const hand = sh.map((c, i) => c + dir[i] * 0.6);
    J[side].shoulder = sh; J[side].elbow = elbow; J[side].hand = hand;
  }
  J.hip = hip; J.neck = neck; J.head = head;
  // The fall: rotate the whole body backwards about the feet.
  if (p.lie) {
    const c = Math.cos(-p.lie * D2R), s = Math.sin(-p.lie * D2R);
    const all = [J.hip, J.neck, J.head, ...[-1, 1].flatMap((sd) => Object.values(J[sd]))];
    for (const q of all) {
      const y = q[1], z = q[2];
      q[1] = Math.max(0.08, y * c + z * s);
      q[2] = z * c - y * s;
    }
  }
  return J;
}

// An oriented box between two points: width across (x), depth (the other side).
function limb(g, a, b, w, d, col) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(...u) || 1e-6;
  u[0] /= L; u[1] /= L; u[2] /= L;
  let s = [1, 0, 0];
  const dot = s[0] * u[0];
  s = [s[0] - dot * u[0], -dot * u[1], -dot * u[2]];
  let sl = Math.hypot(...s);
  if (sl < 1e-3) { s = [0, 0, 1]; sl = 1; }
  s = s.map((x) => x / sl);
  const t = [u[1] * s[2] - u[2] * s[1], u[2] * s[0] - u[0] * s[2], u[0] * s[1] - u[1] * s[0]];
  const c = (p, i, j) => [p[0] + s[0] * i * w / 2 + t[0] * j * d / 2, p[1] + s[1] * i * w / 2 + t[1] * j * d / 2, p[2] + s[2] * i * w / 2 + t[2] * j * d / 2];
  const A = [c(a, -1, -1), c(a, 1, -1), c(a, 1, 1), c(a, -1, 1)], B = [c(b, -1, -1), c(b, 1, -1), c(b, 1, 1), c(b, -1, 1)];
  g.quad(A[0], A[3], A[2], A[1], col);
  g.quad(B[0], B[1], B[2], B[3], col);
  for (let k = 0; k < 4; k++) { const k1 = (k + 1) % 4; g.quad(A[k], A[k1], B[k1], B[k], col); }
}

const SUIT = [205, 25, 45], SUIT2 = [245, 245, 248], SKIN = [232, 196, 168], DARK = [30, 30, 36], HELMET = [245, 245, 250], GOGGLE = [255, 170, 30];
function jumperFrame(p) {
  const g = new Geo({ scale: UNITS });
  const J = skeleton(p);
  for (const side of [-1, 1]) {
    const L = J[side];
    limb(g, L.ankle, L.knee, 0.13, 0.13, side < 0 ? SUIT : SUIT2);
    limb(g, L.knee, L.hip, 0.17, 0.17, side < 0 ? SUIT : SUIT2);
    // Boot: from the heel to the toe along the ski.
    limb(g, [L.ankle[0], 0.05, L.ankle[2] - 0.12], [L.ankle[0], 0.05, L.ankle[2] + 0.2], 0.12, 0.12, DARK);
    limb(g, L.shoulder, L.elbow, 0.1, 0.1, side < 0 ? SUIT : SUIT2);
    limb(g, L.elbow, L.hand, 0.09, 0.09, side < 0 ? SUIT2 : SUIT);
    const h2 = L.hand.map((c, i) => c + (L.hand[i] - L.elbow[i]) * 0.3);
    limb(g, L.hand, h2, 0.1, 0.06, DARK);
  }
  limb(g, J.hip, J.neck, 0.36, 0.22, SUIT);
  // Bib on the chest/back.
  const mid = J.hip.map((c, i) => c + (J.neck[i] - J.hip[i]) * 0.35), up = J.hip.map((c, i) => c + (J.neck[i] - J.hip[i]) * 0.8);
  limb(g, mid, up, 0.3, 0.24, SUIT2);
  limb(g, J.neck, J.head, 0.1, 0.1, SKIN);
  const headTop = J.head.map((c, i) => c + (J.head[i] - J.neck[i]) * 1.1);
  limb(g, J.head, headTop, 0.25, 0.27, HELMET);
  // Goggles on the face side (towards +Z of the head's frame: the face looks along the skis).
  const gz = J.head.map((c, i) => c + (headTop[i] - J.head[i]) * 0.3);
  const t = (p.torso * 0.85) * D2R;
  const face = [0, -Math.sin(t) * 0.14, Math.cos(t) * 0.14];
  const g0 = gz.map((c, i) => c + face[i] * 0.85), g1 = gz.map((c, i) => c + face[i] * 1.05);
  limb(g, g0, g1, 0.21, 0.07, GOGGLE);
  const c = g.chunks[0];
  return { pos: c.pos, col: c.col };
}
function skiFrame(p) {
  const g = new Geo({ scale: UNITS });
  for (const side of [-1, 1]) {
    const fz = side * p.feet / 2;
    const yaw = side * p.ski * D2R; // tips outwards in the V
    const at = (along, up, across = 0) => [side * 0.12 + Math.sin(yaw) * along + across, 0.02 + up, fz + Math.cos(yaw) * along];
    const back = -1.0, front = 1.35, tip = 1.55;
    const w = 0.055;
    const P = (a, u, x) => at(a, u, x);
    // Top, bottom and sides of the flat part, then the bent-up tip.
    g.quad(P(back, 0.03, -w), P(back, 0.03, w), P(front, 0.03, w), P(front, 0.03, -w), [210, 30, 40]);
    g.quad(P(back, 0, -w), P(front, 0, -w), P(front, 0, w), P(back, 0, w), [40, 40, 50]);
    g.quad(P(back, 0, -w), P(back, 0.03, -w), P(front, 0.03, -w), P(front, 0, -w), [240, 240, 240]);
    g.quad(P(back, 0, w), P(front, 0, w), P(front, 0.03, w), P(back, 0.03, w), [240, 240, 240]);
    g.quad(P(front, 0.03, -w), P(front, 0.03, w), P(tip, 0.12, w), P(tip, 0.12, -w), [210, 30, 40]);
    g.quad(P(front, 0, -w), P(tip, 0.09, -w), P(tip, 0.09, w), P(front, 0, w), [40, 40, 50]);
    // Binding.
    g.box(side * 0.12 - 0.045, 0.05, fz - 0.15, side * 0.12 + 0.045, 0.09, fz + 0.15, [60, 60, 70]);
  }
  const c = g.chunks[0];
  return { pos: c.pos, col: c.col };
}
function animatedMesh(id, frameFn, poses) {
  const frames = poses.map((p) => frameFn(p));
  const n = frames[0].col.length / 3;
  return { id, col: frames[0].col, frames: frames.map((f) => Float32Array.from(f.pos)), mats: [0], groups: [{ mat: 0, idx: Array.from({ length: n }, (_, k) => k) }] };
}
function figureES(frameFn) {
  const bank = Array.from({ length: 218 }, (_, f) => poseAt(f));
  return writeES([
    animatedMesh(0x3000, frameFn, [POSES.stand, POSES.crouch]), // getting ready
    animatedMesh(0x1000, frameFn, bank), // the pose bank (clip 2 of 3, as in the game)
    animatedMesh(0x2000, frameFn, [POSES.crouch, POSES.crouch]), // in-run position
  ]);
}

// ---------- texts ----------
const COUNTRIES = [
  [1, 'POL', 'Polska'], [2, 'GER', 'Niemcy'], [3, 'AUT', 'Austria'], [4, 'NOR', 'Norwegia'], [5, 'FIN', 'Finlandia'],
  [6, 'JPN', 'Japonia'], [7, 'SLO', 'Slowenia'], [8, 'SUI', 'Szwajcaria'], [9, 'CZE', 'Czechy'], [10, 'USA', 'USA'],
  [11, 'SWE', 'Szwecja'], [12, 'ITA', 'Italia'], [13, 'FRA', 'Francja'], [14, 'CAN', 'Kanada'], [15, 'EST', 'Estonia'],
];
// Made-up jumpers (any likeness to real people is accidental).
const NAMES = {
  1: ['Tomasz Wierchowski', 'Piotr Smrekowski', 'Kamil Halny', 'Marek Gronik', 'Jakub Turbacz', 'Szymon Kościelski'],
  2: ['Lukas Bergmann', 'Felix Schanzer', 'Jonas Tannreiter', 'Max Hochwald'],
  3: ['Florian Gamsjäger', 'Stefan Almhofer', 'Daniel Kogelbach', 'Michael Steinwand'],
  4: ['Henrik Fjellstad', 'Ole Bakkevold', 'Sindre Nordlien', 'Anders Granli'],
  5: ['Eero Mäkivaara', 'Janne Kuusela', 'Ville Harjunpää'],
  6: ['Kenta Yamakawa', 'Daiki Hoshino', 'Ryo Takamine'],
  7: ['Luka Vrhovec', 'Žiga Kranjec', 'Matej Snežnik'],
  8: ['Reto Alpiger', 'Urs Bergli'],
  9: ['Jan Horák-Vrba', 'Ondřej Smrček'],
  10: ['Tyler Ridgeway', 'Cody Pinehurst'],
  11: ['Erik Lindqvarn'],
  12: ['Marco Dolomiti'],
  13: ['Hugo Vercors'],
  14: ['Liam Northcote'],
  15: ['Rasmus Kõrgemäe'],
};
// windows-1250 for the names (what parseOpponents decodes), latin-1 for the rest.
const CP1250 = { ą: 0xb9, ć: 0xe6, ę: 0xea, ł: 0xb3, ń: 0xf1, ó: 0xf3, ś: 0x9c, ź: 0x9f, ż: 0xbf, Ą: 0xa5, Ć: 0xc6, Ę: 0xca, Ł: 0xa3, Ń: 0xd1, Ó: 0xd3, Ś: 0x8c, Ź: 0x8f, Ż: 0xaf, ä: 0xe4, ö: 0xf6, ü: 0xfc, Ž: 0x8e, ž: 0x9e, č: 0xe8, ř: 0xf8, ě: 0xec, á: 0xe1, õ: 0x6f };
const enc1250 = (s) => Uint8Array.from([...s].map((c) => CP1250[c] ?? (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63)));
function opponentsText() {
  const r = rng(2002);
  const rows = [];
  let id = 1001;
  for (const [c, list] of Object.entries(NAMES)) for (const name of list) rows.push({ name, c: +c, s: r() });
  // Ranks by a hidden strength; skills follow the rank with some spread.
  rows.sort((a, b) => b.s - a.s);
  const lines = rows.map((o, i) => {
    const base = 97 - i * 1.6, sk = () => Math.round(clamp(base + (r() - 0.5) * 12, 8, 99));
    return `${id++} ${o.name} ${o.c} ${i + 1} ${168 + Math.floor(r() * 20)} ${58 + Math.floor(r() * 16)} ${sk()} ${sk()} ${sk()} ${sk()} 0 ${20 + Math.floor(r() * 10)} 13`;
  });
  return enc1250(lines.join('\r\n') + '\r\n');
}
const latin1 = (s) => Uint8Array.from([...s].map((c) => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63)));
const ORDER = ['ZAKOPANE', 'OBERSTDORF', 'GARMISCH', 'INNSBRUCK', 'BISCHOFSHOFEN', 'WILLINGEN', 'ENGELBERG', 'HAKUBA', 'SAPPORO', 'LIBEREC',
  'HARRACHOV', 'KUOPIO', 'LAHTI', 'FALUN', 'TRONDHEIM', 'LILLEHAMMER', 'OSLO', 'SALTLAKECITY', 'HAKUBA90', 'PLANICA'];

// ---------- sounds (22.05 kHz mono PCM WAV) ----------
const RATE = 22050;
function wav(samples) {
  const n = samples.length, w = new Writer(44 + n * 2);
  w.tag('RIFF'); w.u32(36 + n * 2); w.tag('WAVE'); w.tag('fmt '); w.u32(16); w.u16(1); w.u16(1); w.u32(RATE); w.u32(RATE * 2); w.u16(2); w.u16(16);
  w.tag('data'); w.u32(n * 2);
  for (let i = 0; i < n; i++) w.i16(Math.round(clamp(samples[i], -1, 1) * 32000));
  return w.bytes();
}
function synth(sec, fn, seed = 1) {
  const n = Math.round(sec * RATE), out = new Float32Array(n), r = rng(seed);
  fn(out, n, r);
  return out;
}
// One-pole filters over white noise.
function noise(n, r, lp = 0.1, hp = 0) {
  const out = new Float32Array(n);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) { const w = r() * 2 - 1; a += (w - a) * lp; b += (a - b) * hp; out[i] = a - b; }
  return out;
}
const loopFade = (x, sec = 0.15) => { const k = Math.round(sec * RATE), n = x.length; for (let i = 0; i < k; i++) { const t = i / k; x[i] *= t; x[n - 1 - i] *= t; } return x; };
function crowdNoise(sec, seed, level, rise = 0) {
  return synth(sec, (o, n, r) => {
    const v = noise(n, r, 0.25, 0.02), m = noise(n, r, 0.0008);
    for (let i = 0; i < n; i++) { const t = i / n; o[i] = v[i] * level * (2.2 + m[i] * 30) * (1 + rise * Math.sin(Math.PI * t)); }
  }, seed);
}
function addClaps(o, r, rate, level) {
  for (let i = 0; i < o.length; i++) if (r() < rate / RATE) { for (let k = 0; k < 300 && i + k < o.length; k++) o[i + k] += (r() * 2 - 1) * level * Math.exp(-k / 60); }
  return o;
}
function voices(sec, seed, f0, f1, level) {
  return synth(sec, (o, n, r) => {
    const ph = Array.from({ length: 24 }, () => r() * 6.28), det = Array.from({ length: 24 }, () => 0.85 + r() * 0.3);
    for (let i = 0; i < n; i++) {
      const t = i / n, f = f0 + (f1 - f0) * t, env = Math.sin(Math.PI * Math.min(1, t * 1.3)) ** 0.7;
      let s = 0;
      for (let k = 0; k < 24; k++) { ph[k] += (2 * Math.PI * f * det[k]) / RATE; s += Math.sin(ph[k]) + 0.4 * Math.sin(2 * ph[k]) + 0.2 * Math.sin(3 * ph[k]); }
      o[i] = (s / 24) * env * level;
    }
    const v = noise(n, r, 0.3, 0.05);
    for (let i = 0; i < n; i++) o[i] += v[i] * level * 0.8 * Math.sin(Math.PI * i / n);
  }, seed);
}
const SOUNDS = {
  'SOUND/GAME/ANFAHRT.WAV': () => synth(4, (o, n, r) => { const a = noise(n, r, 0.05), b = noise(n, r, 0.4, 0.1); for (let i = 0; i < n; i++) o[i] = (a[i] * 3 + b[i] * 0.5) * Math.min(1, i / 4000) * Math.min(1, (n - i) / 3000) * 0.9; }, 3),
  'SOUND/GAME/ABSPRUNG.WAV': () => synth(0.45, (o, n, r) => { const a = noise(n, r, 0.5, 0.2); for (let i = 0; i < n; i++) { const t = i / RATE; o[i] = a[i] * Math.exp(-t * 9) * 1.2 + Math.sin(2 * Math.PI * 90 * t) * Math.exp(-t * 18) * 0.6; } }, 4),
  'SOUND/GAME/WINDBG01.WAV': () => loopFade(synth(3, (o, n, r) => { const a = noise(n, r, 0.12, 0.02), m = noise(n, r, 0.0005); for (let i = 0; i < n; i++) o[i] = a[i] * (2.5 + m[i] * 40); }, 5)),
  'SOUND/GAME/LANDUNG.WAV': () => synth(0.6, (o, n, r) => { const a = noise(n, r, 0.3, 0.05); for (let i = 0; i < n; i++) { const t = i / RATE; o[i] = Math.sin(2 * Math.PI * 65 * t) * Math.exp(-t * 12) * 0.9 + a[i] * Math.exp(-t * 5) * 1.4; } }, 6),
  'SOUND/GAME/STURZ.WAV': () => synth(1.4, (o, n, r) => { const a = noise(n, r, 0.2, 0.02); for (let i = 0; i < n; i++) { const t = i / RATE; o[i] = a[i] * 2.2 * Math.exp(-t * 1.5) + Math.sin(2 * Math.PI * 55 * t) * (Math.exp(-t * 10) + Math.exp(-Math.max(0, t - 0.35) * 10) * (t > 0.35 ? 0.8 : 0)) * 0.8; } }, 7),
  'SOUND/GAME/A_NORM01.WAV': () => loopFade(crowdNoise(4, 8, 0.12)),
  'SOUND/GAME/A_JUBEL01.WAV': () => { const c = crowdNoise(3.5, 9, 0.35, 1.2), v = voices(3.5, 19, 330, 420, 0.25); return addClaps(c.map((x, i) => x + v[i]), rng(29), 40, 0.25); },
  'SOUND/GAME/A_BRAVO01.WAV': () => addClaps(crowdNoise(3, 10, 0.25, 0.8), rng(30), 70, 0.3),
  'SOUND/GAME/A_OH01.WAV': () => { const v = voices(1.6, 11, 300, 190, 0.45), c = crowdNoise(1.6, 12, 0.12); return v.map((x, i) => x + c[i]); },
  'SOUND/GAME/A_AW01.WAV': () => voices(1.1, 13, 240, 200, 0.35),
  'SOUND/GAME/GLOCKEN.WAV': () => synth(3, (o, n, r) => {
    for (let s = 0; s < 14; s++) {
      const at = Math.floor(r() * (n - RATE)), f = 600 + r() * 500;
      for (let k = 0; k < RATE; k++) { const t = k / RATE; o[at + k] += (Math.sin(2 * Math.PI * f * t) + 0.6 * Math.sin(2 * Math.PI * f * 1.48 * t) + 0.4 * Math.sin(2 * Math.PI * f * 2.09 * t)) * Math.exp(-t * 7) * 0.12; }
    }
  }, 14),
  'SOUND/GAME/EHRUNG.WAV': () => synth(5, (o) => {
    const notes = [[0, 0.3, 392], [0.3, 0.3, 523], [0.6, 0.3, 659], [0.9, 0.9, 784], [1.9, 0.3, 659], [2.2, 1.6, 784], [2.2, 1.6, 523], [2.2, 1.6, 392]];
    for (const [at, len, f] of notes) {
      const a = Math.floor(at * RATE), m = Math.floor(len * RATE);
      for (let k = 0; k < m && a + k < o.length; k++) {
        const t = k / RATE, env = Math.min(1, t / 0.03) * Math.min(1, (len - t) / 0.08);
        let s = 0;
        for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * f * h * t * (1 + 0.002 * Math.sin(2 * Math.PI * 5 * t))) / h;
        o[a + k] += s * env * 0.16;
      }
    }
  }),
};

// ---------- the pak stand-in ----------
export class DemoPak {
  constructor() {
    this.demo = true;
    this.cache = new Map();
    this.gen = new Map();
    for (const h of HILLS) {
      for (const q of Object.values(QUALITY)) {
        this.gen.set(`GFX/RAMPS/${h.stem}${q.near}.ES`, () => nearModel(h));
        this.gen.set(`GFX/RAMPS/${h.stem}${q.far}.ES`, () => farModel(h));
      }
      this.gen.set(hillFiles(h.stem).profile, () => latin1(profileText(demoProfile(h))));
    }
    this.gen.set('GFX/SPRINGER/SPRINGER.ES', () => figureES(jumperFrame));
    this.gen.set('GFX/SPRINGER/SKI.ES', () => figureES(skiFrame));
    this.gen.set('DATA/COMPUTERGEGNER_POL.TXT', opponentsText);
    this.gen.set('DATA/LAND.TXT', () => latin1(COUNTRIES.map((c) => c.join(';')).join('\r\n') + '\r\n'));
    this.gen.set('DATA/RAMPS.TXT', () => latin1(ORDER.map((s, i) => `${i + 1};${s}`).join('\r\n') + '\r\n'));
    for (const [name, fn] of Object.entries(SOUNDS)) this.gen.set(name, () => wav(fn()));
    this.entries = [...this.gen.keys()].map((name) => ({ name, size: 0 }));
    this.byName = new Map(this.entries.map((e) => [e.name.toUpperCase(), e]));
  }
  has(name) { return this.byName.has(name.replace(/\\/g, '/').toUpperCase()); }
  list(filter = () => true) { return this.entries.filter(filter); }
  async get(name) {
    const key = name.replace(/\\/g, '/').toUpperCase();
    const e = this.byName.get(key);
    if (!e) throw new Error('Brak pliku w trybie demo: ' + name);
    // Quality variants of one hill share the model.
    const ck = key.replace(/_(NAH3?|FERN[23]?)\.ES$/, (m, p) => (p.startsWith('NAH') ? '_NAH.ES' : '_FERN.ES'));
    if (!this.cache.has(ck)) this.cache.set(ck, this.gen.get(e.name)());
    const b = this.cache.get(ck);
    e.size = b.length;
    return b.slice();
  }
}
