import { USER_AGENT, readText } from './feed.mjs';

const YAHOO = 'https://query1.finance.yahoo.com';
const CACHE_MS = 30 * 1000;
const CACHE_MAX = 500;
const cache = new Map();

function upstreamUrl(kind, params) {
  if (kind === 'quote') {
    const symbol = params.get('symbol') || '';
    return /^[A-Za-z0-9.\-^=]{1,15}$/.test(symbol)
      ? `${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`
      : null;
  }
  const query = params.get('q') || '';
  return query.length >= 1 && query.length <= 50
    ? `${YAHOO}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=8&newsCount=0`
    : null;
}

async function load(target) {
  try {
    const upstream = await fetch(target, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    const body = await readText(upstream);
    return upstream.ok ? { status: 200, body, seconds: 30 } : { status: upstream.status, body: '{"error":"upstream error"}' };
  } catch {
    return { status: 502, body: '{"error":"upstream unavailable"}' };
  }
}

// 同じ銘柄の問い合わせは 30 秒まとめる（取得中のものも共有する）
export async function stock(kind, params) {
  if (kind !== 'quote' && kind !== 'search') return { status: 404, body: '{"error":"not found"}' };
  const target = upstreamUrl(kind, params);
  if (!target) return { status: 400, body: '{"error":"invalid parameter"}' };
  const hit = cache.get(target);
  if (hit && hit.until > Date.now()) return hit.result;
  const entry = { until: Date.now() + CACHE_MS, result: load(target) };
  cache.delete(target);
  cache.set(target, entry);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  const result = await entry.result;
  if (result.status !== 200 && cache.get(target) === entry) cache.delete(target);
  return result;
}
