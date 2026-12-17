// ニュースの取得と株価の中継をする API。画面は GitHub Pages が配る。
//   node server/server.mjs  → http://127.0.0.1:3691/news.json
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { createNews } from './news.mjs';
import { stock } from './stock.mjs';
import { createLive } from './live.mjs';

const ALLOWED_ORIGIN = /^(https:\/\/fushimin1892\.github\.io|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

export function createServer({ news = createNews(), quote = stock, live = createLive() } = {}) {
  return http.createServer(async (req, res) => {
    const send = (status, body, seconds = 0) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': seconds ? `public, max-age=${seconds}` : 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      res.setHeader('Vary', 'Origin');
      if (ALLOWED_ORIGIN.test(req.headers.origin || '')) res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, '{"error":"method not allowed"}');
      const url = new URL('http://localhost' + req.url);
      if (url.pathname === '/health') return send(200, '{"ok":true}');
      if (url.pathname === '/news.json') return send(200, await news(), 30);
      if (url.pathname === '/api/live') {
        const { status, body, seconds } = await live(url.searchParams.get('channel'));
        return send(status, body, seconds);
      }
      const kind = url.pathname.match(/^\/api\/stock\/([a-z]+)$/)?.[1];
      if (!kind) return send(404, '{"error":"not found"}');
      const result = await quote(kind, url.searchParams);
      send(result.status, result.body, result.seconds);
    } catch {
      if (!res.headersSent) send(500, '{"error":"internal error"}');
      else res.end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.env.STATE_DIRECTORY;
  const live = createLive({ file: dir ? dir + '/live.json' : null }).start();
  createServer({ live }).listen(Number(process.env.PORT) || 3691, '127.0.0.1');
}
