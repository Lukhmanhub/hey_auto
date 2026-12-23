// How many people are driving right now: sessions that sent a play heartbeat (every 60 s) in the last
// 2.5 minutes, the same rule as the dashboard's "live". Public and anonymous: it returns one number, nothing else.
import { pipeline, json } from './_store.js';
import { LIVE_MS } from './stats.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
export function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

export async function GET() {
  try {
    const [n] = await pipeline([['ZCOUNT', 'live', Date.now() - LIVE_MS, '+inf']]);
    return json({ live: +n || 0 }, 200, { ...CORS, 'Cache-Control': 'public, max-age=60' });
  } catch {
    return json({ live: null }, 200, { ...CORS, 'Cache-Control': 'public, max-age=60' });   // store down: don't hammer it
  }
}
