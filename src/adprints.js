import * as THREE from 'three';

// The real ad campaign (public/posters/real-ads 19–25) printed on vehicles and hoardings.
// Two shared atlases, each loaded once:
//  · "prints": each ad as it is (vehicle backs, rear windows), the plane sized to the ad's own shape
//  · "wide": each ad on a 2:1 flex (bus sides, the big roadside unipoles): the whole ad, centred,
//    over a blurred, darkened stretch of itself, the way printers fill a wide board from a square design
export const AD_FILES = [[19, 613 / 640], [20, 546 / 640], [21, 640 / 434], [22, 640 / 521], [23, 640 / 577], [24, 640 / 394], [25, 640 / 517]];
export const AD_COUNT = AD_FILES.length;
// more of the campaign, printed only for the backs of autos (wide banners: they fit the canopy panel)
const AUTO_FILES = [[26, 800 / 205], [27, 800 / 379], [28, 800 / 318], [29, 800 / 418]];
const PRINT_FILES = [...AD_FILES, ...AUTO_FILES];
export const AUTO_AD_COUNT = PRINT_FILES.length;
const small = () => document.documentElement.classList.contains('touch');
const norm = (i, n = AD_COUNT) => ((Math.floor(i) % n) + n) % n;

function atlas(cw, ch, cols, rows, draw, files = AD_FILES) {
  const c = document.createElement('canvas'); c.width = cols * cw; c.height = rows * ch;
  const x = c.getContext('2d'); x.fillStyle = '#f4f1e8'; x.fillRect(0, 0, c.width, c.height);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  files.forEach(([n], i) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => { x.save(); x.beginPath(); x.rect((i % cols) * cw, Math.floor(i / cols) * ch, cw, ch); x.clip(); draw(x, img, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch); x.restore(); tex.needsUpdate = true; };
    img.src = `${import.meta.env.BASE_URL}posters/real-ads/${n}.jpg`;
  });
  return { tex, cols, rows };
}
function uvPlane(w, h, k, A) {
  const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
  const u0 = (k % A.cols) / A.cols, v1 = 1 - Math.floor(k / A.cols) / A.rows;
  for (let j = 0; j < uv.count; j++) uv.setXY(j, u0 + uv.getX(j) / A.cols, v1 - 1 / A.rows + uv.getY(j) / A.rows);
  return g;
}
const geos = new Map();
const geo = (key, make) => { if (!geos.has(key)) geos.set(key, make()); return geos.get(key); };

let P = null;
function prints() {
  if (P) return P;
  const C = small() ? 256 : 512;
  // printed vinyl with a thin white border
  P = atlas(C, C, 4, 3, (x, img, cx, cy, w, h) => { const b = Math.round(w * 0.03); x.drawImage(img, cx + b, cy + b, w - 2 * b, h - 2 * b); }, PRINT_FILES);
  P.mat = new THREE.MeshStandardMaterial({ map: P.tex, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2 });
  return P;
}
// one ad print fitted inside maxW x maxH, keeping the ad's own shape (a shared geometry: don't dispose)
// pool: how many of the prints to choose among (AUTO_AD_COUNT adds the auto-only banners)
export function adPrint(i, maxW, maxH, pool = AD_COUNT) {
  const k = norm(i, pool), A = prints();
  const g = geo(`p${k}_${maxW}_${maxH}`, () => {
    const asp = PRINT_FILES[k][1];
    let w = maxH * asp, h = maxH;
    if (w > maxW) { w = maxW; h = w / asp; }
    return uvPlane(w, h, k, A);
  });
  const m = new THREE.Mesh(g, A.mat); m.userData.shared = true;
  return m;
}

let Wd = null;
function wide() {
  if (Wd) return Wd;
  const cw = small() ? 512 : 1024;
  Wd = atlas(cw, cw / 2, 2, 4, (x, img, cx, cy, w, h) => {
    const k = Math.max(w / img.width, h / img.height);
    x.filter = `blur(${Math.round(w / 40)}px) brightness(0.6) saturate(1.2)`;
    x.drawImage(img, cx + (w - img.width * k) / 2, cy + (h - img.height * k) / 2, img.width * k, img.height * k);
    x.filter = 'none';
    const c = Math.min(w * 0.98 / img.width, h * 0.96 / img.height), dw = img.width * c, dh = img.height * c;
    x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = w / 60;
    x.drawImage(img, cx + (w - dw) / 2, cy + (h - dh) / 2, dw, dh);
    x.shadowColor = 'transparent';
  });
  // the flex glows a little under the hoarding lamps at night (setNight)
  Wd.mat = new THREE.MeshStandardMaterial({ map: Wd.tex, emissiveMap: Wd.tex, emissive: '#ffffff', emissiveIntensity: 0.12, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  return Wd;
}
// a 2:1 flex of ad i, w metres wide (a shared geometry: don't dispose)
export function adFlexGeometry(i, w) { const k = norm(i), A = wide(); return geo(`w${k}_${w}`, () => uvPlane(w, w / 2, k, A)); }
export function adFlexMaterial() { return wide().mat; }
export function adFlex(i, w) { const m = new THREE.Mesh(adFlexGeometry(i, w), adFlexMaterial()); m.userData.shared = true; return m; }
export function adFlexNight(n) { if (Wd) Wd.mat.emissiveIntensity = 0.12 + n * 0.45; }
