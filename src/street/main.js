// Street-view test scene: one finished Kochi street, built to the visual brief, separate from the game.
// Open /heyauto/streetview.html. ?still freezes time (for screenshots).
import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, ToneMappingEffect, ToneMappingMode, HueSaturationEffect, BrightnessContrastEffect, SMAAEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { loadHumans, createHuman, updateHumans } from '../humans.js';
import {
  PAL, paint, at, merge, rbox, sphere, cyl, treeGeometry, bushGeometry, palmGeometry, autoGeometry, scooterGeometry, carGeometry, busGeometry,
  cartGeometry, poleGeometry, cable, railingGeometry, compoundWallGeometry, buildingGeometry,
} from './models.js';

const STILL = new URLSearchParams(location.search).has('still');
// signs are drawn into canvases: wait for the Malayalam fonts first
await Promise.all(['800 40px "Anek Malayalam"', '700 40px "Anek Malayalam"', '700 20px "Baloo Chettan 2"'].map((f) => document.fonts.load(f).catch(() => {})));
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;      // soft shadow edges
renderer.toneMapping = THREE.NoToneMapping;             // tone mapping happens once, in the effect chain
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 900);

// ---------- sky, fog, light ----------
const HORIZON = new THREE.Color('#d4e8f6');
scene.fog = new THREE.Fog(HORIZON, 180, 640);
const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color('#4f9be3') }, mid: { value: new THREE.Color(PAL.sky) }, horizon: { value: HORIZON } },
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform vec3 top, mid, horizon; varying vec3 vP;
    void main(){ float h = normalize(vP).y; vec3 c = mix(horizon, mid, smoothstep(0.0, 0.18, h)); c = mix(c, top, smoothstep(0.18, 0.7, h)); gl_FragColor = vec4(c, 1.0); }`,
}));
scene.add(sky);
// soft clouds: a few big, flat-bottomed puffs
{
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  for (let k = 0; k < 9; k++) {
    const cx = 50 + k * 19 + Math.sin(k * 2.1) * 10, cy = 150 - Math.sin((k / 8) * Math.PI) * 50, r = 34 + Math.sin(k * 1.7) * 10;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.7, 'rgba(255,255,255,0.75)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill();
  }
  x.clearRect(0, 170, 256, 86);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  for (const [px, py, pz, s] of [[-180, 120, -520, 220], [140, 150, -600, 260], [320, 100, -420, 180], [-380, 160, -380, 200], [40, 200, -700, 300]]) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, fog: false, depthWrite: false, opacity: 0.92 }));
    sp.position.set(px, py, pz); sp.scale.set(s, s * 0.6, 1); scene.add(sp);
  }
}
// warm morning sun from the left, about 38° up; a strong cool sky fill so shadows read blue
const sun = new THREE.DirectionalLight('#FFD9A8', 3.4);
sun.position.set(-60, 52, -18);
sun.target.position.set(0, 0, -30);
scene.add(sun, sun.target);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 220 });
sun.shadow.radius = 7; sun.shadow.blurSamples = 20; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
const hemi = new THREE.HemisphereLight('#a6c6f2', '#8a735f', 3.6);
scene.add(hemi);
// a little extra cool light in the shade, so shadows stay blue rather than black
scene.add(new THREE.AmbientLight('#8fb2f0', 0.7));

// ---------- one material for every vertex-coloured model ----------
const vc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
const add = (geo, { cast = true, receive = true, mat = vc } = {}) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; scene.add(m); return m; };
function instanced(geo, list, { cast = true, receive = true, colors = null } = {}) {
  const im = new THREE.InstancedMesh(geo, vc, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  list.forEach(([x, y, z, ry = 0, sc = 1], i) => im.setMatrixAt(i, m.compose(p.set(x, y, z), q.setFromEuler(e.set(0, ry, 0)), s.setScalar(sc))));
  if (colors) colors.forEach((c, i) => im.setColorAt(i, new THREE.Color(c)));
  im.castShadow = cast; im.receiveShadow = receive; scene.add(im);
  return im;
}

// ---------- layout ----------
// The road runs along z; the camera looks down −z. Road half width 5, kerb 0.3, footpath to 8.8.
const ROAD = 5, KERB = 0.3, FOOT = 3.5, FAR = -420, NEAR = 30;
const FP0 = ROAD + KERB, FP1 = FP0 + FOOT;

// road: smooth, dark purple-grey, a gentle crown of colour at the edges, clean white markings
{
  const g = new THREE.PlaneGeometry(ROAD * 2, NEAR - FAR, 1, 1).rotateX(-Math.PI / 2);
  // asphalt is so dark that sky light barely lifts it: a faint blue glow of its own keeps its shade blue, not black
  const roadMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, emissive: '#26335c', emissiveIntensity: 0.55 });
  add(paint(at(g, 0, 0, (NEAR + FAR) / 2), PAL.road), { cast: false, mat: roadMat });
  const marks = [];
  for (let z = NEAR; z > FAR; z -= 6) marks.push(paint(at(rbox(0.16, 0.02, 3, 0.01, 1), 0, 0.012, z - 1.5), '#f4f2ec'));
  for (const x of [-ROAD + 0.35, ROAD - 0.35]) marks.push(paint(at(rbox(0.14, 0.02, NEAR - FAR, 0.01, 1), x, 0.012, (NEAR + FAR) / 2), '#f4f2ec'));
  // a zebra crossing and a stop line ahead
  for (let k = 0; k < 8; k++) marks.push(paint(at(rbox(0.6, 0.02, 3.2, 0.01, 1), -4.2 + k * 1.2, 0.013, -72), '#f4f2ec'));
  marks.push(paint(at(rbox(4.6, 0.02, 0.3, 0.01, 1), -2.5, 0.013, -68.6), '#f4f2ec'));
  // a few soft patches, just a shade off the road colour
  for (const [x, z, w, d] of [[-2.2, -26, 2.4, 1.6], [2.6, -48, 1.8, 2.6], [-1.2, -95, 3, 1.4]]) marks.push(paint(at(rbox(w, 0.01, d, 0.01, 1), x, 0.006, z), '#55525c'));
  add(merge(marks), { cast: false });
}
// kerbs: chunky 1 m blocks, 0.3 m high, black and yellow
{
  const list = [], cols = [];
  for (const side of [-1, 1]) for (let z = NEAR, k = 0; z > FAR; z -= 1.0, k++) { list.push([side * (ROAD + KERB / 2), KERB / 2, z - 0.5]); cols.push(k % 2 ? PAL.ink : PAL.yellow); }
  instanced(paint(rbox(KERB, KERB, 0.97, 0.05, 2), '#ffffff'), list, { colors: cols });
}
// footpath: large pale slabs with visible gaps, on a darker bed
{
  const list = [], cols = [];
  const slab = 1.15, gap = 0.07;
  for (const side of [-1, 1]) {
    add(paint(at(rbox(FOOT + 0.2, KERB - 0.04, NEAR - FAR, 0.03, 1), side * (FP0 + FOOT / 2), (KERB - 0.04) / 2, (NEAR + FAR) / 2), '#9e9385'), { cast: false });
    for (let z = NEAR, k = 0; z > FAR; z -= slab + gap, k++) for (let c = 0; c < 3; c++) {
      if ((k * 7 + c * 3) % 41 === 0) continue;                 // a missing slab: an open drain gap
      list.push([side * (FP0 + gap + slab / 2 + c * (slab + gap) - 0.02), KERB - 0.03, z]);
      const v = 0.94 + (((k * 13 + c * 7) % 9) / 9) * 0.08;
      cols.push(new THREE.Color(PAL.foot).multiplyScalar(v));
    }
  }
  instanced(paint(rbox(slab, 0.08, slab, 0.025, 2), '#ffffff'), list, { cast: false, colors: cols });
}
// beyond the footpath: packed earth and gravel up to the buildings (no lawns)
for (const side of [-1, 1]) add(paint(at(new THREE.PlaneGeometry(60, NEAR - FAR).rotateX(-Math.PI / 2), side * (FP1 + 30), 0.02, (NEAR + FAR) / 2), '#b9a88f'), { cast: false });

// ---------- trees: six each side, canopies nearly meeting over the road ----------
const treeZ = [-3, -15, -27, -39, -51, -63];
for (const side of [-1, 1]) treeZ.forEach((z, i) => {
  const t = add(treeGeometry(i * 2 + (side > 0 ? 11 : 3), 1.0));
  // the model leans toward +x; turn it to lean over the road
  t.position.set(side * (FP0 + 0.9), KERB, z + (side > 0 ? 5 : 0));
  t.rotation.y = side > 0 ? Math.PI : 0;
  t.scale.setScalar(1.05 + (i % 3) * 0.06);
  // tree pit with a low bush
  add(paint(at(rbox(1.5, 0.1, 1.5, 0.04), side * (FP0 + 0.9), KERB + 0.02, z + (side > 0 ? 5 : 0)), '#6b5b4a'), { cast: false });
});
// further down the road: more trees, smaller in the distance
const farTrees = [];
for (const side of [-1, 1]) for (let z = -78; z > -330; z -= 13) farTrees.push([side * (FP0 + 0.9), KERB, z + (side > 0 ? 6 : 0), side > 0 ? Math.PI : 0, 0.95]);
instanced(treeGeometry(21, 1.0, [12, 8]), farTrees);   // far trees need fewer facets
// palms and bushes behind the walls
instanced(palmGeometry(3), [[13.5, 0, -6, 0.4, 1], [-15, 0, -44, 2, 0.95], [16, 0, -58, 1.2, 1.05], [-14, 0, -92, 0.3, 1], [15, 0, -120, 2.5, 1]]);
instanced(bushGeometry(4), [[10.0, 0, -2], [10.2, 0, -9, 1], [10.0, 0, -16, 2], [-10.4, 0, -40, 0.5], [-10.3, 0, -46], [10.2, 0, -35]]);

// ---------- buildings ----------
const WALLS = [PAL.cream, PAL.peach, PAL.mint, PAL.paleBlue, PAL.pink, PAL.ochre];
function building(side, z, opts) {
  const m = add(buildingGeometry(opts));
  // the model's road face is −x; on the left side turn it round to face +x
  m.position.set(side * (FP1 + 0.6 + opts.d / 2), 0, z);
  m.rotation.y = side > 0 ? 0 : Math.PI;
  return m;
}
// left side: three shopfronts near the camera, then a run of mixed buildings
const SHOPS = [
  { ml: 'കായൽ ടീ സ്റ്റാൾ', en: 'KAYAL TEA STALL', bg: '#1f7a4d', fg: '#fff6d8', awn: ['#1f7a4d', '#f7f2e6'], col: PAL.mint, goods: 'tea' },
  { ml: 'ഹരിത ബേക്കേഴ്സ്', en: 'HARITHA BAKERS', bg: '#c4573a', fg: '#fff3e0', awn: ['#e8463a', '#f7f2e6'], col: PAL.peach, goods: 'bakery' },
  { ml: 'പൊന്നൂസ് ഫാൻസി & സ്റ്റോഴ്സ്', en: 'PONNOOS FANCY & STORES', bg: '#2a4f9e', fg: '#ffe066', awn: ['#2a4f9e', '#ffc61a'], col: PAL.cream, goods: 'store' },
];
const signMats = [];
function signTex(s, w = 1024, h = 256) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  x.fillStyle = s.bg; x.beginPath(); x.roundRect(0, 0, w, h, 26); x.fill();
  x.strokeStyle = s.fg; x.lineWidth = 8; x.beginPath(); x.roundRect(14, 14, w - 28, h - 28, 18); x.stroke();
  x.fillStyle = s.fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `800 ${h * 0.34}px "Anek Malayalam", "Manjari", sans-serif`; x.fillText(s.ml, w / 2, h * 0.4, w * 0.9);
  x.font = `700 ${h * 0.17}px "Anek Malayalam", sans-serif`; x.fillText(s.en, w / 2, h * 0.76, w * 0.85);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function stripeTex(a, b) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d');
  for (let k = 0; k < 8; k++) { x.fillStyle = k % 2 ? b : a; x.fillRect(k * 32, 0, 32, 64); }
  // scalloped edge
  x.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 8; k++) { x.beginPath(); x.arc(k * 32 + 16, 64, 12, Math.PI, 0); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
  return t;
}
function shutterTex() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const x = c.getContext('2d');
  for (let y = 0; y < 256; y += 8) { x.fillStyle = '#8d9298'; x.fillRect(0, y, 64, 5); x.fillStyle = '#6c7177'; x.fillRect(0, y + 5, 64, 3); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapT = THREE.RepeatWrapping;
  return t;
}
const shutterMat = new THREE.MeshStandardMaterial({ map: shutterTex(), roughness: 0.6, metalness: 0.2 });
function shopfront(z, s, i) {
  const W = 7, D = 9, x0 = -(FP1 + 0.6);
  // the building above: two floors, home over shop
  building(-1, z, { w: W, d: D, floors: 2 + (i % 2), col: s.col, roof: i === 1 ? 'tile' : 'flat', seed: 40 + i, shopFloor: true, balcony: i !== 1 });
  // the shop opening: a dark interior, the shutter rolled half up, a step, a counter of goods
  const face = x0 + 0.01;
  add(paint(at(rbox(0.3, 2.7, W - 1.2, 0.05), face - 0.05, 1.45, z), '#2a2522'), { cast: false });
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(W - 1.4, 0.9), shutterMat);
  sh.position.set(face + 0.12, 2.5, z); sh.rotation.y = Math.PI / 2; scene.add(sh);
  add(paint(at(rbox(0.6, 0.18, W - 0.6, 0.05), face + 0.3, 0.09, z), '#c9c0b0'), { cast: false });              // step
  add(paint(at(rbox(0.9, 0.9, W - 2.4, 0.08), face + 0.6, 0.62, z), '#9b6a45'));                               // counter
  const goods = [];
  for (let k = 0; k < 14; k++) {
    const gz = z - (W - 2.8) / 2 + (k * (W - 2.8)) / 13;
    if (s.goods === 'tea') goods.push(paint(at(cyl(0.12, 0.12, 0.3, 12), face + 0.6, 1.22, gz), k % 3 ? '#e8e2d6' : '#cfa64a'));
    else if (s.goods === 'bakery') goods.push(paint(at(rbox(0.5, 0.36, 0.34, 0.1), face + 0.6, 1.25, gz), k % 2 ? '#f3d28a' : '#e9a65a'));
    else goods.push(paint(at(rbox(0.3, 0.42, 0.3, 0.06), face + 0.6, 1.28, gz), ['#e8463a', '#3d6fb5', '#f2b51e', '#7fb832'][k % 4]));
  }
  if (s.goods === 'tea') { goods.push(paint(at(cyl(0.28, 0.32, 0.7, 18), face + 0.6, 1.42, z + 2.3), '#c0c4c8')); goods.push(paint(at(sphere(0.1, 10, 8), face + 0.6, 1.85, z + 2.3), '#c0c4c8')); }
  add(merge(goods));
  // the signboard over the opening (Malayalam with English below), and a striped awning
  const sm = new THREE.MeshStandardMaterial({ map: signTex(s), roughness: 0.55 });
  signMats.push(sm);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.6, 1.3), sm);
  sign.position.set(face + 0.08, 3.55, z); sign.rotation.y = Math.PI / 2; sign.castShadow = true; scene.add(sign);
  add(paint(at(rbox(0.12, 1.42, W - 0.48, 0.04), face + 0.01, 3.55, z), '#f7f5ef'));
  const awn = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.4, 1.5), new THREE.MeshStandardMaterial({ map: stripeTex(...s.awn), roughness: 0.8, side: THREE.DoubleSide, alphaTest: 0.5 }));
  awn.material.map.repeat.set(3, 1);
  awn.position.set(face + 0.72, 2.62, z); awn.rotation.set(0, Math.PI / 2, 0); awn.rotateX(-1.05); awn.castShadow = true; awn.receiveShadow = true; scene.add(awn);
}
// right side: a compound wall with a green railing in front of a house, then shops and blocks
function rightSide() {
  const wall = add(compoundWallGeometry(22, PAL.cream));
  wall.position.set(FP1 + 0.3, 0, 4);
  const rail = add(railingGeometry(20, 0.7));
  rail.position.set(FP1 + 0.3, 1.7, 3);
  building(1, -6, { w: 13, d: 10, floors: 2, col: PAL.paleBlue, roof: 'tile', seed: 7, balcony: true }).position.x += 3;
  let z = -24;
  const specs = [[9, 3, PAL.pink, 'flat', true], [8, 2, PAL.ochre, 'tile', false], [12, 4, PAL.cream, 'flat', true], [7, 2, PAL.mint, 'tile', false], [10, 3, PAL.peach, 'flat', true], [9, 4, PAL.paleBlue, 'flat', true], [8, 2, PAL.pink, 'tile', false], [11, 3, PAL.cream, 'flat', true]];
  for (let k = 0; z > -330; k++) {
    const [w, f, col, roof, bal] = specs[k % specs.length];
    building(1, z - w / 2, { w, d: 9, floors: f, col: WALLS[(k * 5 + 2) % WALLS.length] ?? col, roof: f <= 2 ? roof : 'flat', seed: 100 + k, balcony: bal, shopFloor: k % 3 === 0 });
    z -= w + 0.6;
  }
}
function leftSide() {
  SHOPS.forEach((s, i) => shopfront(-6 - i * 7.6, s, i));
  // a compound wall with a gate after the shops
  const wall = add(compoundWallGeometry(12, PAL.peach));
  wall.position.set(-(FP1 + 0.3), 0, -29);
  building(-1, -36, { w: 11, d: 10, floors: 2, col: PAL.cream, roof: 'tile', seed: 9, balcony: false }).position.x -= 3;
  let z = -44;
  const fl = [3, 2, 4, 3, 2, 3, 4, 2];
  for (let k = 0; z > -330; k++) {
    const w = 7 + ((k * 3) % 5);
    building(-1, z - w / 2, { w, d: 9, floors: fl[k % fl.length], col: WALLS[(k * 7 + 1) % WALLS.length], roof: fl[k % fl.length] <= 2 && k % 2 ? 'tile' : 'flat', seed: 200 + k, balcony: k % 2 === 0, shopFloor: k % 2 === 1 });
    z -= w + 0.6;
  }
}
rightSide(); leftSide();
// the near-camera end: buildings behind us so the street doesn't stop
building(-1, 12, { w: 12, d: 9, floors: 3, col: PAL.ochre, seed: 300, balcony: true });
building(1, 20, { w: 10, d: 9, floors: 2, col: PAL.mint, roof: 'tile', seed: 301 });

// ---------- street items ----------
// electric poles on the right footpath, every 27 m, with sagging cables, and one cable across the road
{
  const poles = [];
  for (let z = 8; z > -330; z -= 27) poles.push([FP0 + 0.35, KERB, z, Math.PI]);
  instanced(poleGeometry(), poles);
  const cables = [];
  for (let k = 0; k < poles.length - 1; k++) for (const dx of [-0.8, 0, 0.8]) {
    const a = poles[k], b = poles[k + 1];
    cables.push(cable([a[0] + dx, 8.18, a[2]], [b[0] + dx, 8.18, b[2]], 0.9 + (dx === 0 ? 0.25 : 0)));
  }
  cables.push(cable([FP0 + 0.35, 8.1, -19], [-(FP1 + 0.4), 6.2, -21], 1.1));
  cables.push(cable([FP0 + 0.35, 7.9, -46], [-(FP1 + 0.4), 6.0, -48], 1.2));
  add(merge(cables), { receive: false });
}
// green railing along the right footpath edge for a stretch
{ const r = add(railingGeometry(18, 0.9)); r.position.set(FP0 + 0.12, KERB, -8); }
// fruit cart on the left footpath, by the shops
{ const c = add(cartGeometry()); c.position.set(-(FP0 + 1.4), KERB, -11.5); c.rotation.y = Math.PI / 2 + 0.2; }
// parked scooters: a tight row against the left kerb, outside the shops
const SC = ['#c62828', '#1565c0', '#f2f2ea', '#2e2e34'];
SC.forEach((col, k) => { const s = add(scooterGeometry(col)); s.position.set(ROAD - 0.75, 0, -9.5 - k * 0.95); s.rotation.set(0, -Math.PI / 2 - 0.55, -0.1); });
// a bus shelter on the right, and a hoarding high on a wall
{
  const P = [];
  for (const dz of [-1.6, 1.6]) P.push(paint(at(cyl(0.06, 0.06, 2.6, 10), FP1 - 0.5, KERB + 1.3, -44 + dz), '#5d6168'));
  P.push(paint(at(rbox(1.6, 0.12, 4.0, 0.05), FP1 - 0.9, KERB + 2.65, -44, 0, 0, 0.08), '#2a4f9e'));
  P.push(paint(at(rbox(0.4, 0.08, 3.2, 0.04), FP1 - 0.6, KERB + 0.5, -44), '#c9c0b0'));
  add(merge(P));
}

// ---------- the player's auto, with a driver, and two moving vehicles ----------
const auto = add(autoGeometry());
auto.position.set(-2.4, 0, 0); auto.rotation.y = Math.PI;
// the back panel: quote and number plate
function backTex() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const x = c.getContext('2d');
  x.fillStyle = PAL.ink; x.fillRect(0, 0, 512, 256);
  x.fillStyle = PAL.yellow; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '800 54px "Anek Malayalam", "Manjari", sans-serif'; x.fillText('അമ്മയുടെ അനുഗ്രഹം', 256, 70, 470);
  x.fillStyle = '#f7f5ef'; x.beginPath(); x.roundRect(146, 150, 220, 70, 10); x.fill();
  x.strokeStyle = '#1e1c26'; x.lineWidth = 4; x.stroke();
  x.fillStyle = '#1e1c26'; x.font = '800 40px "Anek Malayalam", sans-serif'; x.fillText('KL 07 AU 4321', 256, 187, 200);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const back = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), new THREE.MeshStandardMaterial({ map: null, roughness: 0.6 }));
back.position.set(0, 0.66, -1.262); back.rotation.y = Math.PI; auto.add(back);
const others = [];
{
  const a2 = add(autoGeometry({ body: '#2e8b57', lower: PAL.ink })); a2.position.set(2.5, 0, -40); a2.userData.v = 7.5; others.push(a2);
  const bus = add(busGeometry()); bus.position.set(2.6, 0, -120); bus.userData.v = 9; others.push(bus);
  const car = add(carGeometry('#d84a3a')); car.position.set(-2.5, 0, -34); car.rotation.y = Math.PI; car.userData.v = -6; others.push(car);
}

// ---------- people: twenty on the footpaths, walking, talking, waiting ----------
const people = [];
let rnd = 7;
const R = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
async function addPeople() {
  await loadHumans();
  const P = (kind, x, z, mode, dir = 1, ry = 0) => {
    const h = createHuman(R, kind);
    h.group.position.set(x, KERB - 0.02, z);
    h.group.rotation.y = mode === 'walk' ? (dir > 0 ? 0 : Math.PI) : ry;
    if (mode === 'walk') h.walk(1.15 + R() * 0.3);
    else if (mode === 'talk') h.talk();
    else h.idle();
    h.mode = mode; h.dir = dir; h.speed = mode === 'walk' ? 1.1 + R() * 0.3 : 0;
    scene.add(h.group); people.push(h);
    return h;
  };
  // left footpath (in front of the shops)
  P('', -(FP0 + 2.4), -8.5, 'talk', 1, Math.PI / 2 + 0.4);
  P('', -(FP0 + 2.2), -9.4, 'talk', 1, Math.PI / 2 - 0.9);
  P('fisherwoman', -(FP0 + 1.2), -13.2, 'stand', 1, Math.PI / 2 + 1.2);
  P('', -(FP0 + 2.6), -3.5, 'walk', 1);
  P('kid', -(FP0 + 1.6), -4, 'walk', -1);
  P('kid', -(FP0 + 2.0), -4.8, 'walk', -1);
  P('', -(FP0 + 1.9), 0.5, 'walk', -1);
  P('', -(FP0 + 2.8), -24.5, 'stand', 1, Math.PI / 2);
  P('', -(FP0 + 1.5), -31, 'walk', -1);
  P('nun', -(FP0 + 2.3), -38, 'walk', 1);
  P('', -(FP0 + 1.8), -19, 'walk', -1);
  // right footpath
  P('', FP0 + 1.6, -1.5, 'walk', -1);
  P('', FP0 + 2.5, -12, 'talk', 1, -Math.PI / 2 + 0.5);
  P('', FP0 + 2.2, -12.9, 'talk', 1, -Math.PI / 2 - 0.6);
  P('paperboy', FP0 + 1.4, -7.5, 'walk', 1);
  P('', FP0 + 2.6, -17, 'walk', -1);
  P('', FP1 - 0.9, -43.5, 'stand', 1, -Math.PI / 2);
  P('', FP1 - 1.0, -44.6, 'stand', 1, -Math.PI / 2 + 0.3);
  P('police', FP0 + 1.2, -55, 'stand', 1, -Math.PI / 2 - 0.4);
  P('', FP0 + 2.0, -24, 'walk', 1);
  // the driver, in the auto
  const d = createHuman(R, 'driver');
  d.group.position.set(0, 0.52, 0.38); d.group.scale.setScalar(0.98); auto.add(d.group); d.drive(); d.keep = true;
  d.U?.uShirt.value.set('#8a7444');   // a deeper khaki uniform, so it doesn't read as skin from behind
}

// ---------- effects: ambient occlusion, then tone mapping once, saturation 1.1, contrast 1.05 ----------
const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: Math.min(4, renderer.capabilities.maxSamples) });
composer.addPass(new RenderPass(scene, camera));
const ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight);
Object.assign(ao.configuration, { aoRadius: 1.6, distanceFalloff: 1.0, intensity: 1.5, halfRes: true, color: new THREE.Color('#24345a') });
ao.setQualityMode('Medium');
composer.addPass(ao);
composer.addPass(new EffectPass(camera, new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }), new HueSaturationEffect({ saturation: 0.1 }), new BrightnessContrastEffect({ contrast: 0.05 }), new SMAAEffect()));

// ---------- camera: low, behind the auto, down the road ----------
function placeCamera() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  camera.position.set(-2.1, 2.15, 6.4);
  camera.lookAt(-1.0, 1.55, -40);
}
placeCamera();
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); placeCamera(); });

// ---------- HUD: minimap ----------
function drawMinimap() {
  const c = document.getElementById('mm'), x = c.getContext('2d'), W = c.width, H = c.height;
  x.fillStyle = '#1e1c26'; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#5a5866'; x.lineCap = 'round';
  // blocks of a street grid around a long main road
  const roads = [[[W * 0.42, H * 1.1], [W * 0.42, -H * 0.1], 14], [[-W * 0.1, H * 0.3], [W * 1.1, H * 0.34], 8], [[-W * 0.1, H * 0.72], [W * 1.1, H * 0.66], 8], [[W * 0.78, H * 1.1], [W * 0.82, -H * 0.1], 6], [[W * 0.12, -H * 0.1], [W * 0.16, H * 1.1], 6]];
  for (const [a, b, w] of roads) { x.lineWidth = w; x.strokeStyle = '#d9d4c6'; x.globalAlpha = w > 10 ? 0.95 : 0.6; x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.stroke(); }
  x.globalAlpha = 1;
  // route in yellow: up the main road, then right
  x.strokeStyle = PAL.yellow; x.lineWidth = 6; x.beginPath(); x.moveTo(W * 0.42, H * 0.62); x.lineTo(W * 0.42, H * 0.33); x.lineTo(W * 0.8, H * 0.34); x.stroke();
  // icons: passenger (yellow pin), pump (blue), chaya (green)
  const dot = (px, py, col, r = 9) => { x.fillStyle = col; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill(); x.strokeStyle = '#1e1c26'; x.lineWidth = 3; x.stroke(); };
  dot(W * 0.8, H * 0.34, PAL.yellow, 10); dot(W * 0.15, H * 0.5, '#4fa3d9', 7); dot(W * 0.62, H * 0.7, '#5DB83B', 7);
  // you: a white arrow
  x.save(); x.translate(W * 0.42, H * 0.62); x.fillStyle = '#ffffff'; x.beginPath(); x.moveTo(0, -12); x.lineTo(9, 10); x.lineTo(0, 5); x.lineTo(-9, 10); x.closePath(); x.fill(); x.restore();
}

// ---------- start ----------
back.material.map = backTex(); back.material.needsUpdate = true;
drawMinimap();
await addPeople();
const clock = new THREE.Clock();
let t = 0;
function frame() {
  const dt = STILL ? 0.016 : Math.min(0.05, clock.getDelta());
  t += dt;
  for (const h of people) if (h.mode === 'walk') {
    h.group.position.z -= h.dir * h.speed * dt;
    if (h.group.position.z < -70) h.group.position.z = 6; if (h.group.position.z > 8) h.group.position.z = -68;
  }
  for (const v of others) { v.position.z += v.userData.v * dt; if (v.position.z > 30) v.position.z = -200; if (v.position.z < -260) v.position.z = 0; }
  updateHumans(dt, camera);
  composer.render(dt);
  requestAnimationFrame(frame);
}
window.__street = { scene, camera, renderer, people, ready: true };
frame();
