/** Answers each request, and passes a good report on to Axiom. */
import { FORMATS, readRow } from './formats.js';

const MAX_BYTES = 128 * 1024;

/** The mod stops waiting after 5 seconds, so it still gets an answer when Axiom is silent. */
const AXIOM_TIMEOUT_MS = 4000;

export default {
  /**
   * Checks the cheapest things first, and counts a body towards the shared limit only once it is known to be good.
   *
   * The check of the content type keeps web pages out. Before a page can send JSON to another site, the browser asks
   * that site with an `OPTIONS` request, and this service answers each of those with 404.
   */
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const format = FORMATS[pathname];
    if (request.method !== 'POST' || !format) return answer(404);
    if (!isJson(request)) return answer(415);

    const bytes = statedBytes(request);
    if (!isAllowedSize(bytes)) return answer(413);

    const kilobytes = Math.max(1, Math.ceil(bytes / 1024));
    if (!(await trySpend(env.SENDER_LIMIT, senderOf(request), kilobytes))) return answer(429);

    const row = readRow(await request.text(), format, env);
    if (!row) return answer(400);
    if (!(await trySpend(env.SHARED_LIMIT, 'everyone', kilobytes))) return answer(429);

    const isStored = await sendToAxiom(row, format.dataset, env);
    return answer(isStored ? 204 : 502);
  },
};

function answer(status) {
  return new Response(null, { status });
}

function isJson(request) {
  const type = request.headers.get('content-type') ?? '';
  return type.startsWith('application/json');
}

/** Returns `NaN` for a missing size, which no limit allows. `Number(null)` is 0, and would pass as an empty body. */
function statedBytes(request) {
  return Number(request.headers.get('content-length') ?? Number.NaN);
}

function isAllowedSize(bytes) {
  return bytes >= 0 && bytes <= MAX_BYTES;
}

/** Counts the kilobytes towards one of the limits in `wrangler.jsonc`, and returns `false` when it is used up. */
async function trySpend(limiter, key, kilobytes) {
  const { success } = await limiter.limit({ key, delta: kilobytes });
  return success;
}

/**
 * Names the sender by the first three groups of the address, such as `2001:db8:7`.
 *
 * One customer can own every IPv6 address that starts with the same three groups, so those count as one sender. The
 * zeros stand in for the groups that `::` leaves out. An IPv4 address stays whole, as in `203.0.113.9:0:0`.
 */
function senderOf(request) {
  const address = request.headers.get('cf-connecting-ip') ?? '';
  const [beforeTheGap] = address.split('::');
  return [...beforeTheGap.split(':'), 0, 0].slice(0, 3).join(':');
}

/**
 * Adds one row to a dataset, and says whether Axiom took it.
 *
 * Cloudflare adds `CF-Connecting-IP` to what a Worker sends. The made-up address hides the sender's from Axiom.
 */
async function sendToAxiom(row, dataset, env) {
  try {
    const response = await fetch(`https://${env.AXIOM_DOMAIN}/v1/ingest/${dataset}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.AXIOM_TOKEN}`,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '0.0.0.0',
      },
      body: JSON.stringify([row]),
      signal: AbortSignal.timeout(AXIOM_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}
