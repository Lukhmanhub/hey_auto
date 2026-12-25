// Hey Auto multiplayer: one Durable Object per auto stand (room). Every driver keeps a WebSocket to it,
// so it works on any network (no peer-to-peer), and the stand stays open while the host switches apps
// to share the link. The room relays what drivers send, owns who's in it and who hosts, and remembers
// the shared day so late joiners drive the same one.
//
//   GET /stand/<CODE>?id=<driver id>&name=<name>&create=1   → WebSocket
//   GET /stand/<CODE>/peek                                  → { open, drivers, started, host }

const MAX = 5;
const COLORS = ['#f7c600', '#4fc3f7', '#ff7a59', '#8bdc65', '#d39cff'];
const AWAY_MS = 45000;          // a driver who lost signal keeps their spot this long
const CORS = { 'Access-Control-Allow-Origin': '*' };
const clean = (s, n) => String(s ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);

// A city room that always has someone in it never restarts, so it would keep running the code it started
// with. Bump this when the City class changes: new connections then go to fresh rooms on the new code
// (drivers already in an old room move over the next time they connect).
const CITY_GEN = 4;

export { Analytics } from './analytics.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Open World: one shared Kochi for everyone (room 1; 2, 3… only if one fills up)
    const c = /^\/city\/([1-9])(\/peek)?$/.exec(url.pathname);
    if (c) return env.CITY.get(env.CITY.idFromName(`kochi-${CITY_GEN}-${c[1]}`)).fetch(request);
    // analytics store (the game's /api functions call this with a secret token)
    if (url.pathname === '/analytics') {
      const t = request.headers.get('authorization') || '';
      if (request.method !== 'POST' || !env.ANALYTICS_TOKEN || t !== `Bearer ${env.ANALYTICS_TOKEN}`) return new Response('no', { status: 401 });
      return env.ANALYTICS.get(env.ANALYTICS.idFromName('heyauto')).fetch(request);
    }
    const m = /^\/stand\/([A-Z0-9]{5})(\/peek)?$/.exec(url.pathname);
    if (!m) return new Response('Hey Auto stand server', { headers: CORS });
    const stub = env.STAND.get(env.STAND.idFromName(m[1]));
    return stub.fetch(request);
  },
};

export class Stand {
  constructor(state) {
    this.state = state;
    this.reset();
  }

  reset() {
    this.open = false;
    this.members = [];          // { id, name, color, ws, away, awayTimer, joined }
    this.hostId = null;
    this.started = false;
    this.env = null;
  }

  roster() {
    return this.members.map((m) => ({ id: m.id, name: m.name, color: m.color, host: m.id === this.hostId, away: !!m.away }));
  }
  send(m, msg) { if (m.ws && !m.away) try { m.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch { /* closing */ } }
  broadcast(msg, exceptId) { const s = JSON.stringify(msg); for (const m of this.members) if (m.id !== exceptId) this.send(m, s); }
  pushRoster() { this.broadcast({ t: 'roster', roster: this.roster(), started: this.started }); }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/peek')) {
      const host = this.members.find((m) => m.id === this.hostId);
      return Response.json({ open: this.open, drivers: this.members.length, started: this.started, host: host?.name ?? null }, { headers: CORS });
    }
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426, headers: CORS });

    const id = clean(url.searchParams.get('id'), 24);
    const name = clean(url.searchParams.get('name'), 14) || 'Driver';
    const create = url.searchParams.get('create') === '1';
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const refuse = (code) => { server.send(JSON.stringify({ t: 'err', code })); server.close(4000, code); return new Response(null, { status: 101, webSocket: client }); };

    if (!id) return refuse('bad');
    let me = this.members.find((m) => m.id === id);
    if (me) {
      // the same driver coming back (lost signal, app switched): take over their spot
      clearTimeout(me.awayTimer);
      try { me.ws?.close(4001, 'replaced'); } catch { /* gone */ }
      me.ws = server; me.away = false; me.name = name || me.name;
    } else {
      if (create && this.open && this.members.length) return refuse('taken');
      if (!create && !this.open) return refuse('nostand');
      if (this.members.length >= MAX) return refuse('full');
      if (!this.open) { this.reset(); this.open = true; }
      const used = new Set(this.members.map((m) => m.color));
      me = { id, name, color: COLORS.find((c) => !used.has(c)) ?? COLORS[0], ws: server, away: false, joined: Date.now() };
      this.members.push(me);
      if (!this.hostId) this.hostId = id;
    }

    this.send(me, { t: 'welcome', you: { id: me.id, color: me.color }, roster: this.roster(), started: this.started, env: this.env });
    this.broadcast({ t: 'joined', id: me.id }, me.id);
    this.pushRoster();

    server.addEventListener('message', (e) => this.onMessage(me, server, e.data));
    const gone = () => this.onClose(me, server);
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    return new Response(null, { status: 101, webSocket: client });
  }

  onMessage(me, ws, raw) {
    if (me.ws !== ws || typeof raw !== 'string' || raw.length > 12000) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const host = me.id === this.hostId;
    switch (m.t) {
      case 's': this.broadcast({ ...m, from: me.id }, me.id); break;
      case 'chat': this.broadcast({ t: 'chat', from: me.id, text: clean(m.text, 80) }, me.id); break;
      case 'v': {   // voice: only to the drivers the speaker says are close enough to hear
        const to = new Set(Array.isArray(m.to) ? m.to : []);
        const s = JSON.stringify({ t: 'v', from: me.id, d: String(m.d ?? ''), n: m.n | 0, e: m.e ? 1 : 0 });
        for (const o of this.members) if (to.has(o.id)) this.send(o, s);
        break;
      }
      case 'start': if (host) { this.started = true; this.env = m.env ?? null; this.broadcast({ t: 'start', env: this.env }, me.id); this.pushRoster(); } break;
      case 'env': if (host) { this.env = m.env ?? null; this.broadcast({ t: 'env', env: this.env }, me.id); } break;
      case 'req': { const h = this.members.find((o) => o.id === this.hostId); if (h && !host) this.send(h, { t: 'req', k: clean(m.k, 8), from: me.id }); break; }
      case 'bye': this.remove(me); try { ws.close(1000, 'bye'); } catch { /* gone */ } break;
      case 'ping': this.send(me, { t: 'pong' }); break;
    }
  }

  onClose(me, ws) {
    if (me.ws !== ws || !this.members.includes(me)) return;
    me.away = true; me.ws = null;
    this.pushRoster();
    me.awayTimer = setTimeout(() => this.remove(me), AWAY_MS);
  }

  remove(me) {
    clearTimeout(me.awayTimer);
    const i = this.members.indexOf(me);
    if (i < 0) return;
    this.members.splice(i, 1);
    if (!this.members.length) { this.reset(); return; }
    if (this.hostId === me.id) this.hostId = (this.members.find((m) => !m.away) ?? this.members[0]).id;   // the stand carries on
    this.broadcast({ t: 'left', id: me.id, name: me.name });
    this.pushRoster();
  }
}

// ---------- Open World: the shared city ----------
// Everyone who opens Open World drives in the same Kochi. The room only relays where each auto is: every
// update to the drivers within NEAR metres, and one in FAR_EVERY to the rest (enough for the map). Each
// driver's own game keeps its money, rides and save; nothing here is trusted beyond a name and a colour.
const CITY_MAX = 60;
const NEAR = 600, FAR_EVERY = 5;
const VOICE_R = 150;            // metres: voice is never relayed further than this
const CITY_AWAY_MS = 15000;
const PAINTS = new Set(['yellow', 'green', 'black', 'sky', 'red', 'white']);   // src/ow/save.js COLORS
const TAGS = ['#f7c600', '#4fc3f7', '#ff7a59', '#8bdc65', '#d39cff', '#ff6fae', '#5ee0c8', '#ffb74d'];
const num = (v, lim) => { const n = Number(v); return Number.isFinite(n) ? Math.max(-lim, Math.min(lim, Math.round(n * 100) / 100)) : 0; };

export class City {
  constructor(state) { this.state = state; this.members = new Map(); this.n = 0; }
  roster() { return [...this.members.values()].map((m) => ({ id: m.id, name: m.name, color: m.color, paint: m.paint, away: !!m.away })); }
  send(m, s) { if (m.ws && !m.away) try { m.ws.send(s); } catch { /* closing */ } }
  broadcast(msg, exceptId) { const s = JSON.stringify(msg); for (const m of this.members.values()) if (m.id !== exceptId) this.send(m, s); }

  async fetch(request) {
    const url = new URL(request.url);
    const live = [...this.members.values()].filter((m) => !m.away).length;
    if (url.pathname.endsWith('/peek')) return Response.json({ drivers: live, max: CITY_MAX }, { headers: CORS });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426, headers: CORS });
    const id = clean(url.searchParams.get('id'), 24);
    const name = clean(url.searchParams.get('name'), 14) || 'Driver';
    const paint = PAINTS.has(url.searchParams.get('paint')) ? url.searchParams.get('paint') : 'yellow';
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const refuse = (code) => { server.send(JSON.stringify({ t: 'err', code })); server.close(4000, code); return new Response(null, { status: 101, webSocket: client }); };
    if (!id) return refuse('bad');
    let me = this.members.get(id);
    if (me) { clearTimeout(me.awayTimer); try { me.ws?.close(4001, 'replaced'); } catch { /* gone */ } me.ws = server; me.away = false; me.name = name; me.paint = paint; }
    else {
      if (this.members.size >= CITY_MAX) return refuse('full');
      me = { id, name, paint, color: TAGS[this.n++ % TAGS.length], ws: server, away: false, x: 0, z: 0, k: 0, s: null };
      this.members.set(id, me);
    }
    // where everyone is right now, so a newcomer sees them at once
    server.send(JSON.stringify({ t: 'welcome', you: { id, color: me.color }, roster: this.roster(), states: [...this.members.values()].filter((m) => m.s && m.id !== id).map((m) => ({ ...m.s, from: m.id })) }));
    this.broadcast({ t: 'joined', who: { id, name: me.name, color: me.color, paint: me.paint } }, id);
    server.addEventListener('message', (e) => this.onMessage(me, server, e.data));
    const gone = () => this.onClose(me, server);
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    return new Response(null, { status: 101, webSocket: client });
  }

  onMessage(me, ws, raw) {
    if (me.ws !== ws || typeof raw !== 'string' || raw.length > 4000) return;   // a voice chunk is ~1.6 kB
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'v') {
      // push to talk: only to the drivers the speaker names, and only those really near them
      const to = Array.isArray(m.to) ? m.to.slice(0, 30) : [];
      const str = JSON.stringify({ t: 'v', from: me.id, d: String(m.d ?? '').slice(0, 3000), n: m.n | 0, e: m.e ? 1 : 0 });
      for (const id of to) { const o = this.members.get(id); if (o && o !== me && Math.hypot(o.x - me.x, o.z - me.z) < VOICE_R) this.send(o, str); }
      return;
    }
    if (raw.length > 600) return;
    if (m.t === 's') {
      // only numbers we understand go on; positions are clamped to the map's size
      const s = { t: 's', x: num(m.x, 20000), z: num(m.z, 20000), h: num(m.h, 100), v: num(m.v, 60), p: m.p ? 1 : 0, k: m.k ? 1 : 0, from: me.id };
      // towing between drivers (src/tow.js): a stopped auto says where it needs to go, a helper says whom they tow
      if (m.hq === 'pump' || m.hq === 'workshop') { s.hq = m.hq; s.hx = num(m.hx, 20000); s.hz = num(m.hz, 20000); s.hn = clean(m.hn, 40); }
      if (typeof m.tw === 'string' && m.tw) s.tw = m.tw.replace(/[^a-z0-9]/gi, '').slice(0, 16);
      me.x = s.x; me.z = s.z; me.s = s; me.k++;
      const str = JSON.stringify(s), far = me.k % FAR_EVERY === 0;
      for (const o of this.members.values()) if (o !== me && (far || Math.hypot(o.x - me.x, o.z - me.z) < NEAR)) this.send(o, str);
    } else if (m.t === 'chat') {
      // a line of text, to the drivers around the speaker only; one line a second at most
      const now = Date.now(), text = clean(m.text, 80);
      if (!text || now - (me.chatT ?? 0) < 1000) return;
      me.chatT = now;
      const str = JSON.stringify({ t: 'chat', from: me.id, text });
      for (const o of this.members.values()) if (o !== me && Math.hypot(o.x - me.x, o.z - me.z) < VOICE_R) this.send(o, str);
    } else if (m.t === 'ping') this.send(me, '{"t":"pong"}');
    else if (m.t === 'bye') { this.remove(me); try { ws.close(1000, 'bye'); } catch { /* gone */ } }
  }
  onClose(me, ws) {
    if (me.ws !== ws || !this.members.has(me.id)) return;
    me.away = true; me.ws = null;
    me.awayTimer = setTimeout(() => this.remove(me), CITY_AWAY_MS);
  }
  remove(me) {
    clearTimeout(me.awayTimer);
    if (!this.members.delete(me.id)) return;
    this.broadcast({ t: 'left', id: me.id, name: me.name });
  }
}
