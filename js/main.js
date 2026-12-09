import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Pak } from './pak.js';
import { parseES, framePositions } from './es.js';
import { Jump, score } from './jump.js';
import { Contest, parseOpponents, parseCountries } from './contest.js';
import { Sound } from './sound.js';
import { decodeBMP } from './bmp.js';
import { Cockpit, loadImage } from './cockpit.js';
import { DemoPak } from './demo.js';
import { outfitFiles, skiFiles, GEAR, gearPicture } from './outfit.js';
import { WAXES, SNOW, MOISTURE, QUALITY as WAX_QUALITY, makeWeather, weatherText, waxGlide, waxPicture } from './wax.js';
import { decodePIC } from './pic.js';
import { parseCalendar, newSeason, addResult, nextRound, overall, saveSeason, loadSeason, clearSeason } from './worldcup.js';
import { HILLS, QUALITY, NEAR_UNITS_PER_M, FAR_UNITS_PER_M, hillFiles, parseProfile, profileY, pointAtDistance, slopeAt } from './hills.js';

const $ = (s) => document.querySelector(s);
const status = (t) => { $('#status').textContent = t; };
const SCALE = 1 / 700; // model units -> metres (the jumper is about 1257 units tall when standing)
const FPS = 25;

// ---------- three.js scene ----------
const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 200);
camera.position.set(2.4, 1.4, 3.2);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.9, 0);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(3, 6, 4);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.CircleGeometry(4, 64), new THREE.MeshLambertMaterial({ color: 0xf4f7fb }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const grid = new THREE.GridHelper(8, 16, 0x9fb0c4, 0xc7d3e0);
grid.position.y = 0.001;
scene.add(grid);

function themeColors() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light' || document.documentElement.dataset.theme === 'dark';
  scene.background = new THREE.Color(dark ? 0x0b111a : 0xcfdcea);
  ground.material.color.set(dark ? 0x1b2533 : 0xf4f7fb);
}
themeColors();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themeColors);

function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas.parentElement);

// ---------- state ----------
const S = { pak: null, model: null, skis: null, clip: 0, frame: 0, playing: true, t0: performance.now(), tab: 'hills', file: null, hill: null, quality: 'normal', mode: 'model' };
window.skoki = { THREE, scene, camera, renderer, controls, S };

// ---------- ES -> three.js ----------
const texCache = new WeakMap();
function textureFor(es, index) {
  if (index < 0 || index >= es.textures.length) return null;
  let cache = texCache.get(es);
  if (!cache) texCache.set(es, (cache = []));
  if (cache[index]) return cache[index];
  const t = es.textures[index];
  const tex = new THREE.DataTexture(t.rgba, t.width, t.height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return (cache[index] = tex);
}

// Material flags (low byte): 1 = textured with the vertex UVs; 2 = reflection pass: the texture is a sphere
// map (black with soft highlights) looked up by the view-space normal and added on top. Those passes use the
// UV-less duplicate vertices (flag 0x04), so their UVs are empty.
function materialFor(es, m, unlit) {
  const map = textureFor(es, m.texture);
  let mat;
  if (unlit && (m.flags & 0xff) === 2) {
    // Flag 2 on the hills: light beams and glows (dark textures), added on top of the picture like the jumper's
    // reflection pass. Drawn opaque they turn into black walls over the landing hill (Kuopio, Lahti).
    mat = new THREE.MeshBasicMaterial({ map, vertexColors: true, side: THREE.DoubleSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  } else if (unlit) {
    // Terrain has no normals: its lighting is baked into the vertex colours (texture x vertex colour).
    mat = new THREE.MeshBasicMaterial({ map, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 });
  } else if ((m.flags & 0xff) === 2) {
    mat = new THREE.MeshMatcapMaterial({ matcap: map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -1;
  } else {
    mat = new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 });
  }
  mat.userData.flags = m.flags;
  return mat;
}

function buildMesh(es, mesh, { scale = SCALE, unlit = false } = {}) {
  const g = new THREE.BufferGeometry();
  const n = mesh.vertexCount;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2));
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) col[i] = mesh.color[i] / 255;
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const idx = [];
  const mats = mesh.materials.map((m) => materialFor(es, m, unlit));
  for (const grp of mesh.groups) {
    g.addGroup(idx.length, grp.triangles.length, grp.material);
    for (const v of grp.triangles) idx.push(v);
  }
  g.setIndex(idx);
  const obj = new THREE.Mesh(g, mats);
  obj.userData.mesh = mesh;
  obj.userData.lastFrame = -1;
  obj.userData.scale = scale;
  // Blended overlays draw after the opaque body.
  obj.renderOrder = 0;
  setFrame(obj, 0);
  return obj;
}

function setFrame(obj, frame) {
  const mesh = obj.userData.mesh;
  const f = mesh.animated ? Math.min(mesh.frameCount - 1, frame) : 0;
  if (obj.userData.lastFrame === f) return;
  obj.userData.lastFrame = f;
  // A fractional frame blends two frames (the cable car and the birds move smoothly between their 10 frames).
  let { pos, nrm, noNormals } = framePositions(mesh, Math.floor(f));
  const t = f - Math.floor(f);
  if (t > 0 && f < mesh.frameCount - 1) {
    const q = framePositions(mesh, Math.floor(f) + 1).pos;
    for (let i = 0; i < pos.length; i++) pos[i] += (q[i] - pos[i]) * t;
  }
  const P = obj.geometry.attributes.position.array, N = obj.geometry.attributes.normal.array;
  const pi = mesh.posIndex;
  const k = obj.userData.scale;
  for (let v = 0; v < mesh.vertexCount; v++) {
    const s = pi[v] * 3, d = v * 3;
    P[d] = pos[s] * k; P[d + 1] = pos[s + 1] * k; P[d + 2] = pos[s + 2] * k;
    N[d] = nrm[s]; N[d + 1] = nrm[s + 1]; N[d + 2] = nrm[s + 2];
  }
  obj.geometry.attributes.position.needsUpdate = true;
  obj.geometry.attributes.normal.needsUpdate = true;
  if (noNormals) obj.geometry.computeVertexNormals();
  obj.geometry.computeBoundingSphere();
}

// Meshes of one file are split into clips by the high bits of their id (SPRINGER.ES: 0x3000 prepare,
// 0x2000 and 0x1000 the two jump halves, each with a 3-vertex helper mesh 0x?001).
function clipsOf(es) {
  const map = new Map();
  es.meshes.forEach((m, i) => {
    const k = m.id & ~0xfff;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(i);
  });
  return [...map.entries()].map(([id, idx]) => ({ id, meshes: idx, frames: Math.max(...idx.map((i) => es.meshes[i].frameCount)) }));
}

// Names from watching the clips: the second one is a bank of poses (in-run crouch, take-off, flight,
// telemark, standing, fall) that the game will pick frame ranges from.
const JUMP_CLIPS = ['przygotowanie (poprawianie nart)', 'wybicie, lot, lądowanie, upadek', 'pozycja najazdowa'];
const CLIP_NAMES = { 'GFX/SPRINGER/SPRINGER.ES': JUMP_CLIPS, 'GFX/SPRINGER/SKI.ES': JUMP_CLIPS };

function disposeGroup(grp) {
  if (!grp) return;
  scene.remove(grp);
  grp.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose()); } });
}

async function loadModel(name) {
  showView('model');
  status('Wczytywanie ' + name + '…');
  const t0 = performance.now();
  const es = parseES(await S.pak.get(name));
  leaveHill();
  disposeGroup(S.model?.group);
  disposeGroup(S.skis?.group);
  S.skis = null;
  const group = new THREE.Group();
  const objs = es.meshes.map((m) => {
    const o = buildMesh(es, m);
    // The 3-vertex helper meshes (no texture, one triangle) mark a reference point; keep them hidden.
    o.visible = !(m.vertexCount <= 3 && m.materials.every((x) => x.texture < 0));
    o.userData.helper = !o.visible;
    group.add(o);
    return o;
  });
  scene.add(group);
  const clips = clipsOf(es);
  S.mode = 'model';
  S.model = { name, es, group, objs, clips };
  S.clip = 0; S.frame = 0; S.t0 = performance.now();
  // The jumper plays with his skis from SKI.ES (the same three clips, the ski files at double frame rate for the first two).
  const withSkis = name === 'GFX/SPRINGER/SPRINGER.ES' && S.pak.has('GFX/SPRINGER/SKI.ES');
  if (withSkis) {
    const ses = parseES(await S.pak.get('GFX/SPRINGER/SKI.ES'));
    const sgroup = new THREE.Group();
    const sobjs = ses.meshes.map((m) => { const o = buildMesh(ses, m); sgroup.add(o); return o; });
    scene.add(sgroup);
    S.skis = { es: ses, group: sgroup, objs: sobjs, clips: clipsOf(ses) };
  }
  // Clip selector
  const sel = $('#clip');
  sel.innerHTML = '';
  clips.forEach((c, i) => {
    const o = document.createElement('option');
    o.value = i;
    o.textContent = (CLIP_NAMES[name]?.[i] || `animacja ${i + 1}`) + ` (${c.frames} kl.)`;
    sel.appendChild(o);
  });
  $('#controls').hidden = false;
  $('#hillbar').hidden = true;
  sel.hidden = clips.length < 2;
  $('#skiwrap').hidden = !S.skis;
  applyClip();
  frameCamera();
  const tris = es.meshes.reduce((a, m) => a + m.groups.reduce((b, g) => b + g.triangles.length / 3, 0), 0);
  status(`${name}: ${es.meshes.length} siatek, ${tris} trójkątów, ${es.textures.length} tekstur, ${clips.length} anim. (${Math.round(performance.now() - t0)} ms)`);
  info();
  markCurrent(name);
}

function applyClip() {
  const m = S.model;
  const c = m.clips[S.clip];
  m.objs.forEach((o, i) => { o.visible = c.meshes.includes(i) && !o.userData.helper; });
  if (S.skis) {
    const sc = S.skis.clips[Math.min(S.clip, S.skis.clips.length - 1)];
    S.skis.objs.forEach((o, i) => { o.visible = sc.meshes.includes(i); });
    S.skis.group.visible = $('#skis').checked;
  }
  const scrub = $('#scrub');
  scrub.max = Math.max(0, c.frames - 1);
  $('#play').hidden = scrub.hidden = $('#frame').hidden = c.frames <= 1;
  $('#controls').hidden = c.frames <= 1 && m.clips.length < 2 && !S.skis;
  showFrame(Math.min(S.frame, c.frames - 1));
}

function showFrame(f) {
  const m = S.model;
  const c = m.clips[S.clip];
  S.frame = f;
  for (const i of c.meshes) setFrame(m.objs[i], f);
  if (S.skis) {
    const sc = S.skis.clips[Math.min(S.clip, S.skis.clips.length - 1)];
    // Same moment of the move: map the jumper's frame onto the ski clip's frame count.
    const sf = c.frames > 1 ? Math.round((f / (c.frames - 1)) * (sc.frames - 1)) : 0;
    for (const i of sc.meshes) setFrame(S.skis.objs[i], sf);
  }
  $('#scrub').value = f;
  $('#frame').textContent = `${f + 1} / ${c.frames}`;
}

function frameCamera() {
  const box = new THREE.Box3();
  for (const o of S.model.objs) if (o.visible) box.expandByObject(o);
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
  controls.target.copy(c);
  const dir = new THREE.Vector3(0.6, 0.35, 0.8).normalize();
  camera.position.copy(c).addScaledVector(dir, r / Math.tan((camera.fov * Math.PI) / 360) * 1.25);
  camera.near = r / 100; camera.far = r * 100;
  camera.updateProjectionMatrix();
  // Keep the ground under the model.
  ground.position.y = grid.position.y = Math.min(0, box.min.y) - 0.002;
}

function info() {
  const m = S.model;
  if (!m) return;
  const c = m.clips[S.clip];
  const mesh = m.es.meshes[c.meshes[0]];
  $('#info').hidden = false;
  $('#info').textContent = `${m.name.split('/').pop()} · ${mesh.vertexCount} wierzch. · ${mesh.positionCount} pozycji · ${c.frames} kl.`;
}


// ---------- hills ----------
// Near terrain (<stem>_NAH.ES, 64 units/m) and far terrain with the sky (<stem>_FERN.ES, 16 units/m) share one
// frame: x along the hill, y up, origin at the take-off edge, the same as DATA/PROFILE. Everything is in metres.
function leaveHill() {
  document.body.classList.remove('onhill');
  hillControls(false);
  if (!S.hill) return;
  closePodium();
  disposeGroup(S.hill.group);
  S.hill = null;
  J.jump = null;
  C.contest = null;
  $('#hud').hidden = true;
  $('#board').hidden = true;
  sfx?.stopAll();
  ground.visible = grid.visible = true;
  sun.visible = true;
  themeColors();
}

function buildStatic(es, scale, unlit) {
  const g = new THREE.Group();
  for (const m of es.meshes) {
    if (!m.vertexCount || !m.groups.length) continue;
    const o = buildMesh(es, m, { scale, unlit });
    o.matrixAutoUpdate = false;
    g.add(o);
  }
  return g;
}

function profileLine(pts) {
  const g = new THREE.Group();
  const line = (arr, color) => {
    const geo = new THREE.BufferGeometry().setFromPoints(arr);
    const mat = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 });
    const l = new THREE.Line(geo, mat);
    l.renderOrder = 10;
    g.add(l);
  };
  const lift = 0.15;
  line(pts.map((p) => new THREE.Vector3(p.x, p.y + lift, 0)), 0xff2a3d);
  line(pts.map((p) => new THREE.Vector3(p.x, p.y + lift, p.w)), 0xffb000);
  line(pts.map((p) => new THREE.Vector3(p.x, p.y + lift, -p.w)), 0xffb000);
  return g;
}

function markerAcross(p, color, label) {
  const g = new THREE.Group();
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p.x, p.y + 0.2, -p.w - 2), new THREE.Vector3(p.x, p.y + 0.2, p.w + 2)]);
  const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, depthTest: false }));
  l.renderOrder = 11;
  g.add(l);
  g.userData.label = label;
  return g;
}

async function buildJumperOnHill(pts) {
  if (!S.pak.has('GFX/SPRINGER/SPRINGER.ES')) return null;
  const outer = new THREE.Group();
  const inner = new THREE.Group();
  outer.add(inner);
  // Model frame of the jumper: skis along +Z, up +Y. Turn him to face down the hill (+X).
  inner.rotation.y = Math.PI / 2;
  const parts = [];
  const add = (es, clipIndex, at) => {
    const clip = clipsOf(es)[clipIndex];
    const frame = Math.round(at * (clip.frames - 1));
    for (const i of clip.meshes) {
      const m = es.meshes[i];
      if (m.vertexCount <= 3 && m.materials.every((x) => x.texture < 0)) continue;
      const o = buildMesh(es, m);
      setFrame(o, frame);
      inner.add(o);
      parts.push({ o, frames: clip.frames });
    }
  };
  const jes = parseES(await S.pak.get('GFX/SPRINGER/SPRINGER.ES'));
  outer.userData.jes = jes; // its skins are swapped per jumper (dressJumper)
  // The in-run crouch is frame 16 of the pose bank (clip 2 of 3, 218 frames; the jumper is ~0.83 m tall there).
  const CROUCH = 16 / 217;
  add(jes, 1, CROUCH);
  if (S.pak.has('GFX/SPRINGER/SKI.ES')) { const ses = parseES(await S.pak.get('GFX/SPRINGER/SKI.ES')); outer.userData.ses = ses; add(ses, 1, CROUCH); }
  // Centre the crouch sideways (the in-run clip is modelled ~0.43 m off the axis).
  const box = new THREE.Box3().setFromObject(inner);
  inner.position.z = -(box.min.z + box.max.z) / 2;
  // Start a few metres below the top of the in-run profile, standing on the track.
  const x = pts[0].x + 4;
  outer.position.set(x, profileY(pts, x) + 0.02, 0);
  outer.userData.x = x;
  outer.rotation.z = -slopeAt(pts, x);
  // Pose by frame of the jumper's pose bank (218 frames); the skis' bank has twice as many frames.
  outer.userData.pose = (f) => { for (const p of parts) setFrame(p.o, Math.round((f / 217) * (p.frames - 1))); };
  return outer;
}

async function loadHill(stem) {
  const hill = HILLS.find((h) => h.stem === stem);
  const files = hillFiles(stem, S.quality);
  showView('model');
  status(`Wczytywanie skoczni ${hill.city}…`);
  const t0 = performance.now();
  const [nearBuf, farBuf, profBuf] = await Promise.all([S.pak.get(files.near), S.pak.get(files.far), S.pak.get(files.profile)]);
  const near = parseES(nearBuf), far = parseES(farBuf);
  const pts = parseProfile(profBuf);
  leaveHill();
  disposeGroup(S.model?.group);
  disposeGroup(S.skis?.group);
  S.model = null; S.skis = null;
  S.mode = 'hill';
  const group = new THREE.Group();
  const farG = buildStatic(far, 1 / FAR_UNITS_PER_M, true);
  const nearG = buildStatic(near, 1 / NEAR_UNITS_PER_M, true);
  farG.renderOrder = -1;
  group.add(farG, nearG);
  const prof = profileLine(pts);
  const kp = pointAtDistance(pts, hill.k);
  const kMark = markerAcross(kp, 0xff2a3d, 'K');
  const overlay = new THREE.Group();
  overlay.add(prof, kMark);
  overlay.visible = $('#showprofile').checked;
  group.add(overlay);
  const jumper = await buildJumperOnHill(pts);
  if (jumper) { jumper.visible = $('#showjumper').checked; group.add(jumper); }
  group.updateMatrixWorld(true);
  scene.add(group);
  ground.visible = grid.visible = false;
  S.hill = { stem, hill, near, far, pts, kp, group, overlay, jumper, nearG, farG, jumperX: jumper?.userData.x };
  S.hill.roof = roofMap(nearG, pts);
  setWeather(makeWeather());
  addScenery(S.hill).catch((e) => console.warn('scenery', e));
  // The crowd frames (72 small BMPs) load in the background; the hill is usable at once.
  const hillNow = S.hill;
  crowdFor(near).then((cr) => { if (S.hill === hillNow) S.hill.crowd = cr; }).catch((e) => console.warn('crowd', e));
  $('#controls').hidden = true;
  $('#hillbar').hidden = false;
  document.body.classList.add('onhill');
  hillControls(true);
  touchHint();
  hillCamera('side');
  J.jump = null; J.marker = null;
  C.contest = null;
  board(false);
  $('#contestbtn').textContent = 'Zawody';
  if (jumper) resetJump();
  const tris = (es) => es.meshes.reduce((a, m) => a + m.groups.reduce((b, g) => b + g.triangles.length / 3, 0), 0);
  status(`${hill.city} – ${hill.name}, K${hill.k}: ${near.meshes.length + far.meshes.length} siatek, ${tris(near) + tris(far)} trójkątów, ${near.textures.length + far.textures.length} tekstur (${Math.round(performance.now() - t0)} ms)`);
  $('#info').hidden = false;
  const top = pts[0];
  $('#info').textContent = `${hill.city} · ${hill.country} · ${hill.name} · K${hill.k} · najazd ${hill.inrun} m, ${hill.angle}° · belka ${top.y.toFixed(1)} m nad progiem`;
  markCurrent('hill:' + stem);
}

// Some in-runs run inside a covered tower (Kuopio). Per metre of the in-run: height of the first roof above the
// track (Infinity when open), so the cameras can stay inside instead of ending up in the wall.
function roofMap(nearG, pts) {
  const ray = new THREE.Raycaster();
  ray.far = 12;
  const meshes = [];
  nearG.traverse((o) => { if (o.isMesh && !(Array.isArray(o.material) ? o.material : [o.material]).every((x) => x.blending === THREE.AdditiveBlending)) meshes.push(o); });
  const out = [];
  for (let x = Math.floor(pts[0].x); x <= 0; x++) {
    ray.set(new THREE.Vector3(x, profileY(pts, x) + 0.5, 0), new THREE.Vector3(0, 1, 0));
    const hit = ray.intersectObjects(meshes, false)[0];
    out.push(hit ? hit.distance + 0.5 : Infinity);
  }
  return { x0: Math.floor(pts[0].x), h: out };
}
const roofAt = (x) => { const r = S.hill?.roof; if (!r || x > 0) return Infinity; return r.h[Math.max(0, Math.min(r.h.length - 1, Math.round(x - r.x0)))]; };

// ---------- crowd ----------
// Textures 64..71 of every <hill>_NAH.ES are numbered templates ("1", "2", "3-3" painted over sample people):
// the game puts its crowd there at run time from GFX/PUBLIKUM/PUB<g><f>.BMP, 8 groups (g = 1..8) of
// 9 frames (f = 0..8), 256x64 on black. Our reading: template 64 + n takes group n + 1.
const crowdFrames = new Map();
async function crowdGroup(g) {
  if (crowdFrames.has(g)) return crowdFrames.get(g);
  const p = (async () => {
    const names = [];
    for (let f = 0; f <= 8; f++) { const n = `GFX/PUBLIKUM/PUB${g}${f}.BMP`; if (!S.pak.has(n)) break; names.push(n); }
    const frames = await Promise.all(names.map(async (n) => decodeBMP(await S.pak.get(n), { keyBlack: 14 })));
    // Frame 0 of groups 2..8 is all magenta (an empty slot); keep only frames with people in them.
    // (they hold one or two stray white pixels, so count: at least 50 visible pixels).
    return frames.filter((f) => { let n = 0; for (let i = 3; i < f.rgba.length; i += 4) if (f.rgba[i]) n++; return n >= 50; });
  })();
  crowdFrames.set(g, p);
  return p;
}

async function crowdFor(es) {
  const slots = [];
  const idx = es.textures.map((t, i) => i).filter((i) => { const t = es.textures[i]; return t.id >= 64 && t.id <= 71 && t.width === 256 && t.height === 64; });
  await Promise.all(idx.map(async (i) => {
    const frames = await crowdGroup(es.textures[i].id - 63);
    if (frames.length) slots.push({ tex: textureFor(es, i), frames, phase: Math.floor(Math.random() * frames.length), f: -1 });
  }));
  const C2 = { slots, t: 0, cheer: 0 };
  crowdTick(C2, 0);
  return C2;
}

// Frames advance slowly while waiting and fast for a few seconds after a long jump.
function crowdTick(cr, dt) {
  if (!cr) return;
  cr.cheer = Math.max(0, cr.cheer - dt);
  cr.t += dt * (cr.cheer > 0 ? 10 : 2.5);
  for (const s of cr.slots) {
    const n = s.frames.length;
    // Waiting: rock between the first frames; cheering: the whole cycle.
    const f = cr.cheer > 0 ? Math.floor(cr.t + s.phase) % n : Math.floor(cr.t + s.phase) % Math.min(3, n);
    if (f === s.f) continue;
    s.f = f;
    const fr = s.frames[f];
    s.tex.image = { data: fr.rgba, width: fr.width, height: fr.height };
    s.tex.needsUpdate = true;
  }
}
window.skoki.crowdTick = crowdTick;

// Camera presets in metres around the hill frame.
function hillCamera(kind) {
  const h = S.hill;
  if (!h) return;
  if (J.jump && J.jump.phase !== 'gate' && J.jump.phase !== 'done') return;
  const { pts, kp } = h;
  const top = pts[0];
  const end = pts[pts.length - 1];
  camera.near = 0.5; camera.far = 6000;
  camera.updateProjectionMatrix();
  const at = (x, up = 0) => new THREE.Vector3(x, profileY(pts, x) + up, 0);
  let pos, tgt;
  if (kind === 'top') {
    // Behind the start gate, looking down the in-run.
    const j = S.hill.jumperX ?? top.x + 4;
    pos = at(j - 5, 3); tgt = at(j + 30, -1.5);
    const roof = Math.min(roofAt(j - 5), roofAt(j), roofAt(j + 3));
    if (roof < 8) { pos = at(j - 1.5, Math.min(1.8, roof * 0.6)); tgt = at(j + 20, Math.min(1.8, roof * 0.6) - 1); }
  } else if (kind === 'edge') {
    // Just above and behind the take-off edge, looking down the landing hill.
    pos = at(-12, 4); tgt = at(kp.x * 0.6, -6);
  } else if (kind === 'k') {
    // Above the landing area around the K-point.
    pos = at(kp.x - 35, 22); tgt = at(kp.x + 5);
  } else {
    // From the outrun looking back up the whole hill, as the TV picture at the bottom.
    pos = at(end.x, 32); tgt = new THREE.Vector3(kp.x + 55, end.y + 22, 0);
  }
  camera.position.copy(pos);
  controls.target.copy(tgt);
  controls.update();
}

$('#showprofile').onchange = () => { if (S.hill) S.hill.overlay.visible = $('#showprofile').checked; };
$('#showjumper').onchange = () => { if (S.hill?.jumper) S.hill.jumper.visible = $('#showjumper').checked; };
for (const b of document.querySelectorAll('#hillbar [data-cam]')) b.onclick = () => hillCamera(b.dataset.cam);
$('#quality').onchange = () => { S.quality = $('#quality').value; if (S.hill) loadHill(S.hill.stem).catch(fail); };



// ---------- competition ----------
// Opponents and countries come from the player's own pak at run time (DATA/COMPUTERGEGNER.TXT, which ski2002.exe loads, and DATA/LAND.TXT).
const C = { contest: null, opponents: null, countries: null, seed: null };

// ---------- the player's profile (per browser) ----------
const P = (() => { try { return JSON.parse(localStorage.getItem('skoki2002.player') || '{}'); } catch { return {}; } })();
function playerLabel() { $('#playerbtn').textContent = `Gracz: ${P.name || 'Ty'}`; }
playerLabel();
$('#playerbtn').onclick = async () => {
  await loadOpponents().catch(() => {});
  const sel = $('#pcountry');
  sel.innerHTML = '';
  const list = [...(C.countries || new Map()).entries()].sort((a, b) => a[1].code.localeCompare(b[1].code));
  const pol = list.find(([, c]) => c.code === 'POL')?.[0];
  for (const [n, c] of list) { const o = document.createElement('option'); o.value = n; o.textContent = `${c.code} – ${c.name}`; sel.appendChild(o); }
  sel.value = String(P.country ?? pol ?? '');
  $('#pname').value = P.name || '';
  const look = playerLook();
  const fill = (id, n, v) => { const s = $(id); s.innerHTML = ''; for (let i = 0; i < n; i++) { const o = document.createElement('option'); o.value = i; o.textContent = i + 1; s.appendChild(o); } s.value = String(v ?? 0); };
  fill('#psuit', 30, look.arms); fill('#phelmet', 30, look.helmet); fill('#pface', 20, look.face);
  G.pick = { goggles: 0, gloves: 0, boots: 0, skis: 0, ...(P.gear || {}) };
  gearPickers();
  $('#playerdlg').showModal();
};

// Equipment pickers: the shop's own pictures (GFX/MENU/SHOPGRAPHIC), arrows step through them.
const G = { pick: null, pics: new Map() };
function gearPic(kind, n) {
  const f = gearPicture(kind, n);
  if (!G.pics.has(f)) G.pics.set(f, S.pak?.has(f) ? S.pak.get(f).then((b) => decodePIC(b)).catch(() => null) : Promise.resolve(null));
  return G.pics.get(f);
}
function gearPickers() {
  const box = $('#pgear');
  box.innerHTML = '';
  for (const [kind, g] of Object.entries(GEAR)) {
    const row = document.createElement('div');
    row.className = 'gearpick';
    row.dataset.kind = kind;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const lab = document.createElement('span');
    const btn = (t, d, title) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.title = title; b.onclick = () => { G.pick[kind] = (G.pick[kind] + d + g.count + 1) % (g.count + 1); draw(); }; return b; };
    const draw = async () => {
      const n = G.pick[kind];
      lab.textContent = `${g.label}: ${n ? n : 'własne'}`;
      const im = await gearPic(kind, n);
      if (G.pick[kind] !== n) return;
      const x = cv.getContext('2d');
      x.clearRect(0, 0, 64, 64);
      if (im) x.putImageData(new ImageData(new Uint8ClampedArray(im.rgba.buffer, im.rgba.byteOffset, im.rgba.length), im.width, im.height), 0, 0);
    };
    row.append(btn('‹', -1, 'Poprzednie'), cv, btn('›', 1, 'Następne'), lab);
    box.appendChild(row);
    draw();
  }
}
$('#playerdlg').addEventListener('close', () => {
  if ($('#playerdlg').returnValue !== 'ok') return;
  P.name = $('#pname').value.trim().slice(0, 28);
  P.country = $('#pcountry').value ? +$('#pcountry').value : undefined;
  P.look = { ...playerLook(), arms: +$('#psuit').value, legs: +$('#psuit').value, helmet: +$('#phelmet').value, face: +$('#pface').value };
  if (G.pick) P.gear = { ...G.pick };
  try { localStorage.setItem('skoki2002.player', JSON.stringify(P)); } catch { /* not saved */ }
  playerLabel();
  if (!J.replay) hud();
});
window.skoki.P = P;

// ---------- weather and ski wax ----------
// The weather of the day (wax.js; a contest has its own, seeded) and the player's wax from the exe's table.
function myWax() { return WAXES[P.wax ?? 0] || WAXES[0]; }
function myGlide() { return J.glide ?? (S.weather ? waxGlide(myWax(), S.weather) : 0); }
const glideText = (g) => `smar ${g >= 0 ? '+' : '−'}${Math.abs(kmh(g)).toFixed(1)} km/h`;
function setWeather(w) {
  S.weather = w;
  snowfall(w?.falling);
  $('#waxbtn').textContent = `Smar: ${myWax().name}`;
  if (J.jump) hud();
}

// Falling snow: GFX/EFFECTS/SNOW1..4.BMP (32x32, white on black) as additive point sprites around the camera.
const SNOWN = 3000, SNOWBOX = 40;
async function snowfall(on) {
  if (S.snow) { S.snow.visible = !!on; }
  if (!on || S.snow || !S.pak) return;
  const files = ['GFX/EFFECTS/SNOW1.BMP', 'GFX/EFFECTS/SNOW2.BMP', 'GFX/EFFECTS/SNOW3.BMP', 'GFX/EFFECTS/SNOW4.BMP'].filter((f) => S.pak.has(f));
  if (!files.length) return;
  const img = decodeBMP(await S.pak.get(files[0]));
  // White on black: the brightness becomes the alpha, so the flakes also show against bright snow and sky.
  // The flake is dim (brightest pixel about 98) and fills a third of the 32x32 sprite: stretch it to full alpha.
  let top = 1;
  for (let i = 0; i < img.rgba.length; i += 4) top = Math.max(top, img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]);
  for (let i = 0; i < img.rgba.length; i += 4) { const l = Math.max(img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]); img.rgba[i + 3] = Math.min(255, Math.round((l / top) * 255 * 1.2)); img.rgba[i] = img.rgba[i + 1] = img.rgba[i + 2] = 255; }
  const tex = new THREE.DataTexture(img.rgba, img.width, img.height, THREE.RGBAFormat);
  tex.flipY = true; tex.needsUpdate = true;
  const pos = new Float32Array(SNOWN * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = (Math.random() - 0.5) * SNOWBOX;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ map: tex, size: 1.1, transparent: true, depthWrite: false, color: 0xffffff });
  S.snow = new THREE.Points(geo, mat);
  S.snow.frustumCulled = false;
  S.snow.userData.files = files;
  scene.add(S.snow);
  S.snow.visible = !!S.weather?.falling;
}
function snowTick(dt) {
  const p = S.snow;
  if (!p || !p.visible) return;
  const a = p.geometry.attributes.position, c = camera.position, h = SNOWBOX / 2;
  const drift = -(J.jump?.wind || 0) * 0.6;
  for (let i = 0; i < SNOWN; i++) {
    let x = a.array[i * 3] + drift * dt + Math.sin((i + performance.now() / 900) * 1.7) * 0.3 * dt;
    let y = a.array[i * 3 + 1] - 1.4 * dt, z = a.array[i * 3 + 2];
    // Keep the flakes in a box around the camera: wrap each coordinate.
    const wrap = (v, cc) => cc - h + ((((v - cc + h) % SNOWBOX) + SNOWBOX) % SNOWBOX);
    a.array[i * 3] = wrap(x, c.x); a.array[i * 3 + 1] = wrap(y, c.y); a.array[i * 3 + 2] = wrap(z, c.z);
  }
  a.needsUpdate = true;
}

// The wax dialog: 32 waxes with their tube pictures (GFX/MENU/SHOPGRAPHIC/WAX_nn.PIC) and the day's weather.
const waxPics = new Map();
// The canvas comes back at once; the picture is drawn into it when the pak has delivered it.
function waxCanvas(w) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const f = waxPicture(w);
  if (!S.pak?.has(f)) return c;
  if (!waxPics.has(f)) waxPics.set(f, S.pak.get(f).then(decodePIC));
  waxPics.get(f).then((im) => c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), 0, 0)).catch(() => {});
  return c;
}
$('#waxbtn').onclick = () => {
  const list = $('#waxlist');
  list.innerHTML = '';
  $('#waxweather').textContent = S.weather ? `Dziś: ${weatherText(S.weather)}.` : '';
  for (const w of WAXES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wax' + (w === myWax() ? ' on' : '');
    b.dataset.wax = w.index;
    const t = document.createElement('span');
    t.innerHTML = `<b></b><small></small>`;
    t.querySelector('b').textContent = w.name;
    t.querySelector('small').textContent = `${SNOW[w.snow]} · ${MOISTURE[w.moisture]} · ${w.temp} °C${w.tol ? ` ±${w.tol}` : ''} · ${WAX_QUALITY[w.quality]}`;
    b.append(waxCanvas(w), t);
    b.onclick = () => { for (const x of list.children) x.classList.toggle('on', x === b); };
    list.appendChild(b);
  }
  $('#waxdlg').showModal();
};
$('#waxdlg').addEventListener('close', () => {
  if ($('#waxdlg').returnValue !== 'ok') return;
  const on = $('#waxlist .wax.on');
  if (!on) return;
  P.wax = +on.dataset.wax;
  try { localStorage.setItem('skoki2002.player', JSON.stringify(P)); } catch { /* not saved */ }
  setWeather(S.weather);
  // The new wax counts from the next jump (a jump already under way keeps its speed).
  if (J.jump && J.jump.phase === 'gate') resetJump(); else hud();
});

let sfx = null;

// Panels in the game's own graphics (GFX/COCKPIT + FONT/POL); the text HUD stays for screen readers and as a fallback.
const K = { cockpit: null, st: null, commentatorUntil: 0, drawn: [] };
window.skoki.K = K;
function useCockpit() {
  document.body.classList.toggle('gamehud', !!K.cockpit && $('#gamehud').checked);
  if (!$('#board').hidden) board(true);
}
$('#gamehud').addEventListener('change', useCockpit);
function drawCockpit() {
  const cv = $('#cockpit');
  const dpr = Math.min(devicePixelRatio, 2);
  const w = Math.round(cv.clientWidth * dpr), hgt = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== hgt) { cv.width = w; cv.height = hgt; }
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (!K.cockpit || !$('#gamehud').checked || S.mode !== 'hill' || !S.hill) { K.drawn = []; return; }
  const st = K.st && !$('#hud').hidden ? { ...K.st } : {};
  st.commentator = performance.now() < K.commentatorUntil;
  K.drawn = K.cockpit.draw(ctx, st, (cv.clientWidth < 700 ? 0.8 : 1) * dpr);
}

async function loadOpponents() {
  if (C.opponents) return;
  const pick = ['DATA/COMPUTERGEGNER.TXT', 'DATA/COMPUTERGEGNER_POL.TXT'].find((f) => S.pak.has(f));
  C.opponents = pick ? parseOpponents(await S.pak.get(pick)) : [];
  C.countries = S.pak.has('DATA/LAND.TXT') ? parseCountries(await S.pak.get('DATA/LAND.TXT')) : new Map();
  // The game's ready-made human jumpers; the first one's outfit is the player's until the profile sets one.
  C.humans = S.pak.has('DATA/DEFAULT_HUMAN.TXT') ? parseOpponents(await S.pak.get('DATA/DEFAULT_HUMAN.TXT')) : [];
}

async function startContest() {
  if (!S.hill?.jumper) return;
  sfx?.unlock();
  await loadOpponents();
  if (!C.opponents.length) { status('W paczce nie ma listy zawodników (DATA/COMPUTERGEGNER*.TXT).'); return; }
  if (!S.hill.liftScale) S.hill.liftScale = new Jump(S.hill.pts, S.hill.hill).liftScale;
  const pol = [...C.countries.entries()].find(([, c]) => c.code === 'POL')?.[0] ?? 7;
  C.contest = new Contest({
    hill: S.hill.hill, pts: S.hill.pts, liftScale: S.hill.liftScale, opponents: C.opponents, countries: C.countries,
    player: { id: 0, name: P.name || 'Ty', country: P.country ?? pol, skill: {}, look: playerLook() },
    seed: C.seed ?? (W.season ? W.season.seed + W.season.done.length * 7919 : Date.now()),
  });
  C.lastPlace = null;
  C.view = 'contest';
  J.wind = null;
  setWeather(C.contest.weather);
  resetJump();
  // The announcer's line for this hill (SOUND/TEXTPL/<HILL>.WAV), if the pak has it.
  const intro = `SOUND/TEXTPL/${S.hill.stem}.WAV`;
  if (S.pak.has(intro)) {
    K.commentatorUntil = performance.now() + 5000;
    sfx?.play(intro, { volume: 1 }).then((d) => { if (d) K.commentatorUntil = performance.now() + d * 1000; });
  }
  advanceBots();
  $('#contestbtn').textContent = 'Koniec zawodów';
}

function contestAfterPlayer(j) {
  const c = C.contest;
  if (!c || c.finished || !c.current?.human) return;
  c.record(c.current, j.result, j.wind);
  // Place right after the jump (series 2: before the jumpers after you add their second jumps).
  C.lastPlace = c.standings().findIndex((s) => s.who.human) + 1;
  advanceBots();
}

// Computer jumpers until the player's turn: all at once, or one by one on screen when "rywale" is ticked.
function advanceBots(fromReplay = false) {
  const c = C.contest;
  if (!c) return;
  J.replay = null;
  if (!c.finished && c.current && !c.current.human && $('#watch').checked) {
    c.botTurn();
    startReplay(c.lastReplay);
  } else {
    c.runBots();
    if (c.finished) contestFinished();
    // After watching rivals, put the player back on the gate (otherwise the result stays up until Space).
    if (fromReplay && S.hill && J.jump && c.current?.human) resetJump();
  }
  board(true);
}

function contestFinished() {
  const c = C.contest;
  if (!W.season || C.recordedWc === c) return;
  C.recordedWc = c;
  addResult(W.season, S.hill.stem, c.standings().map((s) => ({ ...s, who: { id: s.who.id, name: s.who.name, country: c.country(s.who) } })));
  W.saved = saveSeason(W.season);
}

// ---------- outfits: the jumper on screen wears the look of whoever jumps ----------
function playerLook() {
  return P.look || C.humans?.[0]?.look || { face: 0, extra: 0, arms: 0, legs: 0, helmet: 0, eyes: 0, gloves: 0, boots: 0 };
}
const outfitCache = new Map();
function outfitImage(path) {
  if (!outfitCache.has(path)) outfitCache.set(path, S.pak.get(path).then((b) => decodeBMP(b)).catch(() => null));
  return outfitCache.get(path);
}
// Who is on screen: the rival of a replay, else the player (start number in a competition, 00 in training).
function jumperOnScreen() {
  const c = C.contest;
  if (J.replay) return { look: J.replay.who.look, bib: c?.bibs?.get(J.replay.who.id) ?? 0 };
  return { look: playerLook(), bib: c?.bibs?.get(0) ?? 0, gear: P.gear };
}
async function dressJumper(who) {
  const jm = S.hill?.jumper, es = jm?.userData.jes;
  if (!es) return;
  const files = outfitFiles(who.look, { bib: who.bib, stem: S.hill.stem, gear: who.gear });
  const key = JSON.stringify([files, skiFiles(who.gear)]);
  if (jm.userData.dressed === key) return;
  jm.userData.dressed = key;
  await applyOutfit(es, files, jm.userData, () => jm.userData.dressed === key && S.hill?.jumper === jm);
  // The skis (SKI.ES, texture 27 = the ski top) wear the chosen pair from GFX/SPRINGER/SKIER.
  const ses = jm.userData.ses;
  if (ses) await applyOutfit(ses, skiFiles(who.gear), jm.userData.skiState ??= {}, () => S.hill?.jumper === jm);
  jm.userData.worn = files;
}
// Swap an ES file's skins (texture id -> bitmap path) for bitmaps of the same size; keep the rest original.
async function applyOutfit(es, files, holder, still = () => true) {
  const imgs = new Map(await Promise.all(Object.entries(files).map(async ([id, f]) => [+id, await outfitImage(f)])));
  if (!still()) return;
  holder.orig ??= new Map();
  for (const [i, t] of es.textures.entries()) {
    const tex = textureFor(es, i);
    if (!tex) continue;
    if (!holder.orig.has(i)) holder.orig.set(i, tex.image);
    const im = imgs.get(t.id);
    const next = im && im.width === t.width && im.height === t.height ? { data: im.rgba, width: im.width, height: im.height } : holder.orig.get(i);
    if (tex.image !== next) { tex.image = next; tex.needsUpdate = true; }
  }
}
window.skoki.jumperOnScreen = jumperOnScreen;

// ---------- title picture ----------
// GFX/MENU/BACKGROUND002POL.BMP (800x600: the "Skoki Narciarskie 2002 Polskie Złoto" cover; 001POL still says
// "2001 Polski Zwycięzca", 001 is the German "Skispringen") over the view for 2.5 s after the pak opens; it lets
// clicks through and fades out.
async function splash(pak) {
  const f = ['GFX/MENU/BACKGROUND002POL.BMP', 'GFX/MENU/BACKGROUND001POL.BMP', 'GFX/MENU/BACKGROUND001.BMP'].find((n) => pak.has(n));
  if (!f) return;
  const im = decodeBMP(await pak.get(f));
  const cv = $('#splash');
  cv.width = im.width; cv.height = im.height;
  cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.rgba.buffer, im.rgba.byteOffset, im.rgba.length), im.width, im.height), 0, 0);
  cv.hidden = false;
  cv.classList.remove('out');
  cv.dataset.file = f;
  setTimeout(() => cv.classList.add('out'), 2500);
  setTimeout(() => { cv.hidden = true; }, 3300);
}

// ---------- podium ceremony ----------
// GFX/SPRINGER/PODEST.ES: three steps (1st at x 0 with its top at 440 units, 2nd at x -1040 / 317, 3rd at
// x +1010 / 253, read from the flat triangles) and a banner wall behind them at z -1065. SIEG{place}{variant}.ES:
// each place's celebration (101 frames, SIEG24 102), converted with the jumper (CONVSIEG.BAT: scale 96 like SPRINGER) and
// wearing his skins (texture ids 16..33), so every jumper keeps his own suit, helmet and number.
// GFX/MENU/SIEG{p}{v}.PIC shows what variant v holds: 1..3 cups of three shapes, 4 a medal. Which variant the game
// picks when is not known; ours: a medal in a single contest, a cup (by hill) in the World Cup.
const PODIUM_STEPS = [[0, 440, 16], [-1040, 317, 285], [1010, 253, 275]];
const MEDALS = ['GFX/MENU/MEDAL_GOLD', 'GFX/MENU/MEDAL_SILVER', 'GFX/MENU/MEDAL_BRONZE'];
const PD = { group: null, parts: [], t0: 0, variant: 4, cam: null };
function podiumVariant(stem) {
  if (!W.season) return 4;
  return 1 + (Math.max(0, HILLS.findIndex((h) => h.stem === stem)) % 3);
}
async function showPodium() {
  const c = C.contest, h = S.hill;
  if (!c?.finished || !h || !S.pak.has('GFX/SPRINGER/PODEST.ES')) return false;
  closePodium();
  const top = c.standings().slice(0, 3);
  const variant = podiumVariant(h.stem);
  const outer = new THREE.Group(), inner = new THREE.Group();
  outer.add(inner);
  // The podium stands in the outrun; its front (+z) faces down the outrun (+x), the hill rises behind it.
  inner.rotation.y = Math.PI / 2;
  const pes = parseES(await S.pak.get('GFX/SPRINGER/PODEST.ES'));
  // No normals in the file (converted without "norm"): computed here.
  for (const m of pes.meshes) { const o = buildMesh(pes, m); o.geometry.computeVertexNormals(); inner.add(o); }
  const parts = [];
  for (const [i, s] of top.entries()) {
    const file = `GFX/SPRINGER/SIEG${i + 1}${variant}.ES`;
    if (!S.pak.has(file)) continue;
    const es = parseES(await S.pak.get(file));
    const g = new THREE.Group();
    const [x, y, z] = PODIUM_STEPS[i];
    g.position.set(x * SCALE, y * SCALE, z * SCALE);
    for (const m of es.meshes) {
      if (m.vertexCount <= 3 && m.materials.every((q) => q.texture < 0)) continue;
      const o = buildMesh(es, m);
      g.add(o);
      parts.push(o);
    }
    inner.add(g);
    const who = s.who.human ? { look: playerLook(), gear: P.gear } : { look: s.who.look };
    applyOutfit(es, outfitFiles(who.look, { bib: c.bibs?.get(s.who.id) ?? null, stem: h.stem, gear: who.gear }), {}).catch(() => {});
  }
  const end = h.pts[h.pts.length - 1];
  const px = end.x - 14;
  outer.position.set(px, profileY(h.pts, px), 0);
  h.group.add(outer);
  Object.assign(PD, { group: outer, parts, t0: performance.now(), variant, top });
  if (h.jumper) h.jumper.visible = false;
  h.overlay.visible = false;
  // Camera in front of the podium, a little above the heads.
  camera.position.set(px + 7.5, outer.position.y + 2.2, 1.5);
  controls.target.set(px, outer.position.y + 1.5, 0);
  controls.update();
  $('#board').hidden = true;
  $('#hud').hidden = true;
  podiumPanel(top, c);
  sfx?.stop('wind'); sfx?.stop('inrun');
  sfx?.play('ceremony', { volume: 0.9 });
  sfx?.play('cheer', { volume: 0.5 });
  return true;
}
async function podiumPanel(top, c) {
  const box = $('#podiumrows');
  box.innerHTML = '';
  $('#podiumtitle').textContent = `${S.hill.hill.city} K${S.hill.hill.k} · dekoracja`;
  for (const [i, s] of top.entries()) {
    const li = document.createElement('li');
    if (s.who.human) li.className = 'me';
    const cv = document.createElement('canvas');
    cv.width = cv.height = 32;
    const name = document.createElement('span');
    name.textContent = `${i + 1}. ${s.who.human ? (P.name || 'Ty') : s.who.name} (${c.country(s.who)})`;
    const pts = document.createElement('b');
    pts.textContent = s.total.toFixed(1);
    li.append(cv, name, pts);
    box.appendChild(li);
    if (S.pak.has(MEDALS[i] + '.BMC')) loadImage(S.pak, MEDALS[i]).then((im) => cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.rgba.buffer, im.rgba.byteOffset, im.rgba.length), im.width, im.height), 0, 0)).catch(() => {});
  }
  $('#podium').hidden = false;
}
function closePodium() {
  $('#podium').hidden = true;
  if (!PD.group) return;
  disposeGroup(PD.group);
  PD.group.parent?.remove(PD.group);
  PD.group = null; PD.parts = [];
  sfx?.stop('ceremony');
  if (S.hill?.jumper) S.hill.jumper.visible = $('#showjumper').checked;
  if (S.hill) S.hill.overlay.visible = $('#showprofile').checked;
}
// The celebration plays once and holds its last frame for two seconds, then again.
function podiumTick(now) {
  if (!PD.group) return;
  const n = Math.max(...PD.parts.map((o) => o.userData.mesh.frameCount));
  const f = (((now - PD.t0) / 1000) * FPS) % (n + 2 * FPS);
  for (const o of PD.parts) setFrame(o, Math.min(o.userData.mesh.frameCount - 1, Math.floor(f)));
}
$('#podiumbtn').onclick = () => showPodium().catch(fail);
$('#podiumclose').onclick = () => { closePodium(); board(true); hillCamera('side'); };
window.skoki.showPodium = showPodium;
window.skoki.PD = PD;

// ---------- replay of a computer jump ----------
function startReplay(rep) {
  const r = rep.result.replay;
  // Start 2 s before the take-off: the whole in-run would make 30 rivals a long wait.
  J.replay = { who: rep.who, result: rep.result, rec: rep.rec, wind: rep.wind ?? null, r, t: Math.max(r.trail[0][2], r.flightT0 - 2), i: 0, last: performance.now(), landed: false };
  J.cam = null;
  sfx?.loop('inrun', 0);
}

function stepReplay(now) {
  const R = J.replay, tr = R.r.trail;
  const dt = Math.min(0.1, (now - R.last) / 1000);
  R.last = now;
  R.t += dt * ($('#watchfast').checked ? 3 : 1);
  while (R.i < tr.length - 2 && tr[R.i + 1][2] <= R.t) R.i++;
  const a = tr[R.i], b = tr[Math.min(tr.length - 1, R.i + 1)];
  const k = b[2] > a[2] ? Math.min(1, Math.max(0, (R.t - a[2]) / (b[2] - a[2]))) : 0;
  const lerp = (n) => a[n] + (b[n] - a[n]) * k;
  const phase = R.t >= (R.r.landT ?? Infinity) ? (R.i >= tr.length - 2 ? 'done' : 'landed') : R.t >= R.r.flightT0 ? 'flight' : 'inrun';
  const ghost = {
    phase, x: lerp(0), y: lerp(1), t: R.t, vx: lerp(3), vy: lerp(4), posture: lerp(5), ideal: 0.75,
    flightT0: R.r.flightT0, landT: R.r.landT, telemarkAt: R.r.telemarkAt !== null && R.t >= R.r.telemarkAt ? R.r.telemarkAt : null,
    result: R.result,
  };
  // On the in-run the track has no velocity (only the speed along the track): take it from the positions.
  if (!ghost.vx && !ghost.vy && b[2] > a[2]) { ghost.vx = (b[0] - a[0]) / (b[2] - a[2]); ghost.vy = (b[1] - a[1]) / (b[2] - a[2]); }
  placeJumper(ghost);
  followCamera(dt, phase);
  if (sfx) {
    if (phase === 'inrun') sfx.setLoop('inrun', 0.5, 1);
    if (phase !== 'inrun') sfx.stop('inrun');
    if (phase !== 'inrun' && !R.landed && phase !== 'flight') {
      R.landed = true;
      if (R.result.fall) sfx.play('oh', { volume: 0.6 }); else if (R.result.distance >= S.hill.hill.k) sfx.play('cheer', { volume: 0.5 }); else sfx.play('land', { volume: 0.4 });
      if (!R.result.fall && R.result.distance >= S.hill.hill.k * 0.95 && S.hill.crowd) S.hill.crowd.cheer = 3;
    }
  }
  $('#hud').hidden = false;
  $('#hudmain').textContent = phase === 'landed' || phase === 'done' ? `${R.result.distance.toFixed(1)} m` : `${kmh(Math.hypot(ghost.vx, ghost.vy) || 0)} km/h`;
  $('#hudsub').textContent = `${R.who.name} (${C.contest.country(R.who)})${R.result.telemark && phase !== 'inrun' && phase !== 'flight' ? ' · telemark' : ''} · Spacja: pomiń`;
  $('#hudbest').textContent = '';
  const landed = phase === 'landed' || phase === 'done';
  K.st = {
    name: R.who.name, country: C.contest.country(R.who), replay: true, wind: R.wind,
    phase: landed ? 'result' : 'flight',
    big: landed ? `${R.result.distance.toFixed(1)} m` : `${kmh(Math.hypot(ghost.vx, ghost.vy) || 0)} km/h`,
    small: landed ? `${R.result.fall ? 'upadek' : R.result.telemark ? 'telemark' : 'lądowanie'} · Spacja: dalej` : 'Spacja: pomiń',
    points: R.rec ? `${R.rec.points.toFixed(1)} pkt` : '', notes: landed ? R.rec?.notes : null, lean: null,
  };
  if (phase === 'done' || R.t > tr[tr.length - 1][2] + 0.8) { sfx?.stopAll(); advanceBots(true); }
}
window.skoki.stepReplay = stepReplay;
window.skoki.roofAt = (x) => roofAt(x);

async function stopContest() {
  C.contest = null;
  board(false);
  $('#contestbtn').textContent = 'Zawody';
  resetJump();
}

function board(show) {
  const el = $('#board');
  const c = C.contest;
  if (!c || !show) { el.hidden = true; return; }
  el.hidden = false;
  const st = c.standings();
  const me = st.findIndex((s) => s.who.human);
  const title = c.finished ? 'Wyniki końcowe' : `Seria ${c.series} · skacze ${c.current?.human ? 'Ty' : c.current?.name || ''}`;
  const wcRound = W.season ? ` · PŚ ${W.season.done.length + (c.finished && C.recordedWc === c ? 0 : 1)}/${W.season.calendar.length}` : '';
  $('#boardtitle').textContent = `${S.hill.hill.city} K${S.hill.hill.k}${wcRound} · ${title}`;
  $('#boardmode').hidden = !W.season;
  if (W.season && C.view === 'wc') return wcBoard();
  const tb = $('#boardrows');
  tb.innerHTML = '';
  const gfx = { head: ['Msc', 'Zawodnik', 'Kraj', '1. m', 'pkt', '2. m', 'pkt', 'Razem'], rows: [] };
  st.forEach((s, i) => {
    const jp = [0, 1].map((k) => s.jumps[k]);
    gfx.rows.push({ me: !!s.who.human, cells: [i + 1, s.who.name, c.country(s.who), ...jp.flatMap((j) => j ? [`${j.distance.toFixed(1)}${j.fall ? '*' : ''}`, j.points.toFixed(1)] : ['', '']), s.total.toFixed(1)] });
    const tr = document.createElement('tr');
    if (s.who.human) tr.className = 'me';
    const cells = [i + 1, s.who.name, c.country(s.who), ...[0, 1].map((k) => s.jumps[k] ? `${s.jumps[k].distance.toFixed(1)}${s.jumps[k].fall ? ' ✕' : ''}` : ''), s.total.toFixed(1)];
    for (const v of cells) { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); }
    tr.title = s.jumps.map((jp, k) => `skok ${k + 1}: ${jp.distance} m, noty ${jp.notes.join(' ')}, ${jp.points} pkt`).join('\n');
    tb.appendChild(tr);
  });
  const last = me >= 0 ? st[me].jumps[st[me].jumps.length - 1] : null;
  $('#boardnote').textContent = c.finished
    ? `Zająłeś ${me + 1}. miejsce na ${st.length}.`
    : last ? `Twój skok: ${last.distance.toFixed(1)} m, noty ${last.notes.join(' · ')}, ${last.points} pkt, ${C.lastPlace}. miejsce po skoku. Seria ${c.series}: skacze ${c.current?.human ? 'Ty, Spacja / SKOK' : '…'}.` : 'Twoja kolej: Spacja / SKOK.';
  $('#boardnext').hidden = !c.finished;
  $('#podiumbtn').hidden = !c.finished || !S.pak.has('GFX/SPRINGER/PODEST.ES');
  $('#boardnext').textContent = W.season ? (nextRound(W.season) ? 'Następny konkurs PŚ' : 'Klasyfikacja końcowa') : 'Nowe zawody';
  boardGfx(gfx);
}

// The same table drawn with the game's TABELLE4 tiles and fonts ("grafika gry"); the HTML table stays for
// screen readers and tests.
function boardGfx(tb) {
  const cv = $('#boardgfx');
  K.board = [];
  const on = !!K.cockpit && $('#gamehud').checked && tb.rows.length > 0;
  cv.hidden = !on;
  $('#board').classList.toggle('gfx', on);
  if (!on) return;
  K.board = K.cockpit.table(cv, tb, Math.min(2, window.devicePixelRatio || 1));
}

// ---------- World Cup ----------
const W = { season: null, calendar: null, saved: false };

function wcBoard() {
  const se = W.season;
  const rows = overall(se);
  $('#boardtitle').textContent = `Puchar Świata · po ${se.done.length} z ${se.calendar.length} konkursów`;
  const tb = $('#boardrows');
  tb.innerHTML = '';
  const gfx = { head: ['Msc', 'Zawodnik', 'Kraj', 'Wygr.', '', '', '', 'Pkt'], rows: [] };
  rows.forEach((r, i) => {
    gfx.rows.push({ me: r.id === 0, cells: [i + 1, r.name, r.country, r.wins ? `${r.wins}x` : '', '', '', '', r.pts] });
    const tr = document.createElement('tr');
    if (r.id === 0) tr.className = 'me';
    for (const v of [i + 1, r.name, r.country, r.wins ? `${r.wins}×1.` : '', '', r.pts]) { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); }
    tb.appendChild(tr);
  });
  const me = rows.findIndex((r) => r.id === 0);
  const nx = nextRound(se);
  $('#boardnote').textContent = `${me >= 0 ? `Jesteś ${me + 1}. z ${rows[me].pts} pkt.` : 'Jeszcze bez punktów.'} ${nx ? `Następny konkurs: ${nx.name}.` : 'Sezon zakończony.'}${W.saved ? '' : ' (Przeglądarka nie pozwala zapisać sezonu: wyniki znikną po zamknięciu strony.)'}`;
  $('#boardnext').hidden = false;
  $('#podiumbtn').hidden = true;
  $('#boardnext').textContent = nx ? (C.contest && !C.contest.finished ? 'Wróć do konkursu' : `Konkurs ${se.done.length + 1}: ${nx.name}`) : 'Nowy sezon';
  boardGfx(gfx);
}

async function wcCalendar() {
  if (W.calendar) return W.calendar;
  W.calendar = S.pak.has('DATA/RAMPS.TXT') ? parseCalendar(await S.pak.get('DATA/RAMPS.TXT')) : [];
  W.calendar = W.calendar.filter((r) => S.pak.has(hillFiles(r.stem, S.quality).near));
  return W.calendar;
}

async function startWorldCup() {
  const cal = await wcCalendar();
  if (!cal.length) { status('W paczce nie ma kalendarza (DATA/RAMPS.TXT).'); return; }
  W.season = loadSeason();
  if (W.season && W.season.calendar.map((r) => r.stem).join() !== cal.map((r) => r.stem).join()) W.season = null;
  if (!W.season || !nextRound(W.season)) { W.season = newSeason(cal, C.seed ?? Date.now()); W.saved = saveSeason(W.season); } else W.saved = true;
  $('#wcbtn').textContent = 'Koniec PŚ';
  await nextWcRound();
}

async function nextWcRound() {
  const nx = nextRound(W.season);
  if (!nx) { C.view = 'wc'; board(true); return; }
  C.contest = null;
  await loadHill(nx.stem);
  await startContest();
}

function stopWorldCup() {
  W.season = null;
  $('#wcbtn').textContent = 'Puchar Świata';
  stopContest();
}

$('#wcbtn').onclick = () => (W.season ? Promise.resolve(stopWorldCup()) : startWorldCup()).catch(fail);
$('#boardmode').onclick = () => { C.view = C.view === 'wc' ? 'contest' : 'wc'; $('#boardmode').textContent = C.view === 'wc' ? 'Konkurs' : 'Klasyfikacja'; board(true); };
window.skoki.W = W;
window.skoki.startWorldCup = startWorldCup;

$('#contestbtn').onclick = () => (C.contest ? stopContest() : startContest()).catch(fail);
$('#boardnext').onclick = () => {
  if (!W.season) return startContest().catch(fail);
  if (C.view === 'wc' && C.contest && !C.contest.finished) { $('#boardmode').click(); return; }
  if (!nextRound(W.season)) { if (C.view !== 'wc') { C.view = 'wc'; return board(true); } clearSeason(); W.season = null; return startWorldCup().catch(fail); }
  C.view = 'contest';
  $('#boardmode').textContent = 'Klasyfikacja';
  nextWcRound().catch(fail);
};
$('#boardhide').onclick = () => { $('#board').classList.toggle('mini'); };
$('#sound').onchange = () => { sfx?.unlock(); sfx?.setEnabled($('#sound').checked); };
window.skoki.C = C;
window.skoki.startContest = startContest;
window.skoki.setWeather = (w) => setWeather(w);

// ---------- the jump ----------
// Pose-bank frames (clip 2 of SPRINGER.ES), picked by the body's height and length per frame.
const POSE = { crouch: 16, takeoff0: 24, takeoff1: 40, flight: 44, land: 64, stand: 72, fall0: 200, fall1: 216 };
// autopilot / wind: test hooks (window.skoki.J), the perfect jumper of jump.js driven through the page loop.
const J = { jump: null, keys: { up: false, down: false }, results: [], marker: null, acc: 0, last: 0, cam: null, autopilot: false, wind: null, glide: null };

function resetJump() {
  const h = S.hill;
  if (!h?.jumper) return;
  const contestTurn = C.contest && !C.contest.finished && C.contest.current?.human;
  const wind = J.wind ?? (contestTurn ? C.contest.windNow() : Math.round((Math.random() * 4 - 2) * 10) / 10);
  if (!h.liftScale) h.liftScale = new Jump(h.pts, h.hill).liftScale; // calibrated once per hill, without wax
  J.jump = new Jump(h.pts, h.hill, { wind, liftScale: h.liftScale, glide: myGlide() });
  J.recorded = false;
  sfx?.stopAll();
  if (sfx && S.hill) sfx.loop('crowd', 0.25);
  if (J.marker) { h.group.remove(J.marker); J.marker = null; }
  placeJumper();
  hillCamera('top');
  hud();
}

function placeJumper(j = J.jump) {
  const o = S.hill.jumper, pts = S.hill.pts;
  o.position.set(j.x, j.y + 0.02, 0);
  let pitch = -slopeAt(pts, j.x), f = POSE.crouch;
  if (j.phase === 'flight') {
    const tf = j.t - j.flightT0;
    const path = Math.atan2(-j.vy, j.vx);
    // Lean forward = flatter over the skis; the angle of attack follows the posture.
    pitch = -path + (0.35 - (j.posture - 0.5) * 0.4);
    f = tf < 0.5 ? POSE.takeoff0 + (POSE.takeoff1 - POSE.takeoff0) * (tf / 0.5) : POSE.flight;
    if (j.telemarkAt !== null) f = POSE.land - Math.max(0, 1 - (j.t - j.telemarkAt) / 0.3) * (POSE.land - POSE.flight);
  } else if (j.phase === 'landed' || j.phase === 'done') {
    const tl = j.t - j.landT;
    if (j.result.fall) f = POSE.fall0 + Math.min(1, tl / 0.6) * (POSE.fall1 - POSE.fall0);
    else f = tl < 0.8 ? POSE.land : POSE.stand;
  }
  o.rotation.z = pitch;
  o.userData.pose(Math.round(f));
}

function startOrPress() {
  if (!S.hill?.jumper) return;
  if (J.replay) { sfx?.stopAll(); J.replay = null; advanceBots(true); return; }
  if (!J.jump || J.jump.phase === 'done') resetJump();
  if (C.contest && (C.contest.finished || !C.contest.current?.human)) return; // wait for the board
  sfx?.unlock();
  if (sfx && !sfx.loops.has('crowd')) sfx.loop('crowd', 0.25);
  const before = J.jump.phase;
  J.jump.press();
  if (before === 'gate') { J.last = performance.now(); J.cam = null; sfx?.loop('inrun', 0.0); }
  hud();
}

const kmh = (v) => Math.round(v * 3.6 * 10) / 10;
// What the game-graphics panels show (cockpit.js draws it).
function cockpitState(j, h, wind) {
  const st = { name: P.name || 'Ty', country: C.countries?.get(P.country)?.code || '', phase: j.phase, wind: j.wind || 0 };
  if (j.phase === 'gate') Object.assign(st, { tap: coarse.matches ? 'dotknij' : 'Spacja', big: `K ${h.k}`, small: wind, // The game fonts have no ° or · : plain commas.
    weather: S.weather ? `powietrze ${S.weather.air} C, śnieg ${S.weather.snowT} C, ${SNOW[S.weather.snow]}, ${MOISTURE[S.weather.moisture]}` : '', wax: `smar: ${myWax().name}` });
  else if (j.phase === 'inrun') Object.assign(st, { big: `${kmh(j.v).toFixed(1)} km/h`, small: j.takeoff ? 'wybicie zapamiętane' : wind, hint: j.takeoff ? 'OK' : j.x > -8 ? 'SKOK!' : 'NAJAZD' });
  else if (j.phase === 'flight') {
    Object.assign(st, { big: `${kmh(j.v).toFixed(1)} km/h`, lean: (j.posture - j.ideal) / 0.25, small: j.takeoff ? `wybicie ${Math.round(j.takeoff.quality * 100)}%` : 'bez wybicia' });
  } else {
    const r = j.result, sc = score(h, r);
    // In a competition the judges' marks of this jump are on the board once it is recorded.
    const me = C.contest?.standings().find((s) => s.who.human);
    const rec = J.recorded && me ? me.jumps[me.jumps.length - 1] : null;
    Object.assign(st, {
      phase: 'result', big: `${r.distance.toFixed(1)} m`, points: `${(rec ? rec.points : sc.total).toFixed(1)} pkt`, notes: rec?.notes,
      small: `${r.fall ? 'upadek' : r.telemark ? 'telemark' : 'lądowanie na dwie nogi'} · próg ${kmh(r.edgeSpeed)} km/h · ${wind}`,
      wax: glideText(j.glide).replace('−', '-'), // the game fonts have no minus sign
    });
  }
  return st;
}

function hud() {
  const el = $('#hud');
  const j = J.jump;
  if (!S.hill || !j) { el.hidden = true; K.st = null; return; }
  el.hidden = false;
  const h = S.hill.hill;
  const wind = j.wind ? `wiatr ${j.wind > 0 ? 'pod narty' : 'w plecy'} ${Math.abs(j.wind).toFixed(1)} m/s` : 'bez wiatru';
  let main = '', sub = '';
  if (j.phase === 'gate') { main = 'Spacja / SKOK: start'; sub = `K${h.k} · ${wind} · ${S.weather ? weatherText(S.weather) : ''} · smar ${myWax().name}`; }
  else if (j.phase === 'inrun') { main = `${kmh(j.v)} km/h`; sub = j.takeoff ? 'wybicie zapamiętane' : j.x > -8 ? 'SKOK na progu!' : 'najazd…'; }
  else if (j.phase === 'flight') {
    main = `${kmh(j.v)} km/h`;
    const d = j.posture - j.ideal;
    sub = `${j.takeoff ? 'wybicie ' + Math.round(j.takeoff.quality * 100) + '%' : 'bez wybicia'} · sylwetka ${Math.abs(d) < 0.08 ? 'dobra' : d < 0 ? '▲ za wysoko' : '▼ za nisko'}`;
  } else {
    const r = j.result, sc = score(h, r);
    main = `${r.distance.toFixed(1)} m`;
    sub = `${r.fall ? 'upadek' : r.telemark ? 'telemark' : 'lądowanie na dwie nogi'} · ${sc.total} pkt · próg ${kmh(r.edgeSpeed)} km/h, wybicie ${r.takeoff}%, lot ${r.flightTime.toFixed(1)} s · ${wind} · ${glideText(j.glide)}`;
  }
  $('#hudmain').textContent = main;
  $('#hudsub').textContent = sub;
  K.st = cockpitState(j, h, wind);
  const best = J.results.filter((r) => r.stem === S.hill.stem).sort((a, b) => b.distance - a.distance)[0];
  $('#hudbest').textContent = best ? `najlepszy tu: ${best.distance.toFixed(1)} m (${best.total} pkt)` : '';
}

function landingMarker(j) {
  const p = { x: j.x, y: j.y, w: 0 };
  for (const q of S.hill.pts) if (q.x >= j.x) { p.w = q.w; break; }
  const m = markerAcross(p, 0x1f6feb, 'landing');
  S.hill.group.add(m);
  J.marker = m;
}

function stepJump(now) {
  const j = J.jump;
  if (!j || j.phase === 'gate' || j.phase === 'done' && J.doneShown) return;
  const dt = Math.min(0.1, (now - J.last) / 1000);
  J.last = now;
  const before = j.phase;
  for (J.acc += dt; J.acc >= 0.01; J.acc -= 0.01) {
    let lean = Math.max(-1, Math.min(1, (J.keys.up ? 1 : 0) - (J.keys.down ? 1 : 0) + PT.lean));
    if (J.autopilot) {
      if (j.phase === 'inrun' && !j.takeoff && j.x >= -0.1) j.press();
      if (j.phase === 'flight') lean = Math.max(-1, Math.min(1, (j.ideal - j.posture) * 8));
      if (j.phase === 'flight' && j.telemarkAt === null && j.y - profileY(j.pts, j.x) < 1.2 && j.t - j.flightT0 > 0.5) j.press();
    }
    j.step(0.01, { lean });
    if (j.phase === 'landed' && j.landT === undefined) j.landT = j.t;
  }
  if (sfx) {
    if (j.phase === 'inrun') sfx.setLoop('inrun', Math.min(0.9, j.v / 28), 0.7 + j.v / 60);
    if (before === 'inrun' && j.phase === 'flight') { sfx.stop('inrun'); sfx.play('takeoff', { volume: 0.9 }); sfx.loop('wind', 0); }
    if (j.phase === 'flight') sfx.setLoop('wind', Math.min(1, j.v / 30) * 0.8, 0.8 + j.v / 80);
  }
  if (before === 'flight' && j.phase !== 'flight') {
    if (sfx) {
      sfx.stop('wind');
      const r = j.result, k = S.hill.hill.k;
      if (r.fall) { sfx.play('fall'); sfx.play('oh', { volume: 0.8 }); }
      else {
        sfx.play('land', { volume: 0.7 });
        if (r.distance >= k) { sfx.play('cheer', { volume: 0.8 }); sfx.play('bells', { volume: 0.5 }); }
        if (r.distance >= k * 0.95 && S.hill.crowd) S.hill.crowd.cheer = 4;
        else if (r.distance < k * 0.8) sfx.play('aw', { volume: 0.7 });
        else sfx.play('bravo', { volume: 0.6 });
      }
    }
    landingMarker(j);
    const sc = score(S.hill.hill, j.result);
    J.results.push({ stem: S.hill.stem, distance: j.result.distance, total: sc.total, fall: j.result.fall });
  }
  if (j.phase === 'done') J.doneShown = true; else J.doneShown = false;
  if (j.phase === 'done' && !J.recorded) { J.recorded = true; contestAfterPlayer(j); }
  placeJumper();
  followCamera(dt);
  hud();
}

// Chase camera from the side and slightly behind; smooth.
function followCamera(dt, phase = J.jump.phase) {
  const o = S.hill.jumper.position, pts = S.hill.pts;
  // Behind, above and a little to the side; never below the snow behind the jumper.
  // On the in-run stay close (the start tower stands behind the gate), in the air pull back a little.
  const inrun = phase === 'inrun' || phase === 'gate';
  let back = inrun ? 6 : 9;
  let up = inrun ? 2.2 : 3;
  // Under a roof: close behind and low, inside the tower.
  const roof = Math.min(roofAt(o.x - back), roofAt(o.x));
  if (inrun && roof < 8) { back = 2; up = Math.min(1.6, roof * 0.6); }
  let cx = Math.max(pts[0].x + 0.5, o.x - back);
  // In the air, never put the camera back inside a covered in-run: move it out past the edge, beside the
  // landing hill, and jump there at once (a smooth move would pass through the tower wall).
  let side = inrun ? 0.6 : 3;
  if (!inrun && roofAt(cx) < 8) { cx = Math.max(cx, 2); side = 10; if (!J.cam?.out) J.cam = null; }
  const want = new THREE.Vector3(cx, Math.max(o.y + up, profileY(pts, cx) + up), side);
  const look = new THREE.Vector3(o.x + 12, o.y - (inrun ? 5 : 4), 0);
  if (!J.cam) J.cam = { pos: want.clone(), look: look.clone(), out: side === 10 };
  const k = 1 - Math.exp(-dt * 4);
  J.cam.pos.lerp(want, k); J.cam.look.lerp(look, k);
  camera.position.copy(J.cam.pos);
  controls.target.copy(J.cam.look);
}

addEventListener('keydown', (e) => {
  if (S.mode !== 'hill' || e.target.closest?.('input,select,textarea')) return;
  if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (!e.repeat) startOrPress(); }
  if (e.code === 'ArrowUp' || e.code === 'KeyW') { J.keys.up = true; e.preventDefault(); }
  if (e.code === 'ArrowDown' || e.code === 'KeyS') { J.keys.down = true; e.preventDefault(); }
  if (e.code === 'KeyR') resetJump();
});
addEventListener('keyup', (e) => {
  if (e.code === 'ArrowUp' || e.code === 'KeyW') J.keys.up = false;
  if (e.code === 'ArrowDown' || e.code === 'KeyS') J.keys.down = false;
});
const hold = (id, key) => {
  const b = $(id);
  const on = (e) => { e.preventDefault(); J.keys[key] = true; }, off = () => { J.keys[key] = false; };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
};
hold('#leanup', 'up'); hold('#leandown', 'down');
$('#jumpbtn').addEventListener('pointerdown', (e) => { e.preventDefault(); startOrPress(); });
$('#againbtn').onclick = () => resetJump();
window.skoki.J = J;
window.skoki.startOrPress = startOrPress;
window.skoki.profileY = profileY;

// ---------- sidebar ----------
function markCurrent(name) {
  S.current = name;
  for (const b of document.querySelectorAll('#list button')) b.setAttribute('aria-current', String(b.dataset.name === name));
}

const MODEL_ORDER = ['GFX/SPRINGER/SPRINGER.ES', 'GFX/SPRINGER/SKI.ES'];
function fillList() {
  const ul = $('#list');
  ul.innerHTML = '';
  if (!S.pak) return;
  const q = $('#filter').value.trim().toUpperCase();
  if (S.tab === 'hills') {
    for (const h of HILLS) {
      const files = hillFiles(h.stem, S.quality);
      if (!S.pak.has(files.near)) continue;
      const text = `${h.city} ${h.name} ${h.country}`;
      if (q && !text.toUpperCase().includes(q)) continue;
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.dataset.name = 'hill:' + h.stem;
      b.append(`${h.city} – ${h.name}`);
      const sm = document.createElement('small');
      sm.textContent = `${h.country} · K${h.k}`;
      b.append(sm);
      b.setAttribute('aria-current', String(b.dataset.name === S.current));
      b.onclick = () => loadHill(h.stem).catch(fail);
      li.appendChild(b);
      ul.appendChild(li);
    }
    return;
  }
  const isModel = (e) => e.name.endsWith('.ES');
  const isAsset = (e) => /\.(BMP|WAV|JPG)$/.test(e.name);
  const items = S.pak.list(S.tab === 'models' ? isModel : isAsset).filter((e) => !q || e.name.toUpperCase().includes(q));
  items.sort((a, b) => {
    const ia = MODEL_ORDER.indexOf(a.name), ib = MODEL_ORDER.indexOf(b.name);
    if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    return a.name.localeCompare(b.name);
  });
  let grp = '';
  for (const e of items) {
    const dir = e.name.split('/').slice(0, -1).join('/');
    if (dir !== grp) {
      grp = dir;
      const li = document.createElement('li');
      li.className = 'grp';
      li.textContent = dir || '/';
      ul.appendChild(li);
    }
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.dataset.name = e.name;
    b.innerHTML = '';
    b.append(e.name.split('/').pop());
    const sm = document.createElement('small');
    sm.textContent = e.size >= 1048576 ? (e.size / 1048576).toFixed(1) + ' MB' : Math.ceil(e.size / 1024) + ' KB';
    b.append(sm);
    b.setAttribute('aria-current', String(e.name === S.current));
    b.onclick = () => (S.tab === 'models' ? loadModel(e.name) : showAsset(e.name)).catch(fail);
    li.appendChild(b);
    ul.appendChild(li);
  }
}
$('#filter').addEventListener('input', fillList);
function setTab(t) {
  S.tab = t;
  $('#tabhills').setAttribute('aria-selected', String(t === 'hills'));
  $('#tabmodels').setAttribute('aria-selected', String(t === 'models'));
  $('#tabassets').setAttribute('aria-selected', String(t === 'assets'));
  fillList();
}
$('#tabhills').onclick = () => setTab('hills');
$('#tabmodels').onclick = () => setTab('models');
$('#tabassets').onclick = () => setTab('assets');

// ---------- assets (BMP / JPG / WAV play natively in the browser) ----------
let assetUrl = null;
function showView(kind) {
  $('#asset').hidden = kind !== 'asset';
  canvas.style.visibility = kind === 'asset' ? 'hidden' : 'visible';
  $('#controls').style.display = kind === 'asset' ? 'none' : '';
  $('#hillbar').style.display = kind === 'asset' ? 'none' : '';
  $('#hud').style.display = kind === 'asset' ? 'none' : '';
  $('#info').style.display = kind === 'asset' ? 'none' : '';
}
async function showAsset(name) {
  const data = await S.pak.get(name);
  if (assetUrl) URL.revokeObjectURL(assetUrl);
  const type = name.endsWith('.WAV') ? 'audio/wav' : name.endsWith('.JPG') ? 'image/jpeg' : 'image/bmp';
  assetUrl = URL.createObjectURL(new Blob([data], { type }));
  const box = $('#asset');
  box.innerHTML = '';
  const fig = document.createElement('figure');
  if (type === 'audio/wav') {
    const a = document.createElement('audio');
    a.controls = true; a.src = assetUrl; a.autoplay = true;
    fig.appendChild(a);
  } else {
    const img = document.createElement('img');
    img.src = assetUrl; img.alt = name;
    img.onload = () => { cap.textContent = `${name} · ${img.naturalWidth}×${img.naturalHeight}`; };
    img.onerror = () => { cap.textContent = `${name}: przeglądarka nie umie pokazać tego pliku`; };
    fig.appendChild(img);
  }
  const cap = document.createElement('figcaption');
  cap.textContent = name;
  fig.appendChild(cap);
  box.appendChild(fig);
  showView('asset');
  status(`${name} (${Math.ceil(data.length / 1024)} KB)`);
  markCurrent(name);
}

// ---------- controls ----------
$('#play').onclick = () => { S.playing = !S.playing; S.t0 = performance.now() - (S.frame / FPS) * 1000; $('#play').textContent = S.playing ? '❚❚' : '▶'; };
$('#scrub').oninput = (e) => { S.playing = false; $('#play').textContent = '▶'; showFrame(+e.target.value); };
$('#clip').onchange = (e) => { S.clip = +e.target.value; S.frame = 0; S.t0 = performance.now(); applyClip(); info(); };
$('#skis').onchange = () => { if (S.skis) S.skis.group.visible = $('#skis').checked; };

// ---------- opening the game ----------
function fail(e) { console.error(e); status('Błąd: ' + e.message); }

async function openPak(pak, label) {
  S.pak = pak;
  S.pakLabel = label;
  if ($('#demonote')) $('#demonote').hidden = !pak.demo;
  splash(pak).catch(() => {});
  K.cockpit = null; useCockpit();
  Cockpit.load(pak).then((k) => { if (S.pak === pak) { K.cockpit = k; useCockpit(); } }).catch(() => {});
  sfx?.stopAll();
  sfx = new Sound(pak);
  sfx.setEnabled($('#sound').checked);
  window.skoki.sfx = sfx;
  C.opponents = null; C.contest = null;
  // Countries (DATA/LAND.TXT) also label the player's own panel, not only competitions.
  loadOpponents().then(() => { if (S.pak === pak && !J.replay) hud(); }).catch(() => {});
  $('#empty').hidden = true;
  const models = pak.list((e) => e.name.endsWith('.ES')).length;
  const hills = HILLS.filter((h) => pak.has(hillFiles(h.stem).near)).length;
  status(`${label}: ${pak.entries.length} plików, ${models} modeli, ${hills} skoczni.`);
  fillList();
  S.quality = $('#quality').value;
  if (pak.has(hillFiles('ZAKOPANE', S.quality).near)) await loadHill('ZAKOPANE');
  else if (pak.has('GFX/SPRINGER/SPRINGER.ES')) await loadModel('GFX/SPRINGER/SPRINGER.ES');
  $('#play').textContent = S.playing ? '❚❚' : '▶';
}

// Picking the game. Errors and progress go to the status line and the start screen (on a phone the status line
// is below the game, out of sight).
function pickStatus(t, bad = false) {
  status(t);
  const m = $('#emptymsg');
  if (m) { m.textContent = t; m.classList.toggle('bad', bad); }
}
function openPicked(f, label) {
  if (!f) return;
  pickStatus(`Wczytywanie ${f.name} (${Math.round(f.size / 1e6)} MB)…`);
  Pak.fromAnyFile(f, (t) => pickStatus(t))
    .then(async (p) => { await openPak(p, label || f.name); rememberPak(p); })
    .catch((e) => { console.error(e); pickStatus(e.message || String(e), true); });
}

// ---------- the game file remembered in this browser ----------
// After the first pick the pak (already unpacked from a .zip) is kept in this browser's IndexedDB, so the next
// visit to the link starts and loads by itself. It never leaves the device. The browser may clear it (private
// mode, low storage, cleared site data): then the picker comes back.
const MEM = { db: 'skoki2002', store: 'files', key: 'packfile.pak' };
function memDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(MEM.db, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(MEM.store);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function memDo(mode, fn) {
  const db = await memDb();
  try {
    return await new Promise((res, rej) => {
      const t = db.transaction(MEM.store, mode);
      const q = fn(t.objectStore(MEM.store));
      t.oncomplete = () => res(q?.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  } finally { db.close(); }
}
// Two stores, tried in order: OPFS (the page's own folder on the device: the file is streamed in, no copy in
// memory; Chrome, Edge, Firefox, Safari 17+ where createWritable exists) and IndexedDB (a Blob record).
const OPFS_NAME = 'packfile.pak';
async function opfsDir() { return navigator.storage?.getDirectory ? navigator.storage.getDirectory() : null; }
async function rememberPak(pak) {
  if (!pak.blob) return;
  const mb = Math.round(pak.blob.size / 1e6);
  toast(`Zapamiętywanie gry w tej przeglądarce (${mb} MB)…`);
  await navigator.storage?.persist?.().catch(() => {});
  const errors = [];
  try {
    const dir = await opfsDir();
    if (!dir) throw new Error('brak OPFS');
    const fh = await dir.getFileHandle(OPFS_NAME, { create: true });
    if (!fh.createWritable) throw new Error('brak createWritable');
    const w = await fh.createWritable();
    await pak.blob.stream().pipeTo(w);
    const f = await fh.getFile();
    if (f.size !== pak.blob.size) throw new Error(`zapisano ${f.size} z ${pak.blob.size} B`);
    return remembered('OPFS');
  } catch (e) { errors.push('OPFS: ' + (e.message || e.name)); try { (await opfsDir())?.removeEntry(OPFS_NAME); } catch { /* none */ } }
  try {
    if (!window.indexedDB) throw new Error('brak IndexedDB');
    await memDo('readwrite', (st) => st.put({ blob: pak.blob, name: pak.label || 'packfile.pak', size: pak.blob.size, at: Date.now() }, MEM.key));
    return remembered('IndexedDB');
  } catch (e) { errors.push('IndexedDB: ' + (e.message || e.name)); }
  let room = '';
  try { const q = await navigator.storage.estimate(); room = ` Wolne miejsce dla strony: ${Math.round((q.quota - q.usage) / 1e6)} MB.`; } catch { /* unknown */ }
  console.warn('remember', errors);
  toast(`Nie udało się zapamiętać gry (${errors.join('; ')}).${room} Następnym razem trzeba będzie wskazać plik ponownie. Tryb prywatny i przeglądarki w aplikacjach często nie pozwalają zapisać.`, true, 15000);
  status(`Gry nie zapamiętano: ${errors.join('; ')}.${room}`);
}
function remembered(where) {
  $('#forgetbtn').hidden = false;
  toast('Gra zapamiętana w tej przeglądarce: przy następnym wejściu w link wczyta się sama.');
  status(`${$('#status').textContent} Zapamiętano (${where}): następnym razem gra wczyta się sama.`);
}
// What was remembered: { blob, name, size } from OPFS or IndexedDB, or null.
async function rememberedPak() {
  try {
    const dir = await opfsDir();
    if (dir) { const f = await (await dir.getFileHandle(OPFS_NAME)).getFile(); if (f.size > 1e6) return { blob: f, name: 'packfile.pak', size: f.size, where: 'OPFS' }; }
  } catch { /* not there */ }
  try { const m = window.indexedDB ? await memDo('readonly', (st) => st.get(MEM.key)) : null; return m ? { ...m, where: 'IndexedDB' } : null; } catch { return null; }
}
// A short message over the game (on a phone the status line is below it, out of sight).
function toast(text, bad = false, ms = 6000) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.toggle('bad', bad);
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, ms);
}
$('#toast')?.addEventListener('click', () => { $('#toast').hidden = true; });
$('#forgetbtn').onclick = async () => {
  try { await memDo('readwrite', (st) => st.delete(MEM.key)); } catch { /* nothing kept */ }
  try { await (await opfsDir())?.removeEntry(OPFS_NAME); } catch { /* nothing kept */ }
  $('#forgetbtn').hidden = true;
  status('Plik gry usunięty z tej przeglądarki. Przy następnym wejściu trzeba go wskazać ponownie.');
};
window.skoki.rememberedPak = rememberedPak;

// Demo mode (demo.js): hills, jumper, opponents and sounds generated in the browser, for players without the
// game files. The published page starts with it when this browser has no remembered game.
async function startDemo() {
  await openPak(new DemoPak(), 'Tryb demo');
  $('#demonote').hidden = false;
  toast('Tryb demo: grafika i dźwięki wygenerowane przez silnik. Dotknij ekranu, aby skoczyć.', false, 6000);
}
$('#demobtn')?.addEventListener('click', () => startDemo());
window.skoki.startDemo = startDemo;
window.skoki.loadModel = loadModel;
window.skoki.modelPose = (clip, f) => { S.clip = clip; applyClip(); showFrame(f); };
$('#pickdir').addEventListener('change', (e) => {
  const f = [...e.target.files].find((x) => x.name.toLowerCase() === 'packfile.pak');
  if (!f) { pickStatus('W tym folderze nie ma pliku packfile.pak. Wskaż folder z zainstalowaną grą (z podfolderem „anderes”).', true); return; }
  openPicked(f, f.webkitRelativePath || f.name);
});
// Android may close the browser tab while its file picker is open (to free memory; often in browsers opened from
// another app, such as the Claude app's link view): the page then loads again from scratch and the chosen file is
// lost. A mark in sessionStorage (it survives that reload in the same tab) lets the page say so.
const PICK_MARK = 'skoki.picking';
function pickMark(on) { try { on ? sessionStorage.setItem(PICK_MARK, String(Date.now())) : sessionStorage.removeItem(PICK_MARK); } catch { /* no storage */ } }
function pickReloaded() {
  try { const t = +sessionStorage.getItem(PICK_MARK); pickMark(false); return t > 0 && Date.now() - t < 15 * 60e3; } catch { return false; }
}
const ANDROID = /Android/i.test(navigator.userAgent);
// Opens this page in the full Chrome app (an Android intent link); elsewhere it is hidden.
function chromeLink() {
  const a = $('#openchrome');
  if (!a) return;
  // Not inside a frame (the claude.ai preview): there the frame's own address would open, not the game page.
  let top = false;
  try { top = window.top === window; } catch { /* cross-origin frame */ }
  a.hidden = !(ANDROID && window.SKOKI_PUBLISHED === true && top);
  $('#openhint').hidden = a.hidden;
  a.href = `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(location.href)};end`;
}
chromeLink();
for (const id of ['#pickfile', '#pickfile2', '#pickdir']) {
  const el = $(id);
  if (!el) continue;
  el.addEventListener('click', () => { pickMark(true); if (id === '#pickfile2') pickStatus('Wybierz plik packfile.pak (albo .zip z grą)…'); });
  el.addEventListener('cancel', () => { pickMark(false); pickStatus('Nie wybrano pliku. Dotknij „Wybierz plik gry” i wskaż packfile.pak.'); });
  if (id !== '#pickdir') el.addEventListener('change', (e) => { pickMark(false); openPicked(e.target.files[0]); e.target.value = ''; });
}
$('#pickdir')?.addEventListener('change', () => pickMark(false));

// Dev / test mode: a local copy served next to the page as game/packfile.pak (never published).
// The published page (artifact.html) sets SKOKI_PUBLISHED and always starts from the picker.
(async () => {
  if (window.SKOKI_PUBLISHED) {
    // The published page: start at once with the game file this browser remembered, if any.
    const m = await rememberedPak();
    if (!m?.blob) {
      // No game kept here: play the demo at once, unless the page was just reloaded while the file picker was
      // open (then say so, so the player can retry the pick or move to Chrome).
      if (!pickReloaded()) { startDemo(); return; }
      $('#openhint').hidden = true;
      pickStatus('Przeglądarka zamknęła stronę w trakcie wybierania pliku (telefonowi zabrakło pamięci) i plik nie dotarł do gry. '
        + (ANDROID ? 'Otwórz grę w aplikacji Chrome przyciskiem poniżej i wskaż plik tam, albo graj w demo.' : 'Otwórz link w głównej przeglądarce i wskaż plik ponownie, albo graj w demo.'), true);
      return;
    }
    pickStatus(`Wczytywanie zapamiętanej gry (${Math.round(m.size / 1e6)} MB)…`);
    $('#forgetbtn').hidden = false;
    try { const p = await Pak.fromFile(m.blob); p.blob = m.blob; await openPak(p, `${m.name} (zapamiętany, ${m.where})`); } catch (e) { pickStatus('Zapamiętany plik nie działa: wskaż go ponownie. ' + (e.message || ''), true); }
    return;
  }
  try {
    const r = await fetch('game/packfile.pak', { method: 'HEAD' });
    if (r.ok && +r.headers.get('content-length') > 1e6) await openPak(await Pak.fromUrl('game/packfile.pak'), 'game/packfile.pak');
  } catch { /* no local copy */ }
})().catch(fail);


// ---------- scenery: the cable car and birds ----------
// GFX/RAMPS/BERGBAHN.ES ("mountain railway") is a red train in the near-model units of a hill, 10 frames
// (8-byte frames, es.js) that bring it along its track to the station, slowing down. ski2002.exe loads it
// without saying for which hill; its position lies only inside the near model of Zakopane, on the track
// there, so it is shown where it fits (checked by the bounds, not by name). Our timing: 24 s in, 10 s at the
// station, 24 s out (the frames backwards), 10 s away. No sound: SOUND/GAME/SKILIFT.WAV may be a ski lift.
// GFX/EFFECTS/BIRD.ES: one bird (wingspan 1348 units), 10 wing-beat frames. A few circle above the hill.
const LIFT_T = { move: 24, wait: 10 };
const BIRD_SPAN_M = 1.4;
function esBounds(es) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const m of es.meshes) {
    if (m.animated) continue;
    const s = m.staticPositions;
    for (let i = 0; i < m.positionCount; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], s[i * 6 + k]); mx[k] = Math.max(mx[k], s[i * 6 + k]); }
  }
  return { mn, mx };
}
async function addScenery(h) {
  const sc = { lift: null, birds: [], t0: performance.now() };
  h.scenery = sc;
  if (S.pak.has('GFX/RAMPS/BERGBAHN.ES')) {
    const es = parseES(await S.pak.get('GFX/RAMPS/BERGBAHN.ES'));
    const m = es.meshes[0], c = m.center, b = esBounds(h.near);
    if (m && c.every((v, k) => v >= b.mn[k] && v <= b.mx[k])) {
      sc.lift = buildMesh(es, m, { scale: 1 / NEAR_UNITS_PER_M });
      sc.lift.frustumCulled = false;
      h.group.add(sc.lift);
    }
  }
  if (S.pak.has('GFX/EFFECTS/BIRD.ES')) {
    const es = parseES(await S.pak.get('GFX/EFFECTS/BIRD.ES'));
    for (let i = 0; i < 5; i++) {
      const o = buildMesh(es, es.meshes[0], { scale: BIRD_SPAN_M / 1348 });
      o.frustumCulled = false;
      // Circle: centre along the landing hill, 25..45 m over the snow, radius 25..55 m, 7..10 m/s.
      const cx = h.hill.k * (0.2 + Math.random() * 0.7);
      o.userData.fly = { cx, cy: profileY(h.pts, cx) + 25 + Math.random() * 20, cz: (Math.random() - 0.5) * 60, r: 25 + Math.random() * 30, w: (7 + Math.random() * 3) / 40 * (Math.random() < 0.5 ? -1 : 1), a: Math.random() * 6.3, flap: Math.random() * 10 };
      o.userData.fly.w /= o.userData.fly.r / 40;
      h.group.add(o);
      sc.birds.push(o);
    }
  }
}
function sceneryTick(h, now, dt) {
  const sc = h?.scenery;
  if (!sc) return;
  if (sc.lift) {
    const T = 2 * (LIFT_T.move + LIFT_T.wait), t = ((now - sc.t0) / 1000) % T;
    const last = sc.lift.userData.mesh.frameCount - 1;
    const f = t < LIFT_T.move ? (t / LIFT_T.move) * last : t < LIFT_T.move + LIFT_T.wait ? last
      : t < 2 * LIFT_T.move + LIFT_T.wait ? (1 - (t - LIFT_T.move - LIFT_T.wait) / LIFT_T.move) * last : 0;
    setFrame(sc.lift, Math.round(f * 50) / 50);
    sc.liftFrame = f;
  }
  for (const o of sc.birds) {
    const f = o.userData.fly;
    f.a += f.w * dt;
    const x = f.cx + Math.cos(f.a) * f.r, z = f.cz + Math.sin(f.a) * f.r;
    o.position.set(x, f.cy + Math.sin(f.a * 2.3) * 2, z);
    // Fly along the circle: the model's nose is +z; heading = tangent of the circle.
    o.rotation.y = Math.atan2(-Math.sin(f.a) * Math.sign(f.w), Math.cos(f.a) * Math.sign(f.w));
    f.flap = (f.flap + dt * 12) % o.userData.mesh.frameCount;
    setFrame(o, Math.floor(f.flap));
  }
}

// ---------- loop ----------
renderer.setAnimationLoop(() => {
  if (S.mode === 'model' && S.model && S.playing) {
    const c = S.model.clips[S.clip];
    if (c.frames > 1) {
      const f = Math.floor(((performance.now() - S.t0) / 1000) * FPS) % c.frames;
      if (f !== S.frame) showFrame(f);
    }
  }
  if (S.mode === 'hill' && S.hill) {
    const now = performance.now();
    crowdTick(S.hill.crowd, Math.min(0.1, (now - (S.hill.crowdLast || now)) / 1000));
    S.hill.crowdLast = now;
    if (PD.group) podiumTick(now);
    else if (J.replay) stepReplay(now); else stepJump(now);
    if (S.hill?.jumper) dressJumper(jumperOnScreen());
    const sdt = Math.min(0.1, (now - (S.snowLast || now)) / 1000);
    snowTick(sdt);
    sceneryTick(S.hill, now, sdt);
    S.snowLast = now;
  }
  drawCockpit();
  controls.update();
  renderer.render(scene, camera);
});

// ---------- touch and mouse on the picture ----------
// Like the game's mouse: a tap / click on the picture is the jump button (start at the gate, take-off on the
// in-run, telemark in the air); in the air a vertical drag leans the jumper (up = forward, like ▲), measured
// from where the finger went down, full lean at DRAG_FULL px. Start and take-off fire on the touch itself
// (timing matters); in the air the telemark fires on release, so a drag does not land the jumper by accident.
// On a hill the camera moves with two fingers (pinch / turn) or the right mouse button.
const PT = { id: null, x0: 0, y0: 0, moved: false, pressed: false, lean: 0 };
const DRAG_FULL = 70, TAP_SLOP = 10;
const pointerPhase = () => (J.replay ? 'replay' : J.jump?.phase || 'none');
canvas.addEventListener('pointerdown', (e) => {
  if (S.mode !== 'hill' || !S.hill || PD.group || !e.isPrimary || e.button > 0) return;
  PT.id = e.pointerId; PT.x0 = e.clientX; PT.y0 = e.clientY; PT.moved = false; PT.pressed = false; PT.lean = 0;
  $('#touchhint').hidden = true;
  canvas.setPointerCapture?.(e.pointerId);
  if (pointerPhase() !== 'flight') { startOrPress(); PT.pressed = true; }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== PT.id) return;
  const dx = e.clientX - PT.x0, dy = PT.y0 - e.clientY;
  if (Math.hypot(dx, dy) > TAP_SLOP) PT.moved = true;
  PT.lean = pointerPhase() === 'flight' && PT.moved ? Math.max(-1, Math.min(1, dy / DRAG_FULL)) : 0;
});
const pointerEnd = (e) => {
  if (e.pointerId !== PT.id) return;
  if (e.type === 'pointerup' && !PT.moved && !PT.pressed && pointerPhase() === 'flight') startOrPress();
  PT.id = null; PT.lean = 0;
};
canvas.addEventListener('pointerup', pointerEnd);
canvas.addEventListener('pointercancel', pointerEnd);
function hillControls(on) {
  controls.mouseButtons = on ? { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE } : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = on ? { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE } : { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
}
canvas.addEventListener('contextmenu', (e) => { if (S.mode === 'hill') e.preventDefault(); });
const coarse = matchMedia('(pointer: coarse)');
// First hill on a touch screen: how to play, for 7 s (a tap closes it).
function touchHint() {
  if (!coarse.matches || S.hintShown) return;
  S.hintShown = true;
  const el = $('#touchhint');
  el.hidden = false;
  const close = () => { el.hidden = true; };
  el.onclick = close;
  setTimeout(close, 7000);
}
window.skoki.PT = PT;

// The menu voice (SOUND/MENU/MALYSZ.WAV) once per page, at the first touch or key after the pak opens: browsers
// play no sound before a user gesture, so it cannot come with the title picture itself.
function hello() {
  if (!sfx || S.helloDone) return;
  S.helloDone = true;
  sfx.unlock();
  if ($('#sound').checked) sfx.play('hello', { volume: 0.9 });
}
addEventListener('pointerdown', hello, { capture: true });
addEventListener('keydown', hello, { capture: true });
window.skoki.hello = () => S.helloDone;

// Small screens: compact jump bar (index.html), the rest behind "⋯".
const compactMq = matchMedia('(max-width: 760px), (max-height: 500px) and (orientation: landscape)');
const compactNow = () => document.body.classList.toggle('compact', compactMq.matches);
compactMq.addEventListener('change', compactNow);
compactNow();
$('#listbtn').onclick = () => $('aside').scrollIntoView({ behavior: 'smooth' });
$('#morebtn').onclick = () => { const open = $('#hillbar').classList.toggle('open'); $('#morebtn').setAttribute('aria-expanded', open); };

// Space is the jump key: do not leave the focus on a toolbar checkbox, where Space would toggle it instead.
$('#hillbar').addEventListener('change', (e) => { if (e.target.type === 'checkbox') e.target.blur(); });

// The results table must end above the bottom bars (#controls on a hill, #hillbar otherwise), whose height
// depends on how their buttons wrap.
if (window.ResizeObserver) {
  const bars = ['#controls', '#hillbar'].map($);
  const ro = new ResizeObserver(() => {
    const h = Math.max(...bars.map((b) => b.getBoundingClientRect().height));
    document.documentElement.style.setProperty('--ctlh', `${Math.ceil(h || 98)}px`);
  });
  bars.forEach((b) => ro.observe(b));
}
