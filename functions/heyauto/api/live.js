// Cloudflare Pages Function: /heyauto/api/live → the same handler as on Vercel (api/live.js).
// Every player asks every 30 s, so the answer is kept in the edge cache for 15 s (60 s when the store is
// down): one Redis read serves everyone instead of one per player.
import { GET, OPTIONS } from '../../../api/live.js';
import { setEnv } from '../../../api/_store.js';

export const onRequestGet = async ({ request, env, waitUntil }) => {
  const cache = caches.default, key = new Request(`${new URL(request.url).origin}/heyauto/api/live`);
  const hit = await cache.match(key);
  if (hit) return hit;
  setEnv(env);
  const r = await GET();
  waitUntil(cache.put(key, r.clone()));
  return r;
};
export const onRequestOptions = () => OPTIONS();
