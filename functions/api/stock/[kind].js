const YAHOO = 'https://query1.finance.yahoo.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const CACHE_SECONDS = 30;

function json(body, status, seconds = 0) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': seconds ? `public, max-age=${seconds}` : 'no-store' },
  });
}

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

export async function onRequestGet({ request, params, waitUntil }) {
  if (params.kind !== 'quote' && params.kind !== 'search') return json('{"error":"not found"}', 404);
  const target = upstreamUrl(params.kind, new URL(request.url).searchParams);
  if (!target) return json('{"error":"invalid parameter"}', 400);

  const cache = caches.default;
  const cacheKey = new Request(target);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  try {
    const upstream = await fetch(target, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    const body = await upstream.text();
    if (!upstream.ok) return json(body, upstream.status);
    const response = json(body, 200, CACHE_SECONDS);
    waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch {
    return json('{"error":"upstream unavailable"}', 502);
  }
}
