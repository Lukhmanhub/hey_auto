// Hey Auto analytics store: one Durable Object with its own SQLite database, in place of Upstash Redis
// (whose free plan ran out of requests). It answers the same small set of Redis commands the game's
// analytics functions send (api/_store.js → pipeline), so their logic didn't change:
//   HINCRBY HSET HGETALL · PFADD PFCOUNT (kept as exact sets) · ZADD ZREM ZCOUNT ZREMRANGEBYSCORE
//   ZREMRANGEBYRANK ZREVRANGE · EXPIRE
// POST /analytics with `Authorization: Bearer <ANALYTICS_TOKEN>` and a JSON array of commands; the answer is
// [{ result }…] like Upstash's pipeline. The token is a Worker secret (wrangler secret put ANALYTICS_TOKEN).
const SWEEP_MS = 6 * 3600e3;   // expired keys are cleared at most every 6 hours

export class Analytics {
  constructor(state) {
    this.sql = state.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS h (k TEXT NOT NULL, f TEXT NOT NULL, v, PRIMARY KEY (k, f));   -- v untyped: counters stay numbers, fields stay text
      CREATE TABLE IF NOT EXISTS s (k TEXT NOT NULL, m TEXT NOT NULL, PRIMARY KEY (k, m));
      CREATE TABLE IF NOT EXISTS z (k TEXT NOT NULL, m TEXT NOT NULL, sc REAL NOT NULL, PRIMARY KEY (k, m));
      CREATE INDEX IF NOT EXISTS z_sc ON z (k, sc);
      CREATE TABLE IF NOT EXISTS x (k TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS x_at ON x (at);
    `);
    this.swept = 0;
  }

  async fetch(request) {
    let cmds;
    try { cmds = await request.json(); } catch { return Response.json({ error: 'bad json' }, { status: 400 }); }
    if (!Array.isArray(cmds) || cmds.length > 400) return Response.json({ error: 'bad pipeline' }, { status: 400 });
    const now = Date.now();
    if (now - this.swept > SWEEP_MS) { this.swept = now; this.sweep(now); }
    const out = cmds.map((c) => {
      try { return { result: this.run(c, now) }; } catch (e) { return { error: String(e.message).slice(0, 120) }; }
    });
    return Response.json(out);
  }

  sweep(now) {
    const keys = this.sql.exec('SELECT k FROM x WHERE at < ?', now).toArray().map((r) => r.k);
    for (const k of keys) this.del(k);
  }
  del(k) { for (const t of ['h', 's', 'z', 'x']) this.sql.exec(`DELETE FROM ${t} WHERE k = ?`, k); }

  run(cmd, now) {
    if (!Array.isArray(cmd) || typeof cmd[0] !== 'string') throw new Error('bad command');
    const [name, key, ...a] = cmd;
    const k = String(key), sql = this.sql;
    switch (name.toUpperCase()) {
      case 'HINCRBY': case 'HINCRBYFLOAT': {
        const by = +a[1] || 0;
        sql.exec(`INSERT INTO h (k, f, v) VALUES (?, ?, ?) ON CONFLICT (k, f) DO UPDATE SET v = CAST(v AS REAL) + excluded.v`, k, String(a[0]), by);
        return +sql.exec('SELECT v FROM h WHERE k = ? AND f = ?', k, String(a[0])).one().v;
      }
      case 'HSET': {
        for (let i = 0; i + 1 < a.length; i += 2) sql.exec('INSERT INTO h (k, f, v) VALUES (?, ?, ?) ON CONFLICT (k, f) DO UPDATE SET v = excluded.v', k, String(a[i]), String(a[i + 1]));
        return a.length >> 1;
      }
      case 'HGETALL': {
        const out = [];
        for (const r of sql.exec('SELECT f, v FROM h WHERE k = ?', k)) out.push(r.f, String(r.v));
        return out;
      }
      case 'PFADD': {
        let added = 0;
        for (const m of a) added += sql.exec('INSERT OR IGNORE INTO s (k, m) VALUES (?, ?)', k, String(m)).rowsWritten > 0 ? 1 : 0;
        return added ? 1 : 0;
      }
      case 'PFCOUNT': {
        const keys = JSON.stringify([k, ...a.map(String)]);
        return sql.exec('SELECT COUNT(DISTINCT m) AS n FROM s WHERE k IN (SELECT value FROM json_each(?))', keys).one().n;
      }
      case 'ZADD': {
        let n = 0;
        for (let i = 0; i + 1 < a.length; i += 2) { sql.exec('INSERT INTO z (k, m, sc) VALUES (?, ?, ?) ON CONFLICT (k, m) DO UPDATE SET sc = excluded.sc', k, String(a[i + 1]), +a[i]); n++; }
        return n;
      }
      case 'ZREM': {
        let n = 0;
        for (const m of a) n += sql.exec('DELETE FROM z WHERE k = ? AND m = ?', k, String(m)).rowsWritten;
        return n;
      }
      case 'ZCOUNT': return sql.exec('SELECT COUNT(*) AS n FROM z WHERE k = ? AND sc >= ? AND sc <= ?', k, bound(a[0]), bound(a[1])).one().n;
      case 'ZREMRANGEBYSCORE': return sql.exec('DELETE FROM z WHERE k = ? AND sc >= ? AND sc <= ?', k, bound(a[0]), bound(a[1])).rowsWritten;
      case 'ZREMRANGEBYRANK': {
        const n = sql.exec('SELECT COUNT(*) AS n FROM z WHERE k = ?', k).one().n;
        let s = +a[0], e = +a[1];
        if (s < 0) s += n; if (e < 0) e += n;
        s = Math.max(0, s); e = Math.min(n - 1, e);
        if (e < s) return 0;
        return sql.exec('DELETE FROM z WHERE k = ? AND m IN (SELECT m FROM z WHERE k = ? ORDER BY sc ASC LIMIT ? OFFSET ?)', k, k, e - s + 1, s).rowsWritten;
      }
      case 'ZREVRANGE': {
        const n = sql.exec('SELECT COUNT(*) AS n FROM z WHERE k = ?', k).one().n;
        let s = +a[0], e = +a[1];
        if (s < 0) s += n; if (e < 0) e += n;
        s = Math.max(0, s); e = Math.min(n - 1, e);
        if (e < s) return [];
        return sql.exec('SELECT m FROM z WHERE k = ? ORDER BY sc DESC LIMIT ? OFFSET ?', k, e - s + 1, s).toArray().map((r) => r.m);
      }
      case 'EXPIRE': {
        sql.exec('INSERT INTO x (k, at) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET at = excluded.at', k, now + (+a[0] || 0) * 1000);
        return 1;
      }
      default: throw new Error(`${name} not supported`);
    }
  }
}

const bound = (v) => (v === '-inf' ? -1e300 : v === '+inf' ? 1e300 : +v);
