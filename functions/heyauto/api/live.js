// Cloudflare Pages Function: /heyauto/api/live → the same handler as on Vercel (api/live.js).
import { GET, OPTIONS } from '../../../api/live.js';
import { setEnv } from '../../../api/_store.js';

export const onRequestGet = ({ env }) => { setEnv(env); return GET(); };
export const onRequestOptions = () => OPTIONS();
