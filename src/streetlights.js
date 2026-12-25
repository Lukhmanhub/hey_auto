import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Street lights for the night, shared by the town and Open World.
// Real lights are far too costly by the hundred, so each lamp is three cheap things, every kind drawn in
// one go for the whole map:
//   · the fitting: a pole (or only an arm, on a pole that is already there), with a lit LED head
//   · a pool of light painted on the road under it (added to what is there, so the tarmac, the lane
//     lines and the kerb all show up in it)
//   · a soft glow round the head, so a lit road reads as a string of lights from far away
// lamps: [{ x, z, dx, dz, pole }]: where the pole stands, the unit direction towards the middle of the
// road, and whether to draw a pole of our own. opts: h = lamp height, arm = arm length,
// reach = how far towards the road the middle of the pool lies, size = the pool's width in metres.
const WARM = new THREE.Color('#ffd9a0');

// Drawing order. The pools are painted straight after the ground (roads, footpaths, kerbs: everything a mode
// marks with underLights) and before everything else, so they light the road but never paint over a wheel,
// a bumper or somebody's feet that happen to be lower than the pool's sheet.
const GROUND = -2, POOL = -1;
export function underLights(obj) { obj.traverse((o) => { o.renderOrder = GROUND; }); return obj; }

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.55)'); g.addColorStop(0.5, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class StreetLights {
  constructor(scene, lamps, { h = 7.4, arm = 1.9, reach = 3.4, size = 19 } = {}) {
    this.group = new THREE.Group(); this.group.name = 'streetlights';
    this.count = lamps.length;
    scene.add(this.group);
    if (!lamps.length) return;
    const tmp = new THREE.Object3D();
    const place = (mesh, list, y = 0, out = 0) => {
      list.forEach((l, i) => { tmp.position.set(l.x + l.dx * out, y, l.z + l.dz * out); tmp.rotation.set(0, Math.atan2(l.dx, l.dz), 0); tmp.updateMatrix(); mesh.setMatrixAt(i, tmp.matrix); });
      mesh.instanceMatrix.needsUpdate = true; mesh.frustumCulled = false; this.group.add(mesh);
    };
    const steel = new THREE.MeshStandardMaterial({ color: '#8d9296', roughness: 0.6, metalness: 0.3 });

    // the arm and the lamp head (local +z points at the road), on every lamp
    const armGeo = mergeGeometries([
      new THREE.BoxGeometry(0.07, 0.07, arm).rotateX(-0.12).translate(0, h - 0.12, arm / 2),
      new THREE.BoxGeometry(0.26, 0.09, 0.62).translate(0, h, arm + 0.2),
    ]);
    place(new THREE.InstancedMesh(armGeo, steel, lamps.length), lamps);
    // our own poles where there is none
    const own = lamps.filter((l) => l.pole);
    if (own.length) {
      const poleGeo = new THREE.CylinderGeometry(0.06, 0.1, h, 6).translate(0, h / 2, 0);
      const poles = new THREE.InstancedMesh(poleGeo, steel, own.length);
      poles.castShadow = false;
      place(poles, own);
    }
    // the lit face of the head: brighter than white, so it blooms
    this.lensMat = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
    place(new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.02, 0.5).translate(0, h - 0.055, arm + 0.2), this.lensMat, lamps.length), lamps);

    // the pool on the road: brightest under the lamp, gone by the edge; fades out with distance like the fog
    this.poolU = { uNight: { value: 0 }, uColor: { value: WARM.clone() }, uFar: { value: 300 } };
    const poolMat = new THREE.ShaderMaterial({
      uniforms: this.poolU, transparent: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      vertexShader: `
        varying vec2 vUv; varying float vDist;
        void main() { vUv = uv; vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0); vDist = -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `
        uniform float uNight, uFar; uniform vec3 uColor; varying vec2 vUv; varying float vDist;
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - r), 1.7);               // soft pool, wide enough to meet the next lamp's
          a += 0.3 * exp(-r * r * 40.0);                        // the hot spot right under the head
          a *= uNight * (1.0 - smoothstep(uFar * 0.55, uFar, vDist));
          if (a < 0.003) discard;
          gl_FragColor = vec4(uColor * a, 1.0);
        }`,
    });
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), poolMat, lamps.length);
    pools.renderOrder = POOL;
    place(pools, lamps, 0.23, reach);   // just over the footpath and kerb tops, so they are lit too instead of cutting dark bands through the pool

    // the glow round each head
    const pos = new Float32Array(lamps.length * 3);
    lamps.forEach((l, i) => { pos[i * 3] = l.x + l.dx * (arm + 0.2); pos[i * 3 + 1] = h - 0.1; pos[i * 3 + 2] = l.z + l.dz * (arm + 0.2); });
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.glowMat = new THREE.PointsMaterial({ map: glowTexture(), color: WARM, size: 3.4, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
    const glow = new THREE.Points(pg, this.glowMat); glow.frustumCulled = false; glow.renderOrder = 2;
    this.group.add(glow);
    this.setNight(0);
  }
  // n: 0 by day … 1 at night. Lamps come on at dusk a little before it is fully dark. fogFar: how far the pools are drawn
  setNight(n, fogFar = 300) {
    if (!this.poolU) return;
    const on = Math.min(1, Math.max(0, (n - 0.25) / 0.45));
    this.poolU.uNight.value = on * 0.36;
    this.poolU.uFar.value = fogFar;
    this.glowMat.opacity = on * 0.9;
    this.lensMat.color.setRGB(0.25 + on * 3.2, 0.25 + on * 2.7, 0.22 + on * 1.9);
    for (const c of this.group.children) if (c.material === this.glowMat || c.material.uniforms === this.poolU) c.visible = on > 0.01;
  }
}
