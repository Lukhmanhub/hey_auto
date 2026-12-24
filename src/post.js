import { viewSize } from './view.js';
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, LUT3DEffect, LookupTexture, HueSaturationEffect, BrightnessContrastEffect, ShaderPass,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

// The "Kerala look": warm, humid, a little hazy. Built procedurally as a 3D LUT so it can be tuned live.
export function keralaGrade({ warmth = 1, lift = 0.95, greens = 1.1, size = 32 } = {}) {
  const lut = LookupTexture.createNeutral(size);
  const d = lut.image.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // humid haze: lift the blacks slightly toward a warm grey
    const lf = 0.035 * lift * (1 - l);
    r += lf * 1.05; g += lf * 0.98; b += lf * 0.85;
    // golden highlights, faintly teal shadows
    const hi = Math.max(0, l - 0.45) * 0.12 * warmth, lo = Math.max(0, 0.4 - l) * 0.06 * warmth;
    r += hi; g += hi * 0.55; b -= hi * 0.35;
    r -= lo * 0.4; g += lo * 0.1; b += lo * 0.35;
    // lush greens: push yellow-greens a touch deeper and richer
    const greenness = Math.max(0, g - Math.max(r, b));
    g += greenness * 0.12 * greens; r -= greenness * 0.06 * greens;
    // gentle filmic S-curve
    const s = (x) => x + 0.06 * Math.sin((x - 0.5) * Math.PI) * 0.5;
    d[i] = Math.min(1, Math.max(0, s(r))); d[i + 1] = Math.min(1, Math.max(0, s(g))); d[i + 2] = Math.min(1, Math.max(0, s(b)));
  }
  lut.needsUpdate = true;
  return lut;
}

// One pixel that isn't a number (a shader dividing by zero on some GPUs, seen from the driver's seat on a
// friend's MacBook) is smeared over the whole frame by the bloom blur: every pixel turns into "nothing", the
// canvas goes see-through and only the page's blue shows. This pass, right after the scene is drawn, turns
// any such pixel black so it stays one pixel. The tests are written three ways because shader compilers
// like to "optimise" a plain isnan() away.
function nanGuard() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { inputBuffer: { value: null } },
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D inputBuffer; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(inputBuffer, vUv).rgb;
        bool ranged = all(greaterThan(c, vec3(-1.0e4))) && all(lessThan(c, vec3(1.0e6)));   // false for NaN and ±Inf
        bool same = c.r == c.r && c.g == c.g && c.b == c.b;
        bool num = !(isnan(c.r) || isnan(c.g) || isnan(c.b) || isinf(c.r) || isinf(c.g) || isinf(c.b));
        gl_FragColor = vec4(ranged && same && num ? clamp(c, 0.0, 6.0e4) : vec3(0.0), 1.0);
      }`,
  });
  return new ShaderPass(mat, 'inputBuffer');
}

export class Post {
  // Phones can be put on a safer graphics level (main.js does it when a phone shows a blank screen):
  //   level 0 = full chain · 1 = no multisampling, no AO, small shadows · 2 = no post chain at all
  //   3 = level 2 with fewer pixels and a smaller shadow map, for phones that keep running out of GPU memory
  constructor(renderer, scene, camera, { mobile = false, level = 0 } = {}) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    this.mobile = mobile; this.level = level; this.quality = 'high';
    renderer.toneMapping = THREE.NoToneMapping;       // tone mapping happens in the effect chain
    const [w, h] = viewSize();
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: level ? 0 : Math.min(mobile ? 2 : 4, renderer.capabilities.maxSamples) });
    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(nanGuard());

    this.ao = new N8AOPostPass(scene, camera, w, h);
    // contact shadows lean blue, like the sky they're hidden from
    Object.assign(this.ao.configuration, { aoRadius: 2.2, distanceFalloff: 1.2, intensity: 2, halfRes: true, color: new THREE.Color('#1c2438') });
    this.ao.setQualityMode('Low');
    this.composer.addPass(this.ao);

    // high threshold: only what glows (lamps, lit signs, head and tail lights) blooms; sunlit walls stay crisp
    this.bloom = new BloomEffect({ intensity: 0.7, luminanceThreshold: 0.95, luminanceSmoothing: 0.08, mipmapBlur: true, radius: 0.6 });
    // tone mapping happens here and only here (the renderer's own is off while the chain runs). Neutral keeps
    // the palette's flat colours true instead of pushing yellows to orange
    this.tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    this.grade = new LUT3DEffect(keralaGrade());     // kept for the debug panel, not in the chain
    this.sat = new HueSaturationEffect({ saturation: 0.1 });               // ≈ saturation 1.1
    this.contrast = new BrightnessContrastEffect({ contrast: 0.05 });     // ≈ contrast 1.05
    this.vignette = new VignetteEffect({ offset: 0.4, darkness: 0.22 });
    this.composer.addPass(new EffectPass(camera, this.bloom, this.tone, this.sat, this.contrast, this.vignette));
    this.exposure = 1;
  }
  setGrade(opts) { const old = this.grade.lut; this.grade.lut = keralaGrade(opts); old.dispose(); }
  setSize(w, h) { this.composer.setSize(w, h); }
  // High: AO + 4× MSAA + bloom · Medium: 2× MSAA, no AO · Low: no AO, no MSAA, no bloom, smaller shadows
  setQuality(q, sun) {
    this.quality = q; this.sun = sun;
    const safe = this.level > 0;
    this.bypass = this.level >= 2;
    this.ao.enabled = q === 'high' && !safe;
    this.composer.multisampling = safe ? 0 : q === 'high' ? Math.min(4, this.renderer.capabilities.maxSamples) : q === 'medium' ? 2 : 0;
    this.bloom.blendMode.opacity.value = q === 'low' ? 0 : 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q === 'low' || this.level >= 3 ? 1 : this.maxDpr ?? 1.5));
    this.composer.setSize(...viewSize());
    if (sun) { const s = this.level >= 3 ? 512 : q === 'low' || (this.mobile && (q !== 'high' || safe)) ? 1024 : 2048; if (sun.shadow.mapSize.x !== s) { sun.shadow.mapSize.set(s, s); sun.shadow.map?.dispose(); sun.shadow.map = null; } }
  }
  setLevel(level) { this.level = level; this.setQuality(this.quality, this.sun); }
  render(dt) {
    const r = this.renderer;
    r.toneMappingExposure = this.exposure;
    if (this.bypass) {
      // straight to the screen: the renderer does the tone mapping the effect chain normally would
      r.toneMapping = THREE.NeutralToneMapping;
      r.setRenderTarget(null);
      r.render(this.scene, this.camera);
      return;
    }
    r.toneMapping = THREE.NoToneMapping;
    this.composer.render(dt);
  }
}

// Image-based lighting from Poly Haven HDRIs (CC0). Clear tropical sky by day, overcast in the monsoon.
export async function loadSkies(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const loader = new RGBELoader();
  const load = (f) => new Promise((res) => loader.load(`${import.meta.env.BASE_URL}hdri/${f}`, (t) => { const env = pmrem.fromEquirectangular(t).texture; t.dispose(); res(env); }, undefined, () => res(null)));
  const [clear, overcast] = await Promise.all([load('kloofendal_48d_partly_cloudy_puresky_1k.hdr'), load('kloofendal_overcast_puresky_1k.hdr')]);
  pmrem.dispose();
  return { clear, overcast };
}
