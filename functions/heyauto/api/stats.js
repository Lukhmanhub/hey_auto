// Cloudflare Pages Function: /heyauto/api/stats → the same handler as on Vercel (api/stats.js).
// The dashboard's numbers are kept in the edge cache for a minute (five for "all time"), so reopening or
// refreshing the dashboard doesn't re-read Redis: one full read is ~130 commands.
import { GET, OPTIONS } from '../../../api/stats.js';
import { setEnv } from '../../../api/_store.js';

const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');

export const onRequestGet = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url), range = url.searchParams.get('range') || '7';
  const key = request.headers.get('x-key') || url.searchParams.get('key') || '';
  // the cache entry is per range and per key (hashed), so a wrong key never sees a cached answer
  const ck = new Request(`${url.origin}/heyauto/api/stats-cache/${encodeURIComponent(range)}/${await hash(key)}`);
  const cache = caches.default;
  const hit = await cache.match(ck);
  if (hit) return hit;
  setEnv(env);
  const r = await GET(request);
  if (r.status === 200) {
    const stored = new Response(r.clone().body, r);
    stored.headers.set('Cache-Control', `public, max-age=${range === 'all' ? 300 : 60}`);
    waitUntil(cache.put(ck, stored));
  }
  return r;
};
export const onRequestOptions = () => OPTIONS();
