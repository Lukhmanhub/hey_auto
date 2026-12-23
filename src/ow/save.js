// Open World progress lives in this browser's local storage, under its own key, so it can never touch
// Normal or Multiplayer (T1). It's written after every ride and purchase and every 30 seconds (T2), can be
// carried to another device with a save code (T3), and the game keeps going when storage is blocked (T4).
// Saved data can be edited by the player, so nothing shared with other players may ever depend on it.

const KEY = 'heyauto-ow-v1';
export const COLORS = [
  { id: 'yellow', body: '#f4c20d', trim: '#151515', name: 'Classic yellow' },
  { id: 'green', body: '#2e7d32', trim: '#f4c20d', name: 'CNG green' },
  { id: 'black', body: '#1c1c1c', trim: '#f4c20d', name: 'Kochi black' },
  { id: 'sky', body: '#4fa3d9', trim: '#f4f4f0', name: 'Sky blue' },
  { id: 'red', body: '#c62828', trim: '#f4f4f0', name: 'Chenda red' },
  { id: 'white', body: '#efeee8', trim: '#1f4fa0', name: 'Temple white' },
];
export const LIGHTS = [
  { id: 'none', color: null, name: 'None' },
  { id: 'blue', color: '#3aa0ff', name: 'Blue' },
  { id: 'pink', color: '#ff3fa4', name: 'Pink' },
  { id: 'green', color: '#3dff8a', name: 'Green' },
  { id: 'gold', color: '#ffc23a', name: 'Gold' },
];
export const HORNS = [
  { id: 'classic', name: 'Classic peep', freqs: [455, 572] },
  { id: 'musical', name: 'Musical (pa-pa-paa)', freqs: [523, 659, 784], tune: true },
  { id: 'bulb', name: 'Rubber bulb', freqs: [330], bulb: true },
  { id: 'air', name: 'Bus air horn', freqs: [220, 277] },
];
export const QUOTES = [
  'അമ്മയുടെ അനുഗ്രഹം',
  'ചുംബിക്കല്ലേ മുത്തേ, വാടകക്ക് ആണ്',
  'ദൈവം വലിയവൻ',
  'പോടാ പുല്ലേ',
  'ഓടിച്ചു നോക്ക്, പിടിക്കാം',
  'അപ്പന്റെ മോൻ',
];

export function defaults() {
  return {
    v: 1,
    name: '', stand: null, standSince: 0,
    money: 200, energy: 100, petrol: 100,
    damage: { brakes: 0, engine: 0, wiper: 0, tyres: 0 },
    auto: { color: 'yellow', quote: QUOTES[0], board: '', lights: 'none', horn: 'classic', plate: plate() },
    settings: { lang: 'all', dim: 'dim', quality: null, voice: false },
    stats: { rides: 0, earned: 0, chaya: 0, since: Date.now() },
    seen: {},
  };
}
function plate() {
  const L = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  return `KL 07 ${L()}${L()} ${1000 + Math.floor(Math.random() * 9000)}`;
}

export class Save {
  constructor() {
    this.ok = true; this.reason = '';
    this.data = defaults();
    this.fresh = true;
    try {
      const raw = localStorage.getItem(KEY);
      localStorage.setItem(`${KEY}-probe`, '1'); localStorage.removeItem(`${KEY}-probe`);
      if (raw) { this.data = merge(defaults(), JSON.parse(raw)); this.fresh = !this.data.name || !this.data.stand; }
    } catch (e) {
      this.ok = false;
      this.reason = e?.name === 'QuotaExceededError' ? 'full' : 'blocked';
    }
  }
  write() {
    if (!this.ok) return false;
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); return true; }
    catch (e) { this.ok = false; this.reason = e?.name === 'QuotaExceededError' ? 'full' : 'blocked'; return false; }
  }
  // a code that carries this save to another device
  code() {
    const json = JSON.stringify(this.data);
    const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `HA1.${b64}.${hash(json).toString(36)}`;
  }
  restore(code) {
    const m = /^HA1\.([A-Za-z0-9_-]+)\.([a-z0-9]+)$/.exec(String(code).trim());
    if (!m) return { ok: false, why: 'That doesn’t look like a Hey Auto save code.' };
    let json;
    try { json = decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))); } catch { return { ok: false, why: 'The code is cut short. Copy all of it and try again.' }; }
    if (hash(json).toString(36) !== m[2]) return { ok: false, why: 'The code is cut short or changed. Copy all of it and try again.' };
    try { this.data = merge(defaults(), JSON.parse(json)); } catch { return { ok: false, why: 'The code is damaged.' }; }
    this.fresh = !this.data.name || !this.data.stand;
    this.write();
    return { ok: true };
  }
  wipe() {
    try { localStorage.removeItem(KEY); } catch { /* blocked */ }
    this.data = defaults(); this.fresh = true;
  }
}
function merge(base, saved) {
  for (const k in saved) {
    if (saved[k] && typeof saved[k] === 'object' && !Array.isArray(saved[k]) && base[k] && typeof base[k] === 'object') base[k] = merge(base[k], saved[k]);
    else if (k in base || k === 'seen') base[k] = saved[k];
  }
  return base;
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// ---------- Names and quotes others will see pass a bad-word filter first ----------
// English, Manglish and Malayalam; letters swapped for look-alike digits are caught too.
const BAD = [
  'fuck', 'shit', 'bitch', 'bastard', 'cunt', 'dick', 'pussy', 'slut', 'whore', 'nigg', 'fag', 'rape', 'porn', 'sex',
  'myre', 'myr', 'maire', 'mairu', 'mayir', 'pooru', 'thayoli', 'thayol', 'kunna', 'kunne', 'punda', 'pundachi', 'oomb', 'umb',
  'koothi', 'kooth', 'thevidi', 'thevdi', 'vedi', 'veshya', 'kazhuveri', 'patti mon', 'pattimon', 'naayinte mon', 'nayinte mon', 'kundi',
  'മൈര', 'മയിര', 'പൂറ', 'തായോളി', 'കുണ്ണ', 'പുണ്ട', 'ഊമ്പ', 'കൂതി', 'തേവിടി', 'വേശ്യ', 'കഴുവേറി', 'പട്ടിമോൻ', 'പട്ടി മോൻ',
];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
export function clean(text, max = 24) {
  let t = String(text ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  const flat = t.toLowerCase().replace(/[0-9@$!]/g, (c) => LEET[c] ?? c).replace(/[^a-z\u0d00-\u0d7f ]/g, '');
  const squash = flat.replace(/\s/g, '').replace(/(.)\1+/g, '$1');
  // short words only match as whole words (so "Umbrella" and "Poornima" stay fine)
  const joined = flat.replace(/\b([a-z]) (?=[a-z]\b)/g, '$1');   // "f u c k" reads as one word
  for (const w of BAD) {
    const ml = /[\u0d00-\u0d7f]/.test(w);
    const hit = ml ? flat.includes(w) : w.length <= 4 ? new RegExp(`(^|\\s)${w}(\\s|$)`).test(joined) : squash.includes(w.replace(/\s/g, '').replace(/(.)\1+/g, '$1'));
    if (hit) return { text: '', bad: true };
  }
  return { text: t, bad: false };
}
