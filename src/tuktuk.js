// The TukTuk model (public/models/tuktuk, baked by scripts/build-tuktuk.py): loaded once, scaled to game
// metres with the nose on +z, split into the parts that move (front wheel and fork steer and spin, the rear
// axle spins) and painted in Kerala liveries by a paint mask, so the player's auto and the traffic autos
// share one set of textures.
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BASE = `${import.meta.env.BASE_URL}models/tuktuk/`;
const SIZE = 2048, TILE = 682;   // the atlas layout (UVs are fractions of it, so the phones' 1024 px copies use the same numbers)
// phones get half-size textures (a quarter of the GPU memory): running out of it is what blanks the screen
const PHONE = typeof document !== 'undefined' && document.documentElement.classList.contains('touch');
const GIVE_UP = 15000;           // ms: a slow connection starts with the classic auto instead of waiting
const S = 0.0105;                          // centimetres → metres, a touch over life size to match the town
const CX = 17, CZ = 24, OZ = 0.11, GY = 1;  // model centre (cm) and where it lands
export const TUK = {
  scale: S,
  frontAxle: new THREE.Vector3(0, (21.5 + GY) * S, (137.5 - CZ) * S + OZ),
  rearAxle: new THREE.Vector3(0, (21.5 + GY) * S, (-68.5 - CZ) * S + OZ),
  wheelR: 22.5 * S,
};
const FRONT = new Set(['Wheel_F_LP', 'Rim_F_LP']), FORK = new Set(['Shock_F_LP', 'Mudguard_F_LP']);
const REAR = new Set(['Wheel_B_LP', 'Rim_B_LP']);
const GLASS = new Set(['Glass_LP', 'Glass_Sides_LP']);

let parts = null, tex = null, loading = null;
export const tuktukReady = () => !!parts;

// the FBX still names its original texture files; we use our own baked atlas, so don't fetch them (no 404s)
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const noTextures = new THREE.LoadingManager();
noTextures.setURLModifier((url) => (/\.fbx$/i.test(url) ? url : BLANK));
export function loadTukTuk() {
  if (loading) return loading;
  if (/[?&]oldauto\b/.test(location.search)) return (loading = Promise.resolve());   // dev: compare with the old auto
  const tl = new THREE.TextureLoader();
  const t = (f, srgb) => new Promise((res, rej) => tl.load(BASE + f, (x) => { x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; x.anisotropy = PHONE ? 2 : 8; res(x); }, undefined, rej));
  const k = PHONE ? '_1k' : '';
  let late = false;
  const model = Promise.all([
    new Promise((res, rej) => new FBXLoader(noTextures).load(BASE + 'tuktuk.fbx', res, undefined, rej)),
    t(`base${k}.jpg`, true), t(`normal${k}.jpg`), t(`orm${k}.jpg`), t('paint.png'),
  ]).then(([fbx, base, normal, orm, paint]) => {
    if (late) { for (const x of [base, normal, orm, paint]) x.dispose(); return; }   // the game already started with the classic auto
    tex = { base, normal, orm, paint };
    const groups = { body: [], front: [], fork: [], rear: [], glass: [] };
    fbx.updateMatrixWorld(true);
    fbx.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      // to game space: centred on x, nose +z, wheels on the ground
      g.translate(-CX, GY, -CZ); g.scale(S, S, S); g.translate(0, 0, OZ);
      // UDIM tile → its square of the atlas
      const uv = g.attributes.uv;
      let k = 0; for (let i = 0; i < uv.count; i++) k += uv.getX(i); k = Math.floor(k / uv.count);
      const col = k % 3, row = Math.floor(k / 3);
      for (let i = 0; i < uv.count; i++) {
        const u = Math.min(0.999, Math.max(0.001, uv.getX(i) - k)), v = Math.min(0.999, Math.max(0.001, uv.getY(i)));
        uv.setXY(i, (col * TILE + u * TILE) / SIZE, 1 - (row * TILE + (1 - v) * TILE) / SIZE);
      }
      for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(a)) g.deleteAttribute(a);
      g.clearGroups();
      const into = FRONT.has(o.name) ? groups.front : FORK.has(o.name) ? groups.fork : REAR.has(o.name) ? groups.rear : GLASS.has(o.name) ? groups.glass : groups.body;
      into.push(g.index ? g.toNonIndexed() : g);
    });
    parts = {};
    for (const [k, list] of Object.entries(groups)) parts[k] = mergeGeometries(list, false);
    // moving parts pivot on their axles
    parts.front.translate(0, -TUK.frontAxle.y, -TUK.frontAxle.z);
    parts.fork.translate(0, -TUK.frontAxle.y, -TUK.frontAxle.z);
    parts.rear.translate(0, -TUK.rearAxle.y, -TUK.rearAxle.z);
    // one merged copy for traffic autos (they don't steer)
    const back = (g, a) => g.clone().translate(0, a.y, a.z);
    parts.whole = mergeGeometries([parts.body, back(parts.front, TUK.frontAxle), back(parts.fork, TUK.frontAxle), back(parts.rear, TUK.rearAxle)], false);
    for (const g of Object.values(parts)) g.computeBoundingSphere();
  }).catch((e) => { console.warn('TukTuk model failed to load, keeping the classic auto', e); });
  loading = Promise.race([model, new Promise((r) => setTimeout(() => { if (!parts) { late = true; console.warn('TukTuk model is slow, starting with the classic auto'); } r(); }, GIVE_UP))]);
  return loading;
}

// a Kerala livery from the game's (body, trim) pair: the classic yellow-and-black auto is a black canopy over
// a yellow body; otherwise the trim colour goes on the canopy and the body colour below
export function livery(body = '#f4c20d', trim = '#151515') {
  if (body === '#f4c20d' && trim === '#151515') return ['#161616', '#f4c20d'];
  return [trim, body];
}
// paint: main colour over the red panels, trim colour over the green ones
const mats = new Map();
export function tukMaterial(main = '#141414', trim = '#f4c20d') {
  const key = `${main}|${trim}`;
  if (mats.has(key)) return mats.get(key);
  const m = new THREE.MeshStandardMaterial({ map: tex.base, normalMap: tex.normal, roughnessMap: tex.orm, metalnessMap: tex.orm, roughness: 1, metalness: 1 });
  const uMain = { value: new THREE.Color(main) }, uTrim = { value: new THREE.Color(trim) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tPaint = { value: tex.paint }; sh.uniforms.uMain = uMain; sh.uniforms.uTrim = uTrim;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tPaint; uniform vec3 uMain, uTrim;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 pm = texture2D(tPaint, vMapUv).rg;
          float sh = diffuseColor.r * 4.67;                      // the baked shading (0.5 sRGB = 0.214 linear), 1.0 = flat paint
          diffuseColor.rgb = mix(diffuseColor.rgb, uMain * sh, pm.r);
          diffuseColor.rgb = mix(diffuseColor.rgb, uTrim * sh, pm.g);
        }`);
  };
  m.customProgramCacheKey = () => 'tuktuk-paint';
  m.userData.noDust = true;              // the model has its own grime
  m.userData.paint = { uMain, uTrim };
  mats.set(key, m);
  return m;
}
export const tukGlass = new THREE.MeshStandardMaterial({ color: '#9fb6c2', transparent: true, opacity: 0.25, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide });

// the player's auto: body, a steering front end and a spinning rear axle
export function tuktukPlayer(main, trim) {
  const mat = tukMaterial(main, trim);
  const body = new THREE.Mesh(parts.body, mat); body.castShadow = true; body.receiveShadow = true;
  const glass = new THREE.Mesh(parts.glass, tukGlass);
  const front = new THREE.Mesh(parts.front, mat); front.castShadow = true;
  const fork = new THREE.Mesh(parts.fork, mat); fork.castShadow = true;
  const rear = new THREE.Mesh(parts.rear, mat); rear.castShadow = true; rear.position.copy(TUK.rearAxle);
  return { body, glass, front, fork, rear, mat };
}
// a traffic auto: one mesh
export function tuktukWhole(main, trim) {
  const m = new THREE.Mesh(parts.whole, tukMaterial(main, trim));
  m.castShadow = true;
  return m;
}
