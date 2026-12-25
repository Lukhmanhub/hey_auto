// Hey Auto · Open World. A third mode beside Normal and Multiplayer: the real Kochi map (Kaloor to MG Road),
// your own auto, energy, petrol and repairs, and progress saved in this browser. Phase 1 of the PRD:
// one player; the city's clock and weather already come from the city (the same for everyone, set by
// nobody), so the shared city of Phase 2 can take them over unchanged.
import { guardContext, blankWatch, clearWatch } from '../gpuguard.js';
import { roofs } from '../roofs.js';
import * as THREE from 'three';
import { cheatKeys, cheatField } from '../cheats.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, lerp } from '../config.js';
import { Post, loadSkies } from '../post.js';
import { loadTukTuk } from '../tuktuk.js';
import { radioNote, stationNote, radioKey } from '../radionote.js';
import { VFX } from '../vfx.js';
import { skyAt, lightDirAt, sunDirAt, formatClock } from '../daycycle.js';
import { Traffic, vehicleLights } from '../traffic.js';
import { loadHumans, humansReady, createHuman, updateHumans, setHumanShadowDistance } from '../humans.js';
import { Player } from '../player.js';
import { Sound } from '../audio.js';
import { TOUCH, touch, initTouch, releaseTouch, goFullscreen } from '../touch.js';
import * as stats from '../analytics.js';
import { viewSize } from '../view.js';
import { FONT_PAINT } from '../util.js';
import { City, loadCityData, RANK } from './city.js';
import { Graph } from './graph.js';
import { OWTraffic } from './traffic.js';
import { Rides } from './rides.js';
import { Care, PARTS, TUNE } from './care.js';
import { StandTow } from '../tow.js';
// fines can push you into the book, but never past the floor: the rest is let go, so a run of bad luck can't
// leave a debt no day of fares could pay
const charge = (amt) => { const take = Math.max(0, Math.min(amt, D.money - TUNE.floor)); D.money -= take; return take; };
import { Help } from './help.js';
import { FullMap, LAYERS, KIND_NAME } from './fullmap.js';
import { Law, OWRules } from './law.js';
import { Police } from '../police.js';
import { Ask } from '../ask.js';
import { CityNet } from './citynet.js';
import { ROUTE_COL } from './fullmap.js';
import { micHelp, micPermission } from '../multiplayer.js';
import { liveCount } from '../livecount.js';
import { pick, DRIVER_HIT, driverQuestion, DRIVER_REPLY, SETTLE } from '../dialogues.js';
import { notice } from '../notice.js';
import { Save, COLORS, LIGHTS, HORNS, QUOTES, clean, defaults } from './save.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const save = new Save();
const D = save.data;

// ---------- renderer ----------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, powerPreference: 'high-performance', ...(TOUCH && { alpha: false }) });
stats.initAnalytics({ renderer, getStats: () => ({ rides: D.stats.rides, net: D.money, ow: 1 }) });
stats.track('ow', { k: 'open' }, true);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, TOUCH ? 1.25 : 1.5));
renderer.setSize(...viewSize(), false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// phones go straight to the lean graphics path (no effect chain), like the other modes' safe level
let gfxLevel = 0;
try { const g = params.get('gfx') ?? localStorage.getItem('heyauto-gfx'); if (g !== null) gfxLevel = clamp(+g || 0, 0, 3); } catch { /* private mode */ }
if (TOUCH && params.get('gfx') === null) gfxLevel = Math.max(gfxLevel, 1);
try { const gl = renderer.getContext(); if (gfxLevel < 2 && !gl.getExtension('EXT_color_buffer_half_float') && !gl.getExtension('EXT_color_buffer_float')) gfxLevel = 2; } catch { /* keep */ }
// the GPU context was thrown away (low GPU memory, phone or desktop): the screen would stay blue. Save and
// reload once the tab is visible again.
// after a reload for lost graphics, drive straight on from the same spot (no menu, no questions)
const RESUME = 'heyauto-ow-resume';
let resumeAt = null;
try { const r = JSON.parse(sessionStorage.getItem(RESUME) || 'null'); sessionStorage.removeItem(RESUME); if (r && Date.now() - r.t < 180000) resumeAt = r; } catch { /* private mode */ }
guardContext(canvas, { level: () => gfxLevel, beforeReload: () => {
  saveNow();
  if (running) try { sessionStorage.setItem(RESUME, JSON.stringify({ x: player.pos.x, z: player.pos.z, h: player.heading, cam: camMode, t: Date.now() })); } catch { /* private mode */ }
}, track: (m) => stats.track('err', { m: `gfx ${m} · ow`.slice(0, 80) }) });

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, viewSize()[0] / viewSize()[1], 0.1, 3000);

// ---------- sky, fog, light (as in the town) ----------
const CLEAR = { fogNear: 70, fogFar: 680 }, RAIN = { fogNear: 25, fogFar: 300 };
const skyU = { top: { value: new THREE.Color('#7fa6c6') }, horizon: { value: new THREE.Color('#d9c8a8') }, sunDir: { value: new THREE.Vector3(0.45, 0.62, 0.35).normalize() }, sunAmt: { value: 1 }, sunCol: { value: new THREE.Color('#ffe6bf') }, sunLow: { value: 0 }, uNight: { value: 0 }, moonDir: { value: new THREE.Vector3(-0.4, 0.7, -0.3).normalize() } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(2400, 32, 16), new THREE.ShaderMaterial({
  uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 moonDir; uniform vec3 sunCol; uniform float sunAmt; uniform float uNight; uniform float sunLow; varying vec3 vDir;
    float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
    void main(){ vec3 d = normalize(vDir); float h = clamp(d.y, 0.0, 1.0);
      vec3 c = mix(horizon, top, pow(smoothstep(0.0, 0.6, h), 0.75));
      float s = max(dot(d, sunDir), 0.0);
      vec2 dz = normalize(d.xz + 1e-5), sz = normalize(sunDir.xz + 1e-5);
      float az = dot(dz, sz) * 0.5 + 0.5, band = pow(1.0 - h, 6.0), low = sunLow * step(-0.25, sunDir.y);
      c += low * sunCol * (pow(az, 3.0) * band * 1.1 + pow(az, 6.0) * pow(1.0 - h, 2.5) * 0.45);
      c = mix(c, c * vec3(0.78, 0.82, 1.0), low * (1.0 - az) * 0.5);
      float vis = step(-0.02, sunDir.y) * sunAmt;
      c += vis * sunCol * (pow(s, 1400.0) * 9.0 + pow(s, 220.0) * 1.2);
      c += sunAmt * sunCol * (pow(s, 8.0) * (0.18 + low * 0.55) + pow(s, 2.0) * low * 0.12);
      vec3 cell = floor(d * 300.0); float st = step(0.9975, hash(cell)) * smoothstep(0.08, 0.35, d.y);
      c += uNight * st * vec3(0.9, 0.92, 1.0) * (0.6 + 0.4 * hash(cell + 7.0));
      float m = max(dot(d, moonDir), 0.0);
      c += uNight * (vec3(0.95, 0.95, 1.0) * smoothstep(0.9993, 0.9996, m) * 1.6 + vec3(0.35, 0.4, 0.6) * pow(m, 60.0) * 0.25);
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
sky.frustumCulled = false;
scene.add(sky);
scene.fog = new THREE.Fog('#cde2f2', CLEAR.fogNear, CLEAR.fogFar);
const hemi = new THREE.HemisphereLight('#dcecff', '#6b7a45', 0.5);
const sun = new THREE.DirectionalLight('#ffe6bf', 2.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 260 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
scene.add(hemi, sun, sun.target);
const clouds = makeClouds(); scene.add(clouds);

// ---------- loading ----------
const ldText = $('ld-text'), ldBar = $('ld-bar');
const progress = (p, text) => { ldBar.style.width = `${Math.round(4 + p * 96)}%`; if (text) ldText.textContent = text; };
await Promise.race([Promise.all([document.fonts.load('700 40px "Baloo Chettan 2"', 'ഓ'), document.fonts.load('700 40px "Anek Malayalam"', 'ഓ')]), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
progress(0.05);
let data;
const skiesP = loadSkies(renderer), tukP = loadTukTuk();   // these download alongside the map
try {
  [data] = await Promise.all([
    loadCityData((p) => progress(0.05 + p * 0.55)),
    loadHumans().catch((e) => console.warn('Characters failed to load, using simple people', e)),
  ]);
} catch (e) {
  progress(1, 'The Kochi map didn’t load. Check your connection and reload the page.');
  throw e;
}
progress(0.62, 'Building Kaloor and MG Road…');
const settings = D.settings;
if (!settings.quality) settings.quality = TOUCH || /Mobi|Android/i.test(navigator.userAgent) ? 'low' : 'high';
const city = new City(scene, data, { low: settings.quality === 'low' });
const graph = new Graph(city);
const post = new Post(renderer, scene, camera, { mobile: TOUCH, level: gfxLevel });
// a blank (one-colour) picture: step the graphics down until there is one (see gpuguard.js)
const blankCheck = blankWatch(renderer, { level: () => gfxLevel, step: (l) => { gfxLevel = l; post.setLevel(l); }, track: (m) => stats.track('err', { m: `gfx ${m} · ow`.slice(0, 80) }) });
const clearCheck = clearWatch(renderer, { level: () => gfxLevel, step: (l) => { gfxLevel = l; post.setLevel(l); }, track: (m) => stats.track('err', { m: `gfx ${m} · ow`.slice(0, 80) }) });
if (TOUCH) post.maxDpr = 1.25;
const [skies] = await Promise.all([skiesP, tukP]);
scene.environment = skies.clear;
const vfx = new VFX(scene);
progress(0.75);

// ---------- your auto ----------
const stands = city.places.filter((p) => p.kind === 'stand');
const homeStand = () => (D.stand ? stands.reduce((b, s) => (Math.hypot(s.x - D.stand.x, s.z - D.stand.z) < Math.hypot(b.x - D.stand.x, b.z - D.stand.z) ? s : b), stands[0]) : stands[0]);
const plateAd = () => { let h = 0; for (const ch of String(D.auto.plate)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const look = () => ({ body: colorOf().body, trim: colorOf().trim, quote: D.auto.quote, plate: D.auto.plate, ad: D.auto.ad ?? plateAd(), led: LIGHTS.find((l) => l.id === D.auto.lights)?.color ?? null });
const colorOf = () => COLORS.find((c) => c.id === D.auto.color) ?? COLORS[0];
const spawn = standSpawn(homeStand());
const player = new Player(scene, spawn.x, spawn.z, spawn.h, look());
let driverHuman = null;
if (humansReady()) { driverHuman = createHuman(Math.random, 'driver'); driverHuman.group.position.set(0, player.m.tuk ? 0.49 : 0.6, player.m.tuk ? 0.27 : 0.3); driverHuman.drive(); driverHuman.keep = true; }
dressAuto();
function standSpawn(st) {
  // on the road beside the stand, the stand on your left (Kerala keeps left)
  const n = city.nearestRoad(st.x, st.z, 30);
  const half = n?.e.half ?? 3;
  const x = st.x - st.nx * (half * 0.5 + 1.6), z = st.z - st.nz * (half * 0.5 + 1.6);
  return { x, z, h: Math.atan2(-st.nz, st.nx) };
}
// the driver, the front name board and the lights on whichever auto body is current
function dressAuto() {
  const m = player.m;
  if (driverHuman) { m.body.remove(m.driver); m.body.add(driverHuman.group); m.driver = driverHuman.group; }
  const board = makeBoard(D.auto.board || D.name || 'ഹേ ഓട്ടോ');
  board.position.set(0, 1.955, 1.175); m.body.add(board);
  m.frontBoard = board;
}
function makeBoard(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const x = c.getContext('2d');
  x.fillStyle = '#111'; x.fillRect(0, 0, 512, 96);
  x.fillStyle = '#ffd23f'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `700 58px ${FONT_PAINT}`; x.fillText(text, 256, 52, 480);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.24), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: '#ffd23f', emissiveMap: t, emissiveIntensity: 0.15 }));
}
// rebuild the auto after a change in My auto (colour, quote, lights)
function rebuildAuto() {
  const old = player.m;
  const fresh = new Player(new THREE.Scene(), 0, 0, 0, look()).m;
  scene.remove(old.root);
  for (const ch of [...old.body.children]) if (ch.userData.pax) fresh.body.add(ch);   // a passenger stays seated
  player.m = fresh;
  scene.add(fresh.root);
  dressAuto();
  addLights();
}
// the same lamp halos and tail lights as the traffic
function addLights() {
  const l = vehicleLights({ type: 'auto', halfLen: 1.46 }, { pool: false });
  l.position.z = -0.04; player.m.body.add(l);
}
addLights();

const traffic = new OWTraffic(scene, graph, { count: settings.quality === 'low' ? 26 : settings.quality === 'medium' ? 40 : 54 });
const rides = new Rides(scene, city, graph, player);
const care = new Care(save, city);
const help = new Help(scene, city, graph, player);
const sound = new Sound();
// road law: signals and AI cameras on the real junctions, police jeeps in the traffic
const law = new Law(scene, city);
traffic.law = law;
const police = new Police({
  sound,
  los: (ax, az, bx, bz) => {
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 3);
    for (let k = 1; k < n; k++) if (city.buildingAt(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n)) return false;
    return true;
  },
  release: (c) => traffic.rejoin(c),
  say: (line, who) => say(line, who),
  cars: () => traffic.cars.filter((c) => c.police),
  route: (ax, az, bx, bz) => graph.route(ax, az, bx, bz)?.pts.map(([x, z]) => ({ x, z })) ?? null,
});
// people talk to you and you answer with one of two replies: passengers, the police, other drivers
const asker = new Ask({ sound });
police.ask = asker;
rides.ask = asker;
const note = (kind, title, detail, amount) => notice($('toasts'), kind, title, detail, amount);
const rules = new OWRules(city, law, (v) => {
  if (help.state === 'towing' || cityTow.towed) return;
  // a patrol saw it: they collect on the spot; otherwise only an AI camera can fine you
  const cop = police.witness(v, player);
  const cam = !cop && v.camera && law.cameraNear(player.pos.x, player.pos.z);
  const fine = cam ? charge(v.fine) : 0;
  if (fine) D.stats.fines = (D.stats.fines ?? 0) + fine;
  rides.violation(v);
  const pax = rides.state === 'riding' ? `−${v.hit}★ trip rating` : '';
  if (cop) note('police', v.title, ['Police saw that', pax].filter(Boolean).join(' · '));
  else if (cam) { note('camera', v.title, [v.detail, pax].filter(Boolean).join(' · ') || 'Fine added to your account', `₹${fine}`); sound.camera(); }
  else note('warn', v.title, [v.camera ? 'No AI camera here, this time' : '', v.detail, pax].filter(Boolean).join(' · '));
  stats.track('fine', { k: v.type, amt: fine, cop: cop ? 1 : 0, ow: 1 });
});
let holeTip = false;
const money = { get value() { return D.money; }, set value(v) { D.money = v; } };
progress(0.85, 'Loading the streets round your stand…');
await city.ready(player.pos, 260);
progress(1, 'Ready');
stats.loaded();

// ---------- the city's clock and weather: set by the city, nobody can change them ----------
// One game hour is 3 real minutes, so a day takes 72 minutes; every player computes the same clock.
const GAME_HOUR_MS = 180000;
const cityHours = () => Date.now() / GAME_HOUR_MS + 7;
const hash01 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function cityWeather() {
  const block = Math.floor(cityHours() / 1.5);          // a weather spell lasts 1.5 game hours
  const h = hash01(block);
  return { rain: h < 0.2, cloud: h < 0.2 ? 0.95 : h < 0.45 ? 0.6 : 0.12 };
}
let gameHour = cityHours() % 24, raining = cityWeather().rain, cloud = cityWeather().cloud, rainAmt = raining ? 1 : 0, wetness = raining ? 1 : 0.14, nightAmt = 0;
city.setWet(wetness);

// ---------- input ----------
const input = { up: false, down: false, left: false, right: false, brake: false };
const KEYS = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'brake' };
let running = false, paused = false, camMode = 0, muted = false;
// how many people are driving right now, at the top of the screen
// one shared Kochi: everyone in Open World drives in the same city (see citynet.js)
const cityNet = new CityNet(scene, {
  onJoin: (who) => { if (running) note('info', `${who.name} is driving in Kochi`, 'Their name is over their auto and on the map'); },
  onLeave: (who) => { if (running) note('info', `${who.name} left the city`, ''); },
});
const cityTow = new StandTow(scene, cityNet, player, help);   // the whole city is asked
const live = liveCount({ playing: () => running, count: () => cityNet.count, label: 'driving in Kochi', title: 'Find them on the map',
  onClick: () => { if (!running || paused) return; toggleMap(true); fmap.focus = 'drivers'; const o = cityNet.others[0]; if (o) fmap.centerOn((o.x + player.pos.x) / 2, (o.z + player.pos.z) / 2); drawLegend(); fmap.dirty = true; } });
// voice: V (or the MIC button on a phone) switches it on and off; while it's on, the drivers around you
// hear you whenever you speak, as on a Standard stand
const VOICE_KEY = TOUCH ? 'Tap MIC' : 'Press V';
cityNet.on('talk', (on) => {
  document.querySelector('[data-ow-talk]').classList.toggle('on', on);
  if (!running) return;
  if (!on) { note('info', 'Voice off', `Nobody can hear you · ${VOICE_KEY.toLowerCase()} to turn it back on`); return; }
  const n = cityNet.hearers().length;
  note('info', 'Voice on', `${n ? `${n} driver${n > 1 ? 's' : ''} near you can hear you` : 'Drivers within about 60 m will hear you'} · ${VOICE_KEY.toLowerCase()} to turn it off`);
});
cityNet.on('mic', (st, who) => {
  if (st === 'denied') { setMic('blocked'); $('mic-help-t').textContent = micHelp(who); $('mic-help').hidden = false; }
  if (st === 'ready') setMic('on');
  if (st === 'silent') note('warn', 'Your mic is silent', 'Check it isn’t muted, or pick the right microphone in your browser');
  if (st === 'blocked') note('info', `${who?.name ?? 'A driver'} is talking`, TOUCH ? 'Tap the screen to hear them' : 'Click or press any key to hear them');
});
$('mic-x').addEventListener('click', () => { $('mic-help').hidden = true; });
// text chat: Enter (or 💬 on a phone), type, Enter to send; it shows over your auto to the drivers near you
cityNet.on('chat', (who, text, dist, onScreen) => {
  if (!running || dist > 150) return;
  sound.pop?.();
  if (!onScreen) note('info', who.name, text);   // their auto is behind you: say it in a note instead
});
const chatBox = $('chatbox'), chatIn = $('chat-in');
function openChat(on) {
  if (on && (!running || paused || mapOpen || !cityNet.online)) return;
  chatBox.hidden = !on;
  if (on) { for (const k in input) input[k] = false; chatIn.value = ''; chatIn.focus(); } else chatIn.blur();
}
function sendChat() {
  const text = cityNet.chat(chatIn.value);
  openChat(false);
  if (!text) return;
  const n = cityNet.hearers(150).length;
  note('info', 'You', n ? `${text} · ${n} driver${n > 1 ? 's' : ''} near you` : `${text} · nobody near enough to read it`);
}
chatIn.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') sendChat();
  if (e.key === 'Escape') openChat(false);
});
$('chat-send').addEventListener('click', sendChat);
chatIn.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== chatIn) chatBox.hidden = true; }, 150));
document.querySelector('[data-ow-chat]').addEventListener('pointerdown', (e) => { e.preventDefault(); openChat(chatBox.hidden); });
$('mic-try').addEventListener('click', async () => {
  const r = await cityNet.askMic();
  if (r.ok) { setMic('on'); $('mic-help').hidden = true; cityNet.talk(true); }
  else $('mic-help-t').textContent = micHelp(r.reason);
});
{
  const b = document.querySelector('[data-ow-talk]');
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); navigator.vibrate?.(10); cityNet.toggleVoice(); });
  // the MIC button shows once you're in the shared city
  setInterval(() => document.documentElement.classList.toggle('mp', running && cityNet.online), 1000);
}
const actions = {
  horn: (on) => horn(on),
  camera: () => { camMode = (camMode + 1) % 3; clearCheck.soon(); },
  pause: () => setPaused(!paused),
};
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (KEYS[e.code]) { input[KEYS[e.code]] = true; e.preventDefault(); }
  if (!running || e.repeat) return;
  if (mapOpen) { if (e.code === 'KeyM' || e.code === 'Escape') toggleMap(false); return; }
  if (e.code === 'Escape' || e.code === 'KeyP') actions.pause();
  if (paused) return;
  if (e.code === 'KeyM') { toggleMap(true); return; }
  if (e.code === 'KeyR') unstickT = performance.now();
  if (e.code === 'KeyH') horn(true);
  if (e.code === 'KeyV') cityNet.toggleVoice();
  if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); openChat(true); }
  if (e.code === 'KeyC') actions.camera();
  if (e.code === 'KeyG' && !$('towoffer').hidden) $(cityTow.give ? 'to-stop' : 'to-yes').click();
  if (e.code === 'KeyE') acceptRide();
  if (e.code === 'KeyX') rides.decline();
  if (e.code === 'KeyF') $('sh-buy').click();
  // radio: tap Q for the next station, hold it to switch off · , and . change station
  if (e.code === 'KeyQ') qKey.down();
  if ((e.code === 'Comma' || e.code === 'Period') && sound.radio) { e.code === 'Comma' ? sound.radio.prev() : sound.radio.next(); stationNote(sound.radio); }
});
const qKey = radioKey(() => sound.radio, (r) => stationNote(r));
window.addEventListener('keyup', (e) => { if (e.code === 'KeyQ') qKey.up(); if (KEYS[e.code]) input[KEYS[e.code]] = false; if (e.code === 'KeyH') horn(false); if (e.code === 'KeyR') unstickT = 0; });
window.addEventListener('blur', () => { qKey.cancel(); for (const k in input) input[k] = false; releaseTouch(); horn(false); });
initTouch(actions);
$('ow-map-big').addEventListener('click', () => toggleMap(true));

// ---------- the city map (M) and your own route ----------
let mapOpen = false, waypoint = null, wpT = 0;
const wpBeam = rides.beam(ROUTE_COL.mine);   // the end of your route, in the world
const fmap = new FullMap($('fm-canvas'), { law,
  city, graph, player, rides, help,
  others: () => cityNet.others,
  renewals: () => renewals,
  home: () => homeStand(),
  tired: () => D.energy < TUNE.lowEnergy,
  route: () => waypoint?.route,
  waypoint: () => waypoint?.place,
  onSelect: (p) => showInfo(p),
});
function toggleMap(on) {
  if (on === mapOpen || !running) return;
  mapOpen = on;
  $('ow-fullmap').hidden = !on;
  if (on) { releaseTouch(actions); horn(false); for (const k in input) input[k] = false; fmap.show(); showInfo(null); drawLegend(); drawDrivers(); stats.track('ow', { k: 'map' }); }
  else { fmap.hide(); if (fmap.focus === 'drivers') fmap.focus = null; }   // the drivers view is only for that visit
  stats.setPlaying(!on);
}
$('fm-x').addEventListener('click', () => toggleMap(false));
$('fm-me').addEventListener('click', () => fmap.centerOn(player.pos.x, player.pos.z));
function drawLegend() {
  const el = $('fm-legend'); el.textContent = '';
  for (const l of LAYERS) {
    const n = l.id === 'law' ? law.cameras.length : l.id === 'renew' ? renewals.length : city.places.filter((p) => p.kind === l.id).length;
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<i style="background:${l.color}"></i><span></span><small>${n}</small>`;
    b.querySelector('span').textContent = l.name;
    // a click highlights that category on the map (a second click, or another category, changes it)
    b.style.setProperty('--c', l.color);
    b.setAttribute('aria-pressed', String(fmap.focus === l.id));
    b.classList.toggle('on', fmap.focus === l.id); b.classList.toggle('dim', !!fmap.focus && fmap.focus !== l.id);
    b.addEventListener('click', () => {
      fmap.focus = fmap.focus === l.id ? null : l.id;
      el.querySelectorAll('button').forEach((x, k) => { const on = fmap.focus === LAYERS[k].id; x.classList.toggle('on', on); x.classList.toggle('dim', !!fmap.focus && !on); x.setAttribute('aria-pressed', String(on)); });
      fmap.dirty = true;
    });
    el.appendChild(b);
  }
}
document.querySelectorAll('[data-near]').forEach((b) => b.addEventListener('click', () => {
  const n = help.nearest(b.dataset.near);
  if (!n) { alert('No route from here', 'warn'); return; }
  setWaypoint(n.place, n.route);
  fmap.sel = n.place; fmap.centerOn((player.pos.x + n.place.x) / 2, (player.pos.z + n.place.z) / 2); showInfo(n.place);
}));
// the drivers in the city, nearest first: a click finds them on the map
function drawDrivers() {
  const el = $('fm-drivers'), list = cityNet.others.map((o) => ({ ...o, d: Math.hypot(o.x - player.pos.x, o.z - player.pos.z) })).sort((a, b) => a.d - b.d);
  el.textContent = '';
  const h = document.createElement('small');
  h.textContent = list.length ? `Drivers in Kochi · ${list.length}` : 'Drivers in Kochi';
  el.appendChild(h);
  if (!list.length) { const p = document.createElement('p'); p.textContent = cityNet.online ? 'No one else is driving right now. When friends open Open World, they show up here.' : 'Connecting to the city…'; el.appendChild(p); return; }
  for (const o of list.slice(0, 8)) {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = '<i></i><span></span><small></small>';
    b.querySelector('i').style.background = o.color;
    b.querySelector('span').textContent = o.name;
    b.querySelector('small').textContent = fmtDist(o.d);
    b.addEventListener('click', () => { const p = { kind: 'driver', id: o.id, name: o.name, color: o.color, x: o.x, z: o.z }; fmap.sel = p; fmap.centerOn(o.x, o.z); showInfo(p); });
    el.appendChild(b);
  }
}
setInterval(() => { if (mapOpen) drawDrivers(); }, 2000);
const fmtDist = (m) => (m >= 950 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
function showInfo(p) {
  const el = $('fm-info');
  el.hidden = !p;
  if (!p) return;
  if (p.kind === 'driver') {
    const o = cityNet.others.find((x) => x.id === p.id);
    const r = o && graph.route(player.pos.x, player.pos.z, o.x, o.z);
    $('fi-kind').textContent = 'Driver in Kochi';
    $('fi-name').textContent = p.name;
    $('fi-meta').textContent = !o ? 'Not in the city any more' : [r ? `${fmtDist(r.len)} by road` : `${fmtDist(Math.hypot(o.x - player.pos.x, o.z - player.pos.z))} away`, 'the route follows them as they drive', 'hold V to talk once you’re close'].join(' · ');
    const same = waypoint?.place.kind === 'driver' && waypoint.place.id === p.id;
    const btn = $('fi-route');
    btn.textContent = same ? 'Stop following' : `Drive to ${p.name}`;
    btn.className = same ? 'ghost' : 'primary';
    btn.disabled = !o && !same;
    btn.onclick = () => { if (same) clearWaypoint(); else if (o) setWaypoint({ kind: 'driver', id: o.id, name: o.name, x: o.x, z: o.z }, r); showInfo(p); fmap.dirty = true; };
    return;
  }
  const home = homeStand();
  const isHome = p.kind === 'stand' && home && Math.hypot(p.x - home.x, p.z - home.z) < 2;
  $('fi-kind').textContent = isHome ? 'Your home stand' : KIND_NAME[p.kind === 'dest' ? p.cat : p.kind] ?? 'Place';
  $('fi-name').textContent = p.name || KIND_NAME[p.kind] || 'Place';
  const r = graph.route(player.pos.x, player.pos.z, p.x, p.z);
  const what = { pump: `Petrol ₹${TUNE.litre * 10} for 10%`, chaya: `Chaya ₹${TUNE.chaya.price} · +${TUNE.chaya.gain}% energy`, workshop: 'Fixes brakes, engine, wiper and tyres', stand: 'Passengers come to you while you wait here' }[p.kind];
  $('fi-meta').textContent = [r ? `${fmtDist(r.len)} by road · about ${Math.max(1, Math.round(r.len / 1000 / 28 * 60))} min` : 'No road route from here', p.road, what].filter(Boolean).join(' · ');
  const same = waypoint?.place === p;
  const btn = $('fi-route');
  btn.textContent = same ? 'Remove route' : 'Set route';
  btn.className = same ? 'ghost' : 'primary';
  btn.disabled = !r && !same;
  btn.onclick = () => { if (same) clearWaypoint(); else setWaypoint(p, r); showInfo(p); fmap.dirty = true; };
}
function setWaypoint(place, route) {
  waypoint = { place, route: route ?? graph.route(player.pos.x, player.pos.z, place.x, place.z) };
  wpT = 2; fmap.dirty = true;
  wpBeam.position.set(place.x, 0, place.z); wpBeam.visible = true;
  alert(`Route set · ${place.name || KIND_NAME[place.kind]}`);
  stats.track('ow', { k: 'waypoint', kind: place.kind });
}
function clearWaypoint() { waypoint = null; wpBeam.visible = false; fmap.dirty = true; $('ow-wp').hidden = true; }
$('ow-wp').addEventListener('click', (e) => { if (e.target.classList.contains('wp-x')) clearWaypoint(); else toggleMap(true); });
// ---------- auto renewal: green rings around the city; drive through one and your auto is as good as new ----------
// (free, so nobody gets stuck with a broken auto and no money; also the code "aspirine")
const RENEW_COL = '#19e3b1';
const renewals = (() => {
  // eight stands spread across the map (each next one as far as possible from those already picked)
  const pick = [], pool = [...stands];
  if (!pool.length) return pick;
  pick.push(pool.reduce((b, s) => (Math.hypot(s.x, s.z) < Math.hypot(b.x, b.z) ? s : b), pool[0]));
  while (pick.length < Math.min(8, pool.length)) {
    let best = null, bd = -1;
    for (const s of pool) { const d = Math.min(...pick.map((p) => Math.hypot(p.x - s.x, p.z - s.z))); if (d > bd) { bd = d; best = s; } }
    pick.push(best);
  }
  return pick.map((s) => {
    const sp = standSpawn(s), beam = rides.beam(RENEW_COL);
    beam.scale.set(1.6, 1, 1.6); beam.position.set(sp.x, 0, sp.z); beam.visible = true;
    return { x: sp.x, z: sp.z, name: `${s.name} · Auto renewal`, beam, cd: 0 };
  });
})();
const dmgParts = () => Object.values(D.damage).reduce((a, b) => a + b, 0);
function renewAuto(why) {
  for (const k in D.damage) D.damage[k] = 0;
  D.petrol = Math.max(D.petrol, 50);
  sound.ding?.(); saveNow();
  note(why === 'cheat' ? 'info' : 'cash', why === 'menu' ? 'Auto rebuilt' : why === 'cheat' ? 'Aspirine' : 'Auto renewed', 'Good as new · no damage, at least half a tank');
  stats.track('ow', { k: 'renew', how: why });
}
// ---------- cheat codes (src/cheats.js): type them while driving, or in the pause menu ----------
function cheat(code, how) {
  if (!running) return;
  if (how === 'keys' && paused) setPaused(false);   // the P in "aspirine" paused the game on the way
  if (fmap.open) toggleMap();   // "leavemealone" has an M in it
  if (code === 'aspirine') renewAuto('cheat');
  if (code === 'unstick') { if (how === 'keys') camMode = (camMode + 2) % 3; if (paused) setPaused(false); unstick(); }   // typed while driving, its C changed the camera on the way: put it back
  if (code === 'leavemealone') {
    police.leaveAlone(90);
    note('police', 'Leave me alone', 'The police lose interest · 90 seconds');
  }
  sound.ding?.();
  stats.track('set', { k: 'cheat', v: code });   // counted on the dashboard as set:cheat=…
}
cheatKeys(cheat);
cheatField($('ps-cheat'), $('ps-cheat-go'), (c) => { cheat(c, 'box'); $('ps-cheat').placeholder = 'Done'; }, () => { $('ps-cheat').placeholder = 'Not a code'; });
let renewHintT = 20;
function updateRenewals(dt) {
  // broken down and can't pay the workshop: say where the free fix is (every few minutes, not more)
  if ((renewHintT -= dt) <= 0) {
    renewHintT = 15;
    if (running && !paused && dmgParts() > 0.6 && D.money < care.repairCost()) {
      renewHintT = 240;
      const n = renewals.reduce((b, r) => (Math.hypot(r.x - player.pos.x, r.z - player.pos.z) < Math.hypot(b.x - player.pos.x, b.z - player.pos.z) ? r : b), renewals[0]);
      const d = n ? Math.hypot(n.x - player.pos.x, n.z - player.pos.z) : 0;
      note('info', 'Free repair nearby', `Drive through the green Auto renewal ring${n ? ` ${fmtDist(d)} away` : ''} (on the map)`);
    }
  }
  for (const r of renewals) {
    r.cd = Math.max(0, r.cd - dt);
    r.beam.rotation.y += dt * 0.6;
    if (r.cd || Math.hypot(r.x - player.pos.x, r.z - player.pos.z) > 7) continue;
    r.cd = 60;
    if (dmgParts() > 0.02 || D.petrol < 50) renewAuto('ring');
  }
}
$('sv-reset').addEventListener('click', (e) => {
  if (e.target.dataset.sure !== '1') { e.target.dataset.sure = '1'; e.target.textContent = 'Tap again to start over'; setTimeout(() => { e.target.dataset.sure = ''; e.target.textContent = 'Start over'; }, 3000); return; }
  const keep = { name: D.name, stand: D.stand, auto: D.auto, settings: D.settings, seen: D.seen };
  Object.assign(D, defaults(), keep, { standSince: Date.now() });
  rides.clear(); if (police.active) police.cancel(); clearWaypoint();
  const sp = standSpawn(homeStand());
  player.pos.set(sp.x, 0, sp.z); player.heading = sp.h; player.speed = 0; camHeading = sp.h;
  saveNow(); setPaused(false);
  note('info', 'Fresh start', `₹200 and a fresh auto at ${homeStand().name}`);
  stats.track('ow', { k: 'reset' });
});

function updateWaypoint(dt) {
  const el = $('ow-wp');
  if (!waypoint) { el.hidden = true; return; }
  const p = waypoint.place;
  if (p.kind === 'driver') {
    // following a driver: the end of the route moves with them
    const o = cityNet.others.find((x) => x.id === p.id);
    if (!o) { alert(`${p.name} left the city`, 'warn'); clearWaypoint(); return; }
    if (Math.hypot(o.x - p.x, o.z - p.z) > 25) wpT = Math.min(wpT, 0.4);
    p.x = o.x; p.z = o.z; wpBeam.position.set(o.x, 0, o.z);
  }
  const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
  if (d < (p.kind === 'driver' ? 30 : 18)) { alert(p.kind === 'driver' ? `You're next to ${p.name} · ${cityNet.talking ? 'they can hear you' : `${VOICE_KEY.toLowerCase()} to talk`}` : `You're at ${p.name || KIND_NAME[p.kind]}`, 'cash'); clearWaypoint(); return; }
  if ((wpT -= dt) <= 0) { wpT = 2; waypoint.route = graph.route(player.pos.x, player.pos.z, p.x, p.z) ?? waypoint.route; }
  el.hidden = false;
  $('wp-text').textContent = `${fmtDist(waypoint.route?.len ?? d)} · ${p.name || KIND_NAME[p.kind]}`;
}

// ---------- stuck? hold R (or the code "unstick"): back on the nearest road, facing along it ----------
let unstickT = 0;
function unstick() {
  if (help.active) return;
  if (police.active) { alert('Not during a police stop', 'warn'); return; }
  const n = city.nearestRoad(player.pos.x, player.pos.z, 120, (e) => e.r);
  if (!n) return;
  const sg = n.seg, L = Math.hypot(sg.bx - sg.ax, sg.bz - sg.az) || 1;
  let tx = (sg.bx - sg.ax) / L, tz = (sg.bz - sg.az) / L;
  // a one-way road only one way; on a two-way road keep roughly the way you were facing
  if (!n.e.o && tx * Math.sin(player.heading) + tz * Math.cos(player.heading) < 0) { tx = -tx; tz = -tz; }
  // keep left: the left of the direction of travel is (tz, -tx)
  const off = Math.max(0, n.e.half * 0.5);
  player.pos.set(n.qx + tz * off, 0, n.qz - tx * off);
  player.heading = Math.atan2(tx, tz); player.speed = 0;
  camHeading = player.heading;
  city.warm(player.pos, 200);
  alert('Back on the road');
  stats.track('ow', { k: 'unstick' });
}
function readInput() {
  const k = TOUCH ? { up: input.up || touch.up, down: input.down || touch.down, left: input.left || touch.left, right: input.right || touch.right, brake: input.brake || touch.brake } : { ...input };
  const gp = navigator.getGamepads?.()[0];
  if (!gp) return k;
  const b = (i) => gp.buttons[i]?.value ?? 0, ax = gp.axes[0] ?? 0;
  return { up: k.up || b(7) > 0.1, down: k.down || b(6) > 0.1, brake: k.brake || b(0) > 0.5, left: k.left, right: k.right, steer: k.left || k.right ? undefined : Math.abs(ax) > 0.12 ? -ax : undefined };
}

// ---------- your horn (A1) ----------
function horn(on) {
  if (!sound.ctx) return;
  const h = HORNS.find((x) => x.id === D.auto.horn) ?? HORNS[0];
  if (h.id === 'classic') { sound.horn(on); return; }
  if (!on) return;
  if (horn.cd > performance.now()) return;
  horn.cd = performance.now() + 450;
  if (h.bulb) { sound.bulbHorn(0.9, 0); return; }
  if (h.tune) { h.freqs.forEach((f, k) => setTimeout(() => sound.beep([f, f * 1.5], k === 2 ? 0.32 : 0.14, 0.11, 'square', 1800), k * 160)); return; }
  sound.beep(h.freqs, 0.5, 0.16, 'sawtooth', 900);
}

// ---------- HUD ----------
const hudEl = $('hud');
hudEl.dataset.lang = settings.lang;
let alertQ = [], alertT = 0;
function alert(text, kind = 'info') {
  if (alertQ.some((a) => a.text === text)) return;
  const a = { text, kind, at: performance.now() };
  if (kind === 'bad' || kind === 'warn') {
    const i = alertQ.findIndex((q) => q.kind !== 'bad' && (kind === 'warn' ? q.kind !== 'warn' : true));
    alertQ.splice(i < 0 ? alertQ.length : i, 0, a);
    if (kind === 'bad' && alertT > 1.5) alertT = 1.5;   // cut the current one short
  } else alertQ.push(a);
  if (alertQ.length > 4) alertQ.length = 4;
}
function updateAlert(dt) {
  const el = $('ow-alert');
  alertT -= dt;
  if (alertT <= 0) {
    let a = alertQ.shift();
    while (a && a.kind === 'info' && performance.now() - a.at > 12000) a = alertQ.shift();
    el.hidden = !a;
    if (a) { el.dataset.k = a.kind; el.querySelector('span').textContent = a.text; alertT = 5; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; }
  }
}
// the other driver after you hit them: pay to settle it, or argue (they may let it go, or a crowd makes you pay double)
const WHO = { car: 'Car driver', bus: 'Bus driver', auto: 'Auto chettan', scooter: 'Scooter rider', tempo: 'Tempo driver', goods: 'Goods auto' };
let settleAt = -99;
function driverAsk(c, t) {
  if (asker.open || t - settleAt < 45) return;
  settleAt = t;
  const pay = SETTLE[c.type] ?? 100, who = WHO[c.type] ?? 'Driver';
  const q = driverQuestion(pick(DRIVER_HIT[c.type] ?? DRIVER_HIT.car), pay);
  asker.ask({ key: 'driver', who, line: q.line, choices: q.choices, def: 0, time: 10, onPick: (i) => {
    const cost = i === 0 ? pay : Math.random() < 0.5 ? 0 : pay * 2;
    say(i === 0 ? DRIVER_REPLY.settled : cost ? DRIVER_REPLY.crowd : DRIVER_REPLY.backed, who);
    if (cost) { const took = charge(cost); note('warn', i === 0 ? 'Settled on the spot' : 'The crowd took their side', who, `−₹${took}`); saveNow(); }
    stats.track('settle', { k: c.type, pay: cost, argue: i, ow: 1 });
  } });
}
let sayT = 0;
function say(line, who) {
  const el = $('speech');
  el.querySelector('.who').textContent = who ?? '';
  el.querySelector('.ml').textContent = line.ml; el.querySelector('.mg').textContent = line.mg;
  el.hidden = false; sayT = 4.5;
  sound.pop?.();
}
const fmt = (v) => `${v < 0 ? '−' : ''}₹${Math.abs(Math.round(v))}`;
const meters = { energy: $('ow-energy'), health: $('ow-health'), petrol: $('ow-petrol') };
function drawHud(dt) {
  $('ow-money').textContent = fmt(D.money);
  $('ow-money').classList.toggle('neg', D.money < 0);
  const ml = document.querySelector('.ow-money small'), mt = D.money < 0 ? 'Owed in the book' : 'Money';
  if (ml && ml.textContent !== mt) ml.textContent = mt;
  for (const k of ['energy', 'health', 'petrol']) {
    const el = meters[k], v = k === 'health' ? care.health : D[k];
    el.querySelector('.bar i').style.width = `${v}%`;
    const tgt = k === 'energy' ? care.sipping?.to : k === 'petrol' ? care.filling?.to : 0;
    el.querySelector('.bar u').style.width = `${tgt ?? 0}%`;
    const low = k === 'energy' ? v < TUNE.lowEnergy : k === 'health' ? v < 30 : v < TUNE.petrolWarn;
    el.classList.toggle('low', low && v > 0);
    el.classList.toggle('empty', v <= 0);
    el.querySelector('.pct').textContent = v <= 0 ? (k === 'energy' ? 'Tired' : k === 'health' ? 'Broken' : 'Empty') : low ? `Low ${Math.ceil(v)}%` : `${Math.ceil(v)}%`;
  }
  // damage shows on the auto; the dashboard only lights a small warning for each hurt part
  const warn = care.damaged.map(([k, v]) => `<span class="${v >= 0.6 ? 'bad' : ''}">${PARTS[k].name}${v >= 1 ? ' gone' : v >= 0.6 ? ' bad' : ''}</span>`).join('');
  if (warn !== drawHud.warn) { $('ow-warn').innerHTML = warn; drawHud.warn = warn; }
  $('ow-kmh').textContent = Math.round(player.kmh);
  const c = formatClock(gameHour);
  $('ow-clock').textContent = c.text; $('ow-ap').textContent = c.ap;
  $('ow-wx').textContent = raining ? 'Rain' : cloud > 0.5 ? 'Cloudy' : '';
  if ((drawHud.roadT = (drawHud.roadT ?? 0) - dt) <= 0) { drawHud.roadT = 0.5; $('ow-road').textContent = city.roadName(player.pos.x, player.pos.z); }
  if (sayT > 0 && (sayT -= dt) <= 0) $('speech').hidden = true;
}

// passenger card
function acceptRide() { if (rides.state === 'offer') rides.accept(); }
$('pc-yes').addEventListener('click', acceptRide);
$('pc-no').addEventListener('click', () => rides.decline());
function drawPax() {
  const el = $('ow-pax'), r = rides.ride, st = rides.state;
  el.hidden = !r || st === 'idle';
  if (el.hidden) return;
  el.dataset.state = st;
  $('pc-av').textContent = r.name[0];
  $('pc-name').textContent = r.name;
  if (st === 'offer') {
    const d = Math.hypot(r.spot.x - player.pos.x, r.spot.z - player.pos.z);
    $('pc-k').textContent = 'Ride request';
    $('pc-line').textContent = `To ${r.dest.name}`;
    $('pc-meta').textContent = `Waiting ${Math.round(d / 10) * 10} m away${r.spot.road ? ` on ${r.spot.road}` : ''} · ${(r.route.len / 1000).toFixed(1)} km ride · ${Math.ceil(r.offerT)} s`;
    $('pc-fare').textContent = `~₹${r.est}`;
  } else if (st === 'pickup' || st === 'boarding') {
    const d = Math.hypot(r.spot.x - player.pos.x, r.spot.z - player.pos.z);
    $('pc-k').textContent = 'Pick up';
    $('pc-line').textContent = `Waving at the yellow light · ${Math.round(d / 10) * 10} m`;
    $('pc-meta').textContent = `Going to ${r.dest.name}. Stop beside them.`;
    $('pc-fare').textContent = `~₹${r.est}`;
  } else if (st === 'asking') {
    $('pc-k').textContent = 'Talking';
    $('pc-line').textContent = `Going to ${r.dest.name}`;
    $('pc-meta').textContent = TOUCH ? 'Tap a reply' : 'Reply with 1 or 2';
    $('pc-fare').textContent = `~₹${r.est}`;
  } else if (st === 'riding' || st === 'paying') {
    $('pc-k').textContent = r.fixed ? `Fixed fare · no meter` : st === 'paying' ? 'Paying' : r.hurry ? 'On the meter · in a hurry' : 'On the meter';
    $('pc-line').textContent = `To ${r.dest.name}`;
    const left = r.gps?.len ?? r.left;
    const late = r.time > r.eta;
    $('pc-meta').textContent = `${left > 950 ? `${(left / 1000).toFixed(1)} km` : `${Math.round(left / 10) * 10} m`} to go · ${r.km.toFixed(1)} km driven${late ? ' · running late' : ''}`;
    $('pc-fare').textContent = `₹${r.fare}`;
  }
}

// chaya kada / pump / workshop: price, what you get, one main button
const SHOP_IC = {
  chaya: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3c0 1.5 1 1.5 1 3M12 3c0 1.5 1 1.5 1 3"/></svg>',
  pump: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M3 21h12M6 8h6"/><path d="M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3"/></svg>',
  workshop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>',
};
let shopAt = null;
function nearShop() {
  if (Math.abs(player.speed) > 1.5 || help.active || cityTow.towed) return null;
  let best = null, bd = care.stuck ? 18 : 11;   // a towed auto is dropped a little short of the door: still "at" the shop
  for (const p of city.places) {
    if (p.kind !== 'chaya' && p.kind !== 'pump' && p.kind !== 'workshop') continue;
    const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function drawShop() {
  let p = nearShop() ?? (care.sipping || care.filling || care.fixing ? shopAt : null);
  if (p && care.stuck && !(D.petrol <= 0 ? p.kind === 'pump' : p.kind === 'workshop')) p = null;
  const el = $('ow-shop');
  if (!p) { el.hidden = true; shopAt = null; return; }
  if (p !== shopAt) { shopAt = p; el.hidden = false; $('sh-note').textContent = ''; delete $('sh-note').dataset.msg; delete $('sh-note').dataset.auto; stats.track('ow', { k: `shop-${p.kind}` }); }
  $('sh-ic').innerHTML = SHOP_IC[p.kind];
  $('sh-kind').textContent = p.kind === 'chaya' ? 'Chaya kada' : p.kind === 'pump' ? 'Petrol pump' : 'Workshop';
  $('sh-name').textContent = p.name;
  const btn = $('sh-buy'), prog = $('sh-prog');
  let what, label, dis = false, pr = null;
  if (p.kind === 'chaya') {
    const o = care.chayaOffer();
    what = `Chaya ₹${o.price} · <em>+${TUNE.chaya.gain}% energy over ${TUNE.chaya.secs} seconds</em>`;
    if (care.sipping) { label = 'Drinking…'; dis = true; pr = 1 - care.sipping.left / TUNE.chaya.secs; }
    else if (o.full) { label = 'You’re fresh'; dis = true; }
    else label = `Have a chaya · ₹${o.price}`;
  } else if (p.kind === 'pump') {
    const o = care.fuelOffer(money);
    what = `Petrol · <em>₹${TUNE.litre * 100} for a full tank · you have ${Math.ceil(D.petrol)}%</em>`;
    if (care.filling) { label = 'Filling…'; dis = true; pr = D.petrol / Math.max(1, care.filling.to); }
    else if (o.full) { label = 'Tank is full'; dis = true; }
    else if (o.rescue) label = o.free ? `Fill ${TUNE.rescue}% · pay later` : `Fill ${TUNE.rescue}% · ₹${o.price} in the book`;
    else if (o.price <= 0) { label = 'Not enough money'; dis = true; }
    else label = o.partial ? `Fill ₹${o.price} worth` : `Fill up · ₹${o.price}`;
  } else {
    const o = care.repairOffer(money);
    what = o.parts.length ? o.parts.map((k) => `${PARTS[k].name} ${Care.state(D.damage[k])}`).join(' · ') + ` · <em>about ${Math.round(care.fixSecs(o))} s</em>` : 'Nothing to fix · <em>your auto is in good shape</em>';
    if (care.fixing) { label = care.fixing.to ? 'Patching…' : 'Fixing…'; dis = true; pr = 1 - care.fixing.left / care.fixing.total; }
    else if (o.kind === 'none') { label = 'All good'; dis = true; }
    else if (o.kind === 'all') label = `Fix it all · ₹${o.price}`;
    else if (o.kind === 'some') label = `Fix ${o.fix.map((k) => PARTS[k].name.toLowerCase()).join(' & ')} · ₹${o.price}`;
    else if (o.kind === 'patch') label = o.free ? 'Get me going · pay later' : `Get me going · ₹${o.price} in the book`;
    else { label = 'Not enough money'; dis = true; }
    // say why the full fix isn't on offer and what happens next
    const why = o.kind === 'some' ? `Fixing it all is ₹${o.total}. The rest can wait till you have the money.`
      : o.kind === 'patch' ? (o.free ? 'Chettan patches it up for nothing today. Pay him when you can.' : `Fixing it all is ₹${o.total}. Chettan can patch it up so it drives, and write it in the book.`)
      : o.kind === 'short' ? 'It still drives. Take a few rides and come back.' : '';
    if (!care.fixing && $('sh-note').dataset.auto !== why && !$('sh-note').dataset.msg) { $('sh-note').textContent = why; $('sh-note').dataset.auto = why; }
  }
  if (drawShop.what !== what) { $('sh-what').innerHTML = what; drawShop.what = what; }
  btn.textContent = label + (TOUCH || dis ? '' : '  ·  F'); btn.disabled = dis;
  prog.hidden = pr === null; if (pr !== null) prog.firstElementChild.style.width = `${Math.round(clamp(pr, 0, 1) * 100)}%`;
}
$('sh-buy').addEventListener('click', () => {
  const p = shopAt; if (!p || $('sh-buy').disabled) return;
  let ok = false;
  const before = D.money;
  if (p.kind === 'chaya') { ok = care.buyChaya(money); if (ok) { stats.track('ow', { k: 'chaya' }); sound.cash(); } }
  if (p.kind === 'pump') { ok = !!care.buyFuel(money); if (ok) sound.cash(); }
  if (p.kind === 'workshop') { ok = !!care.buyRepair(money); if (ok) { sound.cash(); stats.track('ow', { k: 'repair' }); } }
  const nt = $('sh-note');
  if (!ok) nt.textContent = 'Not enough money. Take a ride first: fares pay the book off.';
  else if (D.money < 0 && before > D.money) nt.textContent = `Chettan wrote ₹${Math.round(Math.min(before, 0) - D.money + Math.max(before, 0))} in the book. Your fares pay it back.`;
  else if (ok && before === D.money && D.money < 0) nt.textContent = 'Nothing in the book for this one. Pay him when you can.';
  nt.dataset.msg = '1';
  if (ok) saveNow();
});

// help call: choose pump or workshop, then see the helper coming
function drawHelp() {
  const el = $('ow-help');
  // a pump or workshop right here can fix it; anywhere else, offer the tow
  const fixHere = shopAt && (D.petrol <= 0 ? shopAt.kind === 'pump' : shopAt.kind === 'workshop');
  const a = cityTow.ask;
  const show = !!a || (care.stuck && Math.abs(player.speed) < 0.6 && !fixHere);
  el.hidden = !show;
  if (!show) return;
  const acts = $('hp-acts');
  $('hp-now').parentElement.hidden = !!a?.helper;   // the mechanic is there whenever no driver is on the way
  if (a) {
    acts.hidden = true;
    if (!a.helper) {
      const n = cityTow.asked;
      $('hp-title').textContent = 'Waiting for a driver to accept…';
      $('hp-text').textContent = `${n ? `${n} driver${n > 1 ? 's' : ''} in Kochi can see your request` : 'No other driver is in Kochi right now · the request stays open for whoever comes'} · tow to ${a.place.name}. Only real drivers tow.`;
    } else if (!a.tied) {
      $('hp-title').textContent = `${cityTow.name(a.helper)} is coming to tow you`;
      $('hp-text').textContent = `${Math.round((a.dist ?? 0) / 10) * 10} m away · to ${a.place.name}`;
    } else {
      $('hp-title').textContent = `${cityTow.name(a.helper)} is towing you`;
      $('hp-text').textContent = `To ${a.place.name} · ${Math.round(Math.hypot(player.pos.x - a.place.x, player.pos.z - a.place.z) / 10) * 10} m to go`;
    }
    return;
  }
  {
    const why = D.petrol <= 0 ? 'Out of petrol.' : care.broken ? 'Too many hits: the auto has broken down.' : D.damage.engine >= 1 ? 'The engine has given up.' : 'A tyre is gone.';
    $('hp-title').textContent = care.broken ? 'Auto broken down' : 'Auto stopped';
    const online = cityNet.active;
    $('hp-text').textContent = online ? `${why} Ask the other drivers in Kochi for a tow (only real drivers tow, and the city pays them), or have a mechanic patch it here.` : `${why} No other drivers to ask right now: a mechanic can patch it here so you can drive to a workshop.`;
    acts.hidden = !online;
    const pumpFirst = D.petrol <= 0;
    const [pb, wb] = [acts.querySelector('[data-help="pump"]'), acts.querySelector('[data-help="workshop"]')];
    pb.className = pumpFirst ? 'primary' : 'ghost'; wb.className = pumpFirst ? 'ghost' : 'primary';
    if ((acts.firstElementChild === pb) !== pumpFirst) acts.prepend(pumpFirst ? pb : wb);
  }
}
// no tow to be had (playing alone, or tired of waiting): a mechanic comes on a scooter and patches the auto
// where it stands, enough to drive it to a workshop or a pump yourself. Nobody but a real driver tows.
function mechanic() {
  const o = care.roadsidePatch(money);
  note('cash', 'A mechanic came by on his scooter', o.price ? `Patched up so it drives · ₹${o.price} in the book` : 'Patched up so it drives · pay him when you can');
  stats.track('ow', { k: 'mechanic' });
  saveNow();
}
document.querySelectorAll('[data-help]').forEach((b) => b.addEventListener('click', () => {
  if (cityTow.ask) return;
  // every real driver in the city gets the request; it stays open until one of them accepts
  if (cityTow.request(b.dataset.help)) { stats.track('ow', { k: 'tow-asked' }); return; }
  mechanic();
}));
$('hp-now').addEventListener('click', () => { cityTow.giveUp(); mechanic(); });

// ---------- towing between real drivers in the shared city (src/tow.js) ----------
// Your auto stops: every real driver in the city sees a red request and can accept or reject it. Whoever
// accepts drives to you, ties the rope and pulls you to the workshop or pump; the city pays them. No city
// (NPC) driver ever tows: the request stays open until a player takes it, or you call the mechanic instead.
function towEvents() {
  for (const e of cityTow.events.splice(0)) {
    if (e.type === 'left') note('warn', `${e.name} had to go`, 'Your request is open to the other drivers again');
    if (e.type === 'coming') { note('info', `${e.name} accepted your request`, 'Stay where you are · they are driving to you'); stats.track('ow', { k: 'tow-player-coming' }); }
    if (e.type === 'tied') { note('info', 'Rope tied', `${e.name} is towing you to ${e.place.name}`); rides.abandon({ night: false }); }
    if (e.type === 'arrived') { note('cash', `${e.name} got you to ${e.place.name}`, 'Ellam sheriyaakum! · the city pays the helper'); city.warm(player.pos, 200); saveNow(); stats.track('ow', { k: 'tow-player-done' }); }
    if (e.type === 'hooked') { note('info', `Rope tied to ${e.name}’s auto`, `Take it slow to ${e.place?.name ?? 'the workshop'} · they follow your track`); if (e.place) setWaypoint({ kind: e.place.kind ?? 'workshop', name: e.place.name, x: e.place.x, z: e.place.z }); }
    if (e.type === 'paid') { D.money += e.pay; sound.cash(); note('cash', `${e.name}: “Thanks, machaa!”`, `You towed them to ${e.place?.name ?? 'safety'} · the city paid you ₹${e.pay}`); clearWaypoint(); saveNow(); stats.track('ow', { k: 'tow-player-paid', amt: e.pay }); }
    if (e.type === 'cancelled') { note('info', `${e.name} doesn’t need the tow any more`, ''); clearWaypoint(); }
    if (e.type === 'taken') { note('info', `Someone else is going for ${e.name}`, ''); clearWaypoint(); }
  }
  // while you drive to them, the route follows their auto
  const g = cityTow.give;
  if (g && !g.tied && waypoint?.place.kind === 'driver' && waypoint.place.id === g.id) { const r = cityNet.remotes.get(g.id); if (r) { waypoint.place.x = r.pos.x; waypoint.place.z = r.pos.z; } }
}
// the red request the nearby drivers get (and, once accepted, how the tow is going)
function drawTowOffer() {
  const el = $('towoffer'), g = cityTow.give;
  const free = !cityTow.ask && !help.active && !care.stuck && !rides.riding && !shopAt;
  const o = !g && free ? cityTow.offers()[0] : null;
  el.hidden = !g && !o;
  if (el.hidden) { drawTowOffer.id = null; return; }
  el.classList.toggle('going', !!g);
  $('to-yes').hidden = !!g; $('to-no').hidden = !!g; $('to-stop').hidden = !g;
  if (g) {
    $('to-kind').textContent = g.tied ? 'Towing' : 'On your way';
    $('to-title').textContent = g.tied ? `Towing ${g.name}` : `Going to help ${g.name}`;
    $('to-text').textContent = g.tied ? `To ${g.place?.name ?? 'the workshop'} · ${Math.round((g.left ?? 0) / 10) * 10} m to go · keep it under 25 km/h` : `${Math.round((g.far ?? 0) / 10) * 10} m away · follow the white route to their auto`;
  } else {
    el.dataset.id = o.id;
    if (drawTowOffer.id !== o.id) { drawTowOffer.id = o.id; sound.beep?.([660, 520], 0.5, 0.09, 'square', 1800); }   // a new request: two warning tones
    $('to-kind').textContent = 'Breakdown · help needed';
    $('to-title').textContent = `${o.name}’s auto has broken down`;
    $('to-text').textContent = `${Math.round(o.dist / 10) * 10} m from you · needs a tow to ${o.place} · the city pays you about ₹${50 + Math.round((o.dist / 1000) * 15)}. Take this request?`;
  }
}
$('to-yes').addEventListener('click', () => {
  const id = $('towoffer').dataset.id, r = id && cityNet.remotes.get(id);
  if (!r || cityTow.give) return;
  cityTow.accept(id);
  setWaypoint({ kind: 'driver', id, name: cityTow.name(id), x: r.pos.x, z: r.pos.z });
  stats.track('ow', { k: 'tow-player-accept' });
});
$('to-no').addEventListener('click', () => { const id = $('towoffer').dataset.id; if (id) { cityTow.decline(id); stats.track('ow', { k: 'tow-player-reject' }); } });
$('to-stop').addEventListener('click', () => { const g = cityTow.give; if (g) { cityTow.drop(); clearWaypoint(); note('info', `You let go of ${g.name}’s rope`, 'Their request goes back to the other drivers'); } });

// ---------- minimap ----------
const mm = $('minimap'), mx = mm.getContext('2d');
const MM_COL = { pump: '#4fa3d9', chaya: '#2fd36c', workshop: '#c77dff', stand: '#f7c600' };
let mmT = 0;
function drawMap(dt) {
  if ((mmT -= dt) > 0) return;
  mmT = TOUCH ? 0.08 : 0.04;
  const W = mm.width, big = hudEl.classList.contains('bigmap'), R = big ? 700 : 240, S = W / 2 / R;
  const px = player.pos.x, pz = player.pos.z, rot = -player.heading + Math.PI;
  mx.setTransform(1, 0, 0, 1, 0, 0);
  mx.fillStyle = '#2f3a45'; mx.fillRect(0, 0, W, W);   // the same city-map colours as the full map (M)
  mx.save();
  mx.translate(W / 2, W / 2); mx.rotate(-rot); mx.scale(S, S); mx.translate(-px, -pz);
  // water
  mx.fillStyle = '#1d4466';
  for (const w of city.water) { mx.beginPath(); w.ring.forEach((p, i) => (i ? mx.lineTo(p[0], p[1]) : mx.moveTo(p[0], p[1]))); mx.closePath(); mx.fill(); }
  // roads, the small ones first
  const segs = [];
  city.roadGrid.each(px, pz, R * 1.45, (s) => segs.push(s));
  segs.sort((a, b) => a.e.rank - b.e.rank);
  mx.lineCap = 'round';
  for (const s of segs) {
    mx.strokeStyle = s.e.rank >= 4 ? '#eceef0' : s.e.rank >= 2 ? '#aab3bc' : '#7d8894';
    mx.lineWidth = Math.max(s.e.half * 2, (big ? 3 : 2.2) / S);
    mx.beginPath(); mx.moveTo(s.ax, s.az); mx.lineTo(s.bx, s.bz); mx.stroke();
  }
  // the GPS lines, each on a dark casing so it reads over the pale main roads: your own route (purple) under
  // the ride's (blue to the pickup, green to the drop)
  const gpsLine = (pts, col, w) => {
    mx.lineJoin = 'round';
    mx.beginPath(); pts.forEach((p, i) => (i ? mx.lineTo(p[0], p[1]) : mx.moveTo(p[0], p[1])));
    mx.strokeStyle = 'rgba(10,12,16,0.85)'; mx.lineWidth = (w + 3) / S; mx.stroke();
    mx.strokeStyle = col; mx.lineWidth = w / S; mx.stroke();
  };
  if (waypoint?.route) gpsLine(waypoint.route.pts, ROUTE_COL.mine, 5);
  const gps = rides.ride?.gps;
  if (gps && rides.state !== 'offer') gpsLine(gps.pts, rides.riding ? ROUTE_COL.drop : ROUTE_COL.pickup, 5);
  mx.restore();
  // places as dots, the passenger and the drop as rings, clamped to the edge when far
  const toMap = (x, z) => { const dx = x - px, dz = z - pz, c = Math.cos(-rot), s = Math.sin(-rot); return [W / 2 + (dx * c - dz * s) * S, W / 2 + (dx * s + dz * c) * S]; };
  const tired = D.energy < TUNE.lowEnergy, dry = D.petrol < TUNE.petrolWarn;
  for (const p of city.places) {
    const col = MM_COL[p.kind]; if (!col) continue;
    if (Math.abs(p.x - px) > R * 1.4 || Math.abs(p.z - pz) > R * 1.4) continue;
    const [x, y] = toMap(p.x, p.z);
    const hot = (tired && p.kind === 'chaya') || (dry && p.kind === 'pump');
    mx.fillStyle = col; mx.beginPath(); mx.arc(x, y, hot ? 7 : big ? 4 : 3.5, 0, 7); mx.fill();
    if (hot) { mx.strokeStyle = '#fff'; mx.lineWidth = 2; mx.stroke(); }
  }
  for (const r of renewals) {
    if (Math.abs(r.x - px) > R * 1.4 || Math.abs(r.z - pz) > R * 1.4) continue;
    const [x, y] = toMap(r.x, r.z);
    mx.save(); mx.translate(x, y); mx.rotate(Math.PI / 4);
    mx.fillStyle = '#111'; mx.fillRect(-6.5, -6.5, 13, 13); mx.fillStyle = RENEW_COL; mx.fillRect(-5, -5, 10, 10);
    mx.restore();
  }
  const pin = (x, z, col) => {
    let [u, v] = toMap(x, z);
    const dx = u - W / 2, dy = v - W / 2, d = Math.hypot(dx, dy), lim = W / 2 - 12;
    if (d > lim) { u = W / 2 + (dx / d) * lim; v = W / 2 + (dy / d) * lim; }
    mx.fillStyle = col; mx.strokeStyle = '#111'; mx.lineWidth = 3;
    mx.beginPath(); mx.arc(u, v, 9, 0, 7); mx.fill(); mx.stroke();
  };
  if (rides.ride && (rides.state === 'pickup' || rides.state === 'offer')) pin(rides.ride.spot.x, rides.ride.spot.z, ROUTE_COL.pickup);
  if (rides.riding) pin(rides.ride.dest.x, rides.ride.dest.z, ROUTE_COL.drop);
  if (help.mesh) pin(help.mesh.position.x, help.mesh.position.z, '#ffffff');
  if (waypoint) pin(waypoint.place.x, waypoint.place.z, ROUTE_COL.mine);
  // the other players: an arrow in their colour, their name under it (only the ones on this map)
  mx.font = '800 11px "Baloo Chettan 2", sans-serif'; mx.textAlign = 'center'; mx.textBaseline = 'top';
  // (bigger than the places, so friends stand out; the ones off this map sit on its rim with how far they are)
  for (const o of cityNet.others) {
    let [u, v] = toMap(o.x, o.z);
    const dx = u - W / 2, dy = v - W / 2, dd = Math.hypot(dx, dy), lim = W / 2 - 14;
    if (dd > lim) {
      u = W / 2 + (dx / dd) * lim; v = W / 2 + (dy / dd) * lim;
      mx.save(); mx.translate(u, v); mx.rotate(Math.atan2(dy, dx));
      mx.fillStyle = o.color; mx.strokeStyle = '#111'; mx.lineWidth = 2;
      mx.beginPath(); mx.moveTo(10, 0); mx.lineTo(-4, -7); mx.lineTo(-4, 7); mx.closePath(); mx.fill(); mx.stroke();
      mx.restore();
      const m = Math.hypot(o.x - px, o.z - pz), txt = m >= 950 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m / 10) * 10}m`;
      const ty = v > W / 2 ? v - 20 : v + 9;
      mx.lineWidth = 3; mx.strokeStyle = 'rgba(0,0,0,.85)'; mx.strokeText(`${o.name} ${txt}`, Math.min(W - 30, Math.max(30, u)), ty); mx.fillStyle = o.color; mx.fillText(`${o.name} ${txt}`, Math.min(W - 30, Math.max(30, u)), ty);
      continue;
    }
    mx.fillStyle = '#111'; mx.beginPath(); mx.arc(u, v, 10, 0, 7); mx.fill();
    mx.fillStyle = o.color; mx.beginPath(); mx.arc(u, v, 8.5, 0, 7); mx.fill();
    mx.save(); mx.translate(u, v); mx.rotate(player.heading - o.h);   // the same heading as yours points up
    mx.fillStyle = '#fff'; mx.strokeStyle = '#111'; mx.lineWidth = 1.2;
    mx.beginPath(); mx.moveTo(0, -6); mx.lineTo(4.5, 4.5); mx.lineTo(0, 2); mx.lineTo(-4.5, 4.5); mx.closePath(); mx.fill(); mx.stroke();
    mx.restore();
    mx.lineWidth = 3; mx.strokeStyle = 'rgba(0,0,0,.85)'; mx.strokeText(o.name, u, v + 12); mx.fillStyle = o.color; mx.fillText(o.name, u, v + 12);
  }
  // you
  mx.fillStyle = '#fff'; mx.strokeStyle = '#111'; mx.lineWidth = 2.5;
  mx.beginPath(); mx.moveTo(W / 2, W / 2 - 13); mx.lineTo(W / 2 + 9, W / 2 + 10); mx.lineTo(W / 2, W / 2 + 5); mx.lineTo(W / 2 - 9, W / 2 + 10); mx.closePath(); mx.fill(); mx.stroke();
}

// ---------- tired: dim (or banner) ----------
function drawDim() {
  const dim = care.dimming > 0;
  $('ow-dim').hidden = !(dim && settings.dim === 'dim');
  const ban = $('ow-banner');
  const banner = dim && settings.dim === 'banner';
  ban.hidden = !banner;
  if (banner) ban.textContent = 'Take a break · ഒരു ചായ കുടിക്കാം · chaya kadas are green on the map';
}

// ---------- flow: first visit → setup, else welcome back → home stand ----------
const ovl = (id, on) => { $(id).hidden = !on; };
ovl('ow-loading', false);
function storageNote(el) {
  if (save.ok) return;
  el.textContent = save.reason === 'full' ? 'This browser’s storage is full, so progress can’t be saved. You can still play; it lasts until you close the tab.' : 'This browser is blocking storage (private mode?), so progress can’t be saved. You can still play; it lasts until you close the tab.';
  el.classList.add('ow-err');
}

function setupScreen() {
  ovl('ow-setup', true);
  storageNote($('su-store'));
  const name = $('su-name');
  name.value = D.name;
  // stands near the big roads first: that's where the passengers are
  const ranked = [...stands].sort((a, b) => (RANK[city.data.edges[b.edge]?.c] ?? 0) - (RANK[city.data.edges[a.edge]?.c] ?? 0) || a.name.localeCompare(b.name));
  let pickStand = D.stand ? homeStand() : ranked[0], pickColor = D.auto.color;
  const list = $('su-stands');
  list.textContent = '';
  for (const s of ranked) {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'radio');
    b.innerHTML = `<b></b><small></small>`;
    b.querySelector('b').textContent = s.name; b.querySelector('small').textContent = s.road || 'Kochi';
    b.classList.toggle('on', s === pickStand);
    b.addEventListener('click', () => { pickStand = s; list.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); lookAt(s); });
    list.appendChild(b);
  }
  swatches($('su-colors'), () => pickColor, (id) => { pickColor = id; });
  lookAt(pickStand);
  $('su-go').onclick = () => {
    const c = clean(name.value, 16);
    const err = $('su-err');
    if (c.bad) { err.textContent = 'Please choose another name. Other drivers will see it.'; err.hidden = false; return; }
    if (!c.text) { err.textContent = 'Type a name for your auto stand mates.'; err.hidden = false; name.focus(); return; }
    err.hidden = true;
    D.name = c.text; D.stand = { name: pickStand.name, x: pickStand.x, z: pickStand.z }; D.standSince = Date.now();
    D.auto.color = pickColor;
    save.fresh = false; saveNow();
    stats.track('ow', { k: 'setup-done' });
    ovl('ow-setup', false);
    rebuildAuto();
    enter();
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('su-go').click(); });
}
function swatches(el, get, set) {
  el.textContent = '';
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.type = 'button'; b.title = c.name; b.setAttribute('aria-label', c.name);
    b.style.background = c.body; b.style.setProperty('--trim', c.trim);
    b.classList.toggle('on', get() === c.id);
    b.addEventListener('click', () => { set(c.id); el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
    el.appendChild(b);
  }
}
function welcomeScreen() {
  ovl('ow-welcome', true);
  $('wc-name').textContent = `Welcome back, ${D.name}`;
  $('wc-stand').textContent = homeStand().name;
  $('wc-sum').innerHTML = `<div><small>Money</small><b>${fmt(D.money)}</b></div><div><small>Energy</small><b>${Math.ceil(D.energy)}%</b></div><div><small>Petrol</small><b>${Math.ceil(D.petrol)}%</b></div>`;
  storageNote($('wc-stand').parentElement);
  lookAt(homeStand());
  $('wc-go').onclick = () => { ovl('ow-welcome', false); enter(); };
}
// the menu's drone shot circles the chosen stand
let orbitAt = null, orbit = 0;
function lookAt(st) { orbitAt = st; city.warm(new THREE.Vector3(st.x, 0, st.z), 220); }

// ---------- the microphone: asked for before you drive in (Kochi is shared, drivers talk) ----------
let micState = 'off';   // on (allowed) | off (not asked yet, or skipped) | blocked
function setMic(st) {
  micState = st;
  const chip = $('ow-micchip');
  chip.hidden = cityNet.off || !running;   // no voice when playing offline (?solo)
  const air = cityNet.talking, off = st === 'blocked' ? 'blocked' : 'off';
  chip.dataset.st = air ? 'air' : off;
  chip.classList.toggle('speak', air && cityNet.speaking);
  chip.setAttribute('aria-pressed', air);
  // phones keep it short (the MIC button is right there); desktop says which key
  $('ow-mictext').textContent = air ? (TOUCH ? 'Voice on' : 'Voice on · V') : off === 'blocked' ? (TOUCH ? 'Mic blocked' : 'Mic blocked · fix') : TOUCH ? 'Voice off' : 'Voice off · V';
  chip.title = air ? 'Voice is on: drivers within about 60 m hear you when you speak. Click to turn it off.' : 'Turn voice on to talk to the drivers near you';
  $('ow-voiceset')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b.dataset.v === 'on') === cityNet.talkHeld));
}
// voice comes on by itself when you drive in if you left it on last time, or have just allowed the mic
let voiceWanted = false;
async function askMicNow() {
  const r = await cityNet.askMic();
  setMic(r.ok ? 'on' : 'blocked');
  return r;
}
function micGate() {
  return new Promise(async (done) => {
    const p = await micPermission();
    if (p === 'granted' || cityNet.off) { setMic(p === 'granted' ? 'on' : 'off'); voiceWanted = p === 'granted' && cityNet.voicePref === '1'; done(); return; }
    ovl('ow-mic', true);
    const help = $('om-help');
    help.hidden = true;
    if (p === 'denied') { help.textContent = micHelp('denied'); help.hidden = false; $('om-allow').textContent = 'Try again'; }
    const finish = () => { ovl('ow-mic', false); done(); };
    $('om-allow').onclick = async () => {
      const r = await askMicNow();
      if (r.ok) { voiceWanted = true; stats.track('ow', { k: 'mic', v: 'on' }); finish(); return; }
      help.textContent = micHelp(r.reason); help.hidden = false; $('om-allow').textContent = 'Try again';
      stats.track('ow', { k: 'mic', v: r.reason });
    };
    $('om-skip').onclick = () => { setMic(p === 'denied' ? 'blocked' : 'off'); stats.track('ow', { k: 'mic', v: 'skip' }); finish(); };
  });
}
$('ow-micchip').addEventListener('click', () => cityNet.toggleVoice());
$('ow-voiceset').addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.v; if (v) cityNet.talk(v === 'on'); });
cityNet.on('talk', () => setMic(micState));
cityNet.on('speak', () => setMic(micState));
setInterval(() => {
  if (!running) return;
  if (voiceWanted && cityNet.online) { voiceWanted = false; cityNet.talk(true); }
  setMic(micState);
}, 1500);

async function enter(at = null) {
  if (!at) await micGate(); else { const p = await micPermission(); setMic(p === 'granted' ? 'on' : p === 'denied' ? 'blocked' : 'off'); }
  goFullscreen();
  const sp = at ?? standSpawn(homeStand());
  if (at) camMode = at.cam ?? camMode;
  await city.ready(new THREE.Vector3(sp.x, 0, sp.z), 220);
  player.pos.set(sp.x, 0, sp.z); player.heading = sp.h; player.speed = 0;
  camHeading = player.heading; camPos.set(sp.x - Math.sin(sp.h) * 6, 3, sp.z - Math.cos(sp.h) * 6);
  city.warm(player.pos, 300);
  hudEl.hidden = false;
  running = true;
  cityNet.start(D.name, D.auto.color);
  sound.start();
  // back after a graphics reload: no click has happened yet, so the sound waits for the first key or tap
  if (at) { const wake = () => { sound.start(); removeEventListener('keydown', wake); removeEventListener('pointerdown', wake); }; addEventListener('keydown', wake); addEventListener('pointerdown', wake); }
  sound.setRain(raining);
  sound.radio.tune(0);
  sound.radio.onStatus = (st, info) => { if (st === 'Live') radioNote(`${info.freq} · ${info.name}`, `Live · ${info.genre}`, 'live'); if (st === 'Offline') radioNote(`${info.name} is off air`, 'Tuning to the next station…', 'off'); };
  applySettings();
  stats.started({ quality: settings.quality, lang: settings.lang, scale: 1 });
  live.refresh();
  stats.track('ow', { k: 'enter' }, true);
  if (at) { alert('Back on the road · the graphics restarted', 'info'); stats.track('ow', { k: 'resumed' }); return; }
  alert(`${homeStand().name} · wait here for a passenger, or drive and take a request`);
  // the first drive: the few keys that matter (once)
  if (!D.seen.keys) {
    D.seen.keys = 1; saveNow();
    if (TOUCH) { alert('Gas and brake on the right, steer on the left · tap the small map for the city map'); }
    else { alert('W A S D to drive · E accepts a ride, X skips it · F buys at a shop'); alert('M opens the city map: pumps, workshops, chaya kadas · Esc for the menu'); }
  }
  if (!save.ok) setTimeout(() => alert('Progress can’t be saved in this browser', 'warn'), 5200);
  else if (!D.seen.code && D.stats.rides >= 1) { D.seen.code = 1; }
}

// ---------- pause: my auto, settings, save ----------
function setPaused(p) {
  if (!running) return;
  paused = p;
  stats.setPlaying(!p);
  if (p) { releaseTouch(actions); horn(false); syncPause(); }
  ovl('ow-pause', p);
  if (!p) saveNow();
}
$('ps-x').addEventListener('click', () => setPaused(false));
$('ps-resume').addEventListener('click', () => setPaused(false));
$('ow-pause').addEventListener('click', (e) => { if (e.target.id === 'ow-pause') setPaused(false); });
document.querySelectorAll('.ow-tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.ow-tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-pane]').forEach((s) => { s.hidden = s.dataset.pane !== b.dataset.tab; });
}));
function syncPause() {
  swatches($('ps-colors'), () => D.auto.color, (id) => { D.auto.color = id; rebuildAuto(); saveNow(); cityNet.identity(D.name, id); });
  $('ps-board').value = D.auto.board || '';
  $('ps-quote').value = QUOTES.includes(D.auto.quote) ? '' : D.auto.quote;
  const qs = $('ps-quotes'); qs.textContent = '';
  for (const q of QUOTES) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = q;
    b.classList.toggle('on', D.auto.quote === q);
    b.addEventListener('click', () => { D.auto.quote = q; $('ps-quote').value = ''; rebuildAuto(); saveNow(); syncPause(); });
    qs.appendChild(b);
  }
  seg($('ps-lights'), LIGHTS, () => D.auto.lights, (id) => { D.auto.lights = id; rebuildAuto(); saveNow(); });
  seg($('ps-horns'), HORNS, () => D.auto.horn, (id) => { D.auto.horn = id; saveNow(); horn(true); setTimeout(() => horn(false), 300); });
  const days = Math.ceil(7 - (Date.now() - D.standSince) / 864e5);
  $('ps-stand').textContent = `${homeStand().name}${days > 0 ? ` · can change in ${days} day${days > 1 ? 's' : ''}` : ' · change from the welcome screen'}`;
  document.querySelectorAll('[data-ow]').forEach((s) => s.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === (s.dataset.ow === 'mute' ? (muted ? 'off' : 'on') : settings[s.dataset.ow]))));
  $('sv-where').textContent = save.ok ? 'Your progress is saved in this browser only. Clearing browser data deletes it, so keep a save code somewhere safe.' : 'This browser can’t save right now. Copy a save code before you close the tab.';
}
function seg(el, list, get, set) {
  el.textContent = '';
  for (const it of list) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = it.name.split(' (')[0];
    b.classList.toggle('on', get() === it.id);
    b.addEventListener('click', () => { set(it.id); el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
    el.appendChild(b);
  }
}
const textSetting = (id, key, max) => $(id).addEventListener('change', (e) => {
  const c = clean(e.target.value, max), err = $('ps-err');
  if (c.bad) { err.textContent = 'Please write something else. Other drivers will see it.'; err.hidden = false; e.target.value = ''; return; }
  err.hidden = true;
  if (key === 'quote' && !c.text) return;
  D.auto[key] = c.text; rebuildAuto(); saveNow();
});
textSetting('ps-board', 'board', 14);
textSetting('ps-quote', 'quote', 28);
document.querySelectorAll('[data-ow] button').forEach((b) => b.addEventListener('click', () => {
  const k = b.parentElement.dataset.ow;
  if (k === 'mute') { muted = b.dataset.v === 'off'; sound.setMuted(muted); }
  else settings[k] = b.dataset.v;
  if (k === 'quality') { city.low = settings.quality === 'low'; for (const [key, ch] of [...city.chunks]) city.dropChunk(key, ch); city.lastCx = null; traffic.count = settings.quality === 'low' ? 26 : settings.quality === 'medium' ? 40 : 54; }
  applySettings(); saveNow(); syncPause();
}));
function applySettings() {
  hudEl.dataset.lang = settings.lang;
  post.setQuality(settings.quality, sun);
  setHumanShadowDistance(settings.quality === 'low' ? 0 : settings.quality === 'medium' ? 14 : 25);
  vfx.motesOn = settings.quality !== 'low';
}
$('sv-copy').addEventListener('click', async (e) => {
  const code = save.code();
  try { await navigator.clipboard.writeText(code); e.target.textContent = 'Copied'; }
  catch { $('sv-code').value = code; $('sv-code').select(); e.target.textContent = 'Select and copy it below'; }
  D.seen.code = 1; saveNow();
  setTimeout(() => { e.target.textContent = 'Copy my save code'; }, 2000);
});
$('sv-load').addEventListener('click', () => {
  const r = save.restore($('sv-code').value);
  $('sv-msg').textContent = r.ok ? 'Restored. Reloading…' : r.why;
  if (r.ok) setTimeout(() => location.reload(), 800);
});
$('sv-wipe').addEventListener('click', (e) => {
  if (e.target.dataset.sure !== '1') { e.target.dataset.sure = '1'; e.target.textContent = 'Tap again to delete'; setTimeout(() => { e.target.dataset.sure = ''; e.target.textContent = 'Delete'; }, 3000); return; }
  save.wipe(); location.reload();
});

// ---------- saving: after rides and purchases (immediately), every 30 seconds, and on the way out ----------
let saveT = 30;
function saveNow() { save.write(); saveT = 30; }
window.addEventListener('pagehide', () => { saveNow(); if (running) stats.track('ow', { k: 'session-end', rides: D.stats.rides }); });
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

// ---------- the game loop ----------
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), tmpV = new THREE.Vector3();
let camHeading = player.heading, t = 0, shake = 0, gpsT = 0, soundT = 0;
const BLOCKING = new Set(['building']);
const events = [];

function step(dt) {
  t += dt;
  const towing = help.state === 'towing' || cityTow.towed;
  const raw = readInput();
  if (!towing) {
    player.grip = care.grip(raining);
    const bump = player.update(dt, care.input(raw, t), city, t);
    if (bump) { sound.crash(bump.impact); shake = Math.min(0.6, shake + bump.impact * 0.03); care.crash(bump.impact); rides.crash(bump.impact); if (bump.impact > 4.5) rules.fire('bump'); }
  } else syncModel(dt);
  care.update(dt, player, money);
  traffic.update(dt, player, events, t);
  traffic.collidePlayer(player, events);
  traffic.tick(dt);
  help.update(dt);
  cityTow.update(dt);
  towEvents();
  law.update(dt, t, player.pos);
  if (!towing) { rules.update(dt, player, t); police.update(dt, player); } else if (police.active) police.cancel();
  policeEvents();
  asker.update(dt);
  rides.update(dt, t, { night: gameHour >= 22 || gameHour < 5, blocked: help.active || care.stuck || !!shopAt });
  city.update(player.pos, TOUCH ? 4 : 6);
  vfxDamage(dt);

  for (const e of events.splice(0)) {
    if (e.type === 'crash') {
      // a car running into you while you're stopped is their fault: a fright, no damage, no stars lost
      const still = Math.abs(player.speed) < 1;
      sound.crash(e.impact); shake = Math.min(0.6, shake + e.impact * 0.04); if (!still) { care.crash(e.impact); rides.crash(e.impact); }
      if (e.car?.police) police.rammed(e.car, player);
      if (!towing && !still && e.impact >= 2.5) rules.fire('crash');   // only your fault counts
      if (!still && e.impact >= 2.5 && !towing && e.car && !e.car.police) driverAsk(e.car, t);
    }
    if (e.type === 'honk') { const s = sound.spatial(e.car.pos.x, e.car.pos.z, player); sound.honk(s.dist, s.pan, e.car.type === 'bus'); }
  }
  for (const e of care.events.splice(0)) {
    if (e.type === 'dim') { stats.track('ow', { k: 'dimmed' }); }
    if (e.type === 'energy-low') alert('Energy is low · have a chaya (green on the map)', 'warn');
    if (e.type === 'energy-empty') alert('Too tired: 20 km/h at most until you have a chaya', 'bad');
    if (e.type === 'petrol-low') alert(`Petrol at ${TUNE.petrolWarn}% · fill up at a pump (blue on the map)`, 'warn');
    if (e.type === 'petrol-empty') alert('Out of petrol · call for help to get towed to a pump', 'bad');
    if (e.type === 'damaged' && e.part !== 'body') alert(`${PARTS[e.part].name} damaged · ${PARTS[e.part].what.toLowerCase()} · fix it at a workshop`, 'warn');
    if (e.type === 'broken') {
      if (e.part === 'body') {
        alert('The auto has broken down · call a driver for help', 'bad');
        // the drivers near you in the shared city hear about it too
        cityNet.chat(`My auto broke down${city.roadName(player.pos.x, player.pos.z) ? ` on ${city.roadName(player.pos.x, player.pos.z)}` : ''}. Need help!`);
        stats.track('ow', { k: 'broke-down' });
      } else alert(`${PARTS[e.part].name} gone`, 'bad');
    }
    if (e.type === 'pothole') {
      sound.crash(1 + e.jolt * 1.5); shake = Math.max(shake, 0.1 + e.jolt * 0.25); rides.pothole(e.strength);
      // one tip, the first time a hole actually costs something
      if (e.wear && !holeTip) { holeTip = true; alert('Pothole! Under 25 km/h they’re only a bump', 'warn'); }
    }
    if (e.type === 'resting') alert('Resting in the seat · energy is coming back slowly', 'info');
    if (e.type === 'chaya-done') { alert('Fresh again. Back on the road', 'cash'); saveNow(); }
    if (e.type === 'fill-done') { alert(`Tank at ${Math.round(D.petrol)}%`, 'cash'); saveNow(); }
    if (e.type === 'fix-done') { alert(e.patch ? 'Patched up. It drives: get it fixed properly when you have the money' : e.rest.length ? `Fixed. Still to do: ${e.rest.map((k) => PARTS[k].name.toLowerCase()).join(', ')}` : 'All fixed. Runs like new', 'cash'); saveNow(); }
  }
  for (const e of rides.events.splice(0)) {
    if (e.type === 'offer') { sound.buzz?.(); }
    if (e.type === 'accepted') { stats.track('ow', { k: 'accepted' }); rides.reroute(); }
    if (e.type === 'board') { sound.ding(); stats.track('ow', { k: 'ride-start', stand: e.ride.stand ? 1 : 0 }); rides.reroute(); }
    if (e.type === 'say') say(e.line, `Passenger · ${e.who}`);
    if (e.type === 'pax-left') alert('The passenger found another auto', 'warn');
    if (e.type === 'paid') {
      D.money += e.fare + e.tip;
      D.stats.rides++; D.stats.earned += e.fare + e.tip;
      say(e.line, `Passenger · ${e.who}`);
      alert(`₹${e.fare}${e.tip ? ` + ₹${e.tip} tip` : ''} · ${'★'.repeat(Math.round(e.rating))}${'☆'.repeat(5 - Math.round(e.rating))} · ${e.dest}`, 'cash');
      setTimeout(() => sound.cash(), 500);
      stats.track('ow', { k: 'ride-done', fare: e.fare, tip: e.tip, r: e.rating, n: D.stats.rides });
      saveNow();
      if (D.stats.rides === 1 && !D.seen.code) setTimeout(() => alert('Your progress is saved in this browser · Settings → Save has a save code'), 6000);
    }
  }
  for (const e of help.events.splice(0)) {
    if (e.type === 'coming') alert(`${e.name} is on the way to tow you`);
    if (e.type === 'towing') { alert(`Rope tied · ${e.name} is towing you to ${e.place.name}`); rides.abandon({ night: false }); stats.track('ow', { k: 'tow-start' }); }
    if (e.type === 'arrived') { alert(`${e.name}: “Ellam sheriyaakum!” · the city paid him ₹${e.pay}, you pay nothing`, 'cash'); city.warm(player.pos, 200); saveNow(); }
  }
  // GPS: re-plan now and then (and the passenger card shows the distance along it)
  if (rides.ride && rides.state !== 'offer' && (gpsT -= dt) <= 0) { gpsT = 1.5; rides.reroute(); }
  if ((soundT -= dt) <= 0) { soundT = 5; city.refreshSounds(player.pos); }
  updateWaypoint(dt);
  updateRenewals(dt);
  if (unstickT && performance.now() - unstickT > 900) { unstickT = 0; if (Math.abs(player.speed) < 3) unstick(); else alert('Slow down first, then hold R', 'warn'); }
  sound.update(dt, player, city, raining, { wet: wetness, night: nightAmt });
  sound.radio?.updateMix(dt, camMode === 2, Math.abs(player.speed));
  if ((saveT -= dt) <= 0) saveNow();
  updateAlert(dt);
  drawHud(dt);
  drawLaw();
  drawPax();
  drawShop();
  drawHelp();
  drawTowOffer();
  drawDim();
  drawMap(dt);
  updateCamera(dt);
}
// what a police stop means for your money (the same as the town)
function policeEvents() {
  for (const e of police.events.splice(0)) {
    if (e.type === 'start') stats.track('police', { k: 'start', v: e.items[0]?.type, ow: 1 });
    if (e.type === 'evading') note('warn', 'You didn’t stop for the police', '₹300 more if they catch you');
    if (e.type === 'backup') note('warn', e.n > 1 ? 'Another patrol joins the chase' : 'Backup is coming', 'The police radioed your auto in');
    if (e.type === 'escaped') { note('warn', 'You lost the police', 'Patrols know your auto for the next 2 minutes'); stats.track('police', { k: 'escaped', ow: 1 }); }
    if (e.type === 'booked') {
      const what = e.items.map((i) => i.title).join(' · ');
      if (e.warning) note('police', 'Let off with a warning', what);
      else {
        const took = charge(e.total); D.stats.fines = (D.stats.fines ?? 0) + took;
        note('police', `Police challan · ₹${e.total}`, what, `₹${e.total}`);
        sound.camera();
        saveNow();
      }
      stats.track('police', { k: 'booked', amt: e.total, n: e.items.length, ow: 1 });
    }
  }
}
// the road you're on: limit sign, AI camera ahead, the next signal, and the wrong-way / keep-left warnings
function drawLaw() {
  const st = rules.status;
  const lim = $('ow-limit');
  if (lim.textContent !== String(st.limit ?? 50)) lim.textContent = st.limit ?? 50;
  lim.classList.toggle('over', !!st.over);
  $('ow-cam').hidden = !st.cam;
  const sg = $('ow-sig');
  sg.hidden = !st.signal;
  if (st.signal) { sg.dataset.s = st.signal.state; sg.querySelector('b').textContent = `${st.signal.left}s`; }
  if (st.wrongWay && !drawLaw.ww) alert('One-way: you’re going the wrong way · turn back', 'bad');
  if (st.wrongSide && !drawLaw.ws) alert('Keep left', 'warn');
  drawLaw.ww = st.wrongWay; drawLaw.ws = st.wrongSide;
}
// when the auto is towed, the model follows the position the tow gives it
function syncModel(dt) {
  const m = player.m;
  m.root.position.set(player.pos.x, 0, player.pos.z);
  m.root.rotation.y = player.heading;
  for (const w of m.wheels) w.rotation.x += (player.speed * dt) / 0.27;
}
// damage you can see: engine smoke, a soft tyre, rain on the glass with a broken wiper, squealing brakes
const _e = new THREE.Vector3(), _v = new THREE.Vector3();
function vfxDamage(dt) {
  const dmg = D.damage, m = player.m;
  player.skidFx(dt, vfx, wetness > 0.5);
  if (dmg.engine > 0.35) vfx.emit('engine', dmg.engine * 9, dt, () => {
    _e.set((Math.random() - 0.5) * 0.4, 0.7, -1.1); m.root.localToWorld(_e);
    vfx.puff(_e, _v.set((Math.random() - 0.5) * 0.4, 0.8, (Math.random() - 0.5) * 0.4), 1.6, [0.4, 0.2], [0.12, 0.12, 0.13, 0.25 + dmg.engine * 0.2]);
  });
  const soft = dmg.tyres > 0.45 ? 1 - (dmg.tyres - 0.45) * 0.4 : 1;
  m.wheels[1].scale.set(1, soft, 1);
  m.root.rotation.z = (1 - soft) * 0.3;
  $('ow-rainglass').style.opacity = raining && dmg.wiper > 0.5 ? String(camMode === 2 ? 0.9 : 0.45) : '0';
  if (dmg.brakes > 0.4 && (input.down || touch.down) && player.speed > 3 && (vfxDamage.sq = (vfxDamage.sq ?? 0) - dt) <= 0) { vfxDamage.sq = 0.5; sound.beep([2900, 3100], 0.35, 0.03 * dmg.brakes, 'sawtooth', 3500); }
}

let camRev = false, camLift = 0;
const CAB_EYE = [0, 1.66, 0.28, 1.45], CAB_EYE_TUK = [0, 1.35, 0.55, 1.2];
function updateCamera(dt) {
  const m = player.m;
  if (window.__camOverride) { const c = window.__camOverride; camera.position.set(...c.pos); camera.lookAt(...c.look); camera.fov = c.fov ?? 40; camera.updateProjectionMatrix(); return; }   // dev/screenshot hook
  m.driver.visible = camMode !== 2;
  if (camMode === 2) {
    m.body.updateMatrixWorld(true);
    // the driver's eyes, under the canopy (higher up, the dark canopy lining filled the top of the screen)
    const e = window.__cabEye ?? (m.tuk ? CAB_EYE_TUK : CAB_EYE);
    camera.position.copy(m.body.localToWorld(tmpV.set(e[0], e[1], e[2])));
    camera.lookAt(m.body.localToWorld(tmpV.set(0, e[3], 12)));
    camera.fov = 72;
  } else {
    camRev = player.speed < -2.2 ? true : player.speed > -0.4 ? false : camRev;   // hysteresis: no swinging back and forth at walking pace
    const target = player.heading + (camRev ? Math.PI : 0);
    let d = target - camHeading; d = Math.atan2(Math.sin(d), Math.cos(d));
    camHeading += d * Math.min(1, dt * 4.5);
    const far = camMode === 1;
    let dist = far ? 11 : 5.9, h = far ? 5.2 : 2.6;
    // every 20 cm: a compound wall or a shelter's back wall is only a hand's width thick
    for (let s = 1, n = Math.ceil(dist / 0.2); s <= n; s++) {
      const k = (dist * s) / n;
      if (city.colliders.inside(player.pos.x - Math.sin(camHeading) * k, player.pos.z - Math.cos(camHeading) * k, BLOCKING)) { dist = Math.max(2.2, k - 1.2); break; }
    }
    // pulled in close (a wall behind the camera, often when reversing): rise and look over the canopy, not
    // through the tinted windscreen, which would fill the screen blue-grey
    if (dist < 4.2) h += (4.2 - dist) * 0.9;
    // never sit in a low roof (bus shelter, chaya kada, stand shelter, pump canopy): come in closer to the
    // auto if that clears it, otherwise rise over it, smoothly
    {
      const sx = Math.sin(camHeading), sz = Math.cos(camHeading);
      const blocked = (dd, hh) => Math.max(roofs.clearY(player.pos.x - sx * dd, player.pos.z - sz * dd, player.y + hh), roofs.clearY(player.pos.x - sx * dd / 2, player.pos.z - sz * dd / 2, player.y + hh, 0.4));
      if (blocked(dist, h)) for (let dd = dist - 0.5; dd >= 2.6; dd -= 0.5) if (!blocked(dd, h + (4.2 - Math.min(4.2, dd)) * 0.9)) { h += (Math.min(4.2, dist) - Math.min(4.2, dd)) * 0.9; dist = dd; break; }
      const cx = player.pos.x - sx * dist, cz = player.pos.z - sz * dist, cy = player.y + h;
      const need = blocked(dist, h);
      const want = need ? need - cy : 0;
      camLift += (want - camLift) * Math.min(1, dt * (want > camLift ? 14 : 3));
      h += camLift;
    }
    if (m.glass) m.glass.visible = Math.hypot(camPos.x - player.pos.x, camPos.z - player.pos.z) > 3;
    camPos.lerp(tmpV.set(player.pos.x - Math.sin(camHeading) * dist, player.y + h, player.pos.z - Math.cos(camHeading) * dist), 1 - Math.exp(-dt * 10));
    camera.position.copy(camPos);
    camLook.set(player.pos.x + Math.sin(camHeading) * 3, player.y + 1.3, player.pos.z + Math.cos(camHeading) * 3);
    camera.lookAt(camLook);
    camera.fov = lerp(62, 70, clamp(Math.abs(player.speed) / 16, 0, 1));
  }
  if (shake > 0.001) { camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake; camera.position.z += (Math.random() - 0.5) * shake; shake *= Math.exp(-dt * 7); }
  camera.updateProjectionMatrix();
}

// ---------- sky, light and weather from the city clock ----------
const _grey = new THREE.Color();
function updateEnv(dt) {
  gameHour = cityHours() % 24;
  const w = cityWeather();
  if (w.rain !== raining) {
    raining = w.rain;
    sound.setRain?.(raining);
    if (running) alert(raining ? 'Rain over Kochi · brake early' : 'The rain has stopped', raining ? 'warn' : 'info');
  }
  cloud += (w.cloud - cloud) * Math.min(1, dt * 0.2);
  rainAmt = clamp(rainAmt + (raining ? dt : -dt) / 3, 0, 1);
  wetness = raining ? Math.min(1, wetness + dt / 4) : Math.max(0.14, wetness - dt / 70);
  const k = skyAt(gameHour);
  nightAmt = k.night;
  const overcast = clamp(Math.max(rainAmt, cloud * 0.55), 0, 1);
  const grey = (src, out, dark) => { const l = src.r * 0.3 + src.g * 0.59 + src.b * 0.11; _grey.setRGB(l * dark, l * dark * 1.03, l * dark * 1.05); out.copy(src).lerp(_grey, overcast); };
  grey(k.top, skyU.top.value, 0.75); grey(k.horizon, skyU.horizon.value, 0.85);
  scene.fog.color.copy(skyU.horizon.value);
  scene.fog.near = lerp(CLEAR.fogNear, RAIN.fogNear, rainAmt);
  scene.fog.far = lerp(Math.min(k.fogFar, CLEAR.fogFar), RAIN.fogFar, rainAmt);
  skyU.sunAmt.value = (1 - overcast) * (1 - nightAmt);
  skyU.uNight.value = nightAmt * (1 - overcast);
  skyU.sunDir.value.copy(sunDirAt(gameHour));
  skyU.sunCol.value.copy(k.sunCol);
  const elev = skyU.sunDir.value.y;
  skyU.sunLow.value = (1 - THREE.MathUtils.smoothstep(elev, 0.05, 0.3)) * THREE.MathUtils.smoothstep(elev, -0.22, -0.02) * (1 - overcast * 0.8);
  skyU.moonDir.value.copy(lightDirAt(gameHour + 12));
  sun.color.copy(k.sunCol); sun.intensity = k.sun * (1 - overcast * 0.8);
  hemi.color.copy(k.hemiSky); hemi.groundColor.copy(k.hemiGround); hemi.intensity = lerp(k.hemi, k.hemi * 1.1, overcast);
  post.exposure = k.exposure * lerp(1, 0.94, rainAmt);
  scene.environment = overcast > 0.5 ? skies.overcast ?? skies.clear : skies.clear;
  scene.environmentIntensity = lerp(k.env, k.env * 1.3, rainAmt);
  city.setWet(wetness); city.setNight(nightAmt);
  Traffic.prototype.setNight.call(null, nightAmt);
  for (const c of clouds.children) c.material.color.setScalar(lerp(1, 0.55, overcast) * lerp(1, 0.06, nightAmt));
  player.m.headlight.intensity = Math.max(rainAmt * 10, nightAmt * 22);
  if (player.m.led) player.m.led.emissiveIntensity = 0.6 + nightAmt * 2.4;
  vfx.update(dt, camera, rainAmt, 0.35 + rainAmt * 2.4);
  const p = running ? player.pos : camera.position, ld = lightDirAt(gameHour);
  sun.position.set(p.x + ld.x * 120, ld.y * 120, p.z + ld.z * 120);
  sun.target.position.set(p.x, 0, p.z);
  sky.position.copy(camera.position);
  clouds.position.set(camera.position.x, 0, camera.position.z);
}

let last = performance.now(), fitTick = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (running) {
    // the other players keep moving (and see you) even with the map open or the game paused
    const bump = cityNet.update(dt, player, camera, { riding: rides.riding, live: !paused && !mapOpen, tow: cityTow.state() });
    if (bump) { sound.crash(bump.impact); shake = Math.min(0.6, shake + bump.impact * 0.03); note('warn', `You bumped into ${bump.who.name}`, 'Another driver in the city'); }
    if (mapOpen && cityNet.online) fmap.dirty = true;
  }
  if (running && mapOpen) { if (fmap.dirty) fmap.draw(); requestAnimationFrame(frame); last = now; return; }
  if (running && !paused) step(dt);
  else if (running && paused) { city.update(player.pos, 2); }
  else if (orbitAt) {
    // menu: a slow drone shot round your stand
    orbit += dt * 0.06;
    camera.position.set(orbitAt.x + Math.cos(orbit) * 70, 38, orbitAt.z + Math.sin(orbit) * 70);
    camera.lookAt(orbitAt.x, 0, orbitAt.z);
    camera.fov = 55; camera.updateProjectionMatrix();
    city.update(camera.position, 3);
  }
  updateEnv(dt);
  if (!paused) updateHumans(dt, camera);
  if (++fitTick % 30 === 0) fitView();
  camera.updateMatrixWorld();
  city.cull(camera, scene.fog.far);
  post.render(dt);
  blankCheck(); clearCheck();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

let sizeW = 0, sizeH = 0;
function fitView() {
  const [w, h] = viewSize();
  if (w === sizeW && h === sizeH) return;
  sizeW = w; sizeH = h;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h, false); post.setSize(w, h);
}
window.addEventListener('resize', () => { fitView(); if (mapOpen) fmap.fit(); });
fitView();

function makeClouds() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  for (let k = 0; k < 22; k++) {
    const cx = 40 + Math.random() * 176, cy = 52 + Math.random() * 34 - Math.max(0, 40 - Math.abs(cx - 128)) * 0.5, r = 18 + Math.random() * 26;
    const g = x.createRadialGradient(cx, cy - r * 0.3, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.6, 'rgba(236,240,242,.55)'); g.addColorStop(1, 'rgba(225,230,233,0)');
    x.fillStyle = g; x.fillRect(0, 0, 256, 128);
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  // one mesh for the whole sky: 40 cards, each turned to face the middle (the group follows the camera),
  // so the clouds cost one draw call instead of forty sprites
  const mat = new THREE.MeshBasicMaterial({ map: tex, fog: false, transparent: true, depthWrite: false, opacity: 0.9 });
  const parts = [], o = new THREE.Object3D();
  for (let k = 0; k < 40; k++) {
    const a = Math.random() * Math.PI * 2, r = 350 + Math.random() * 1100, w = 280 + Math.random() * 320;
    o.position.set(Math.cos(a) * r, 120 + Math.random() * 150, Math.sin(a) * r);
    o.lookAt(0, o.position.y * 0.6, 0); o.updateMatrix();
    parts.push(new THREE.PlaneGeometry(w, w * 0.45).applyMatrix4(o.matrix));
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
  mesh.frustumCulled = false;
  const g = new THREE.Group(); g.add(mesh);
  return g;
}

if (resumeAt && !save.fresh) enter(resumeAt); else if (save.fresh) setupScreen(); else welcomeScreen();

// handy for testing from the console
window.__ow = { cityTow, cityNet, law, rules, police, fmap, toggleMap, setWaypoint, unstick, get waypoint() { return waypoint; }, city, graph, player, traffic, rides, care, help, save, sound, camera, scene, post, setPaused, enter, get hour() { return gameHour; } };
