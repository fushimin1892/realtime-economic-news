import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/server.mjs';
import { createNews } from '../server/news.mjs';
import { createLive, parseLive, parseNow } from '../server/live.mjs';
import { parseFeed } from '../server/feed.mjs';

async function withServer(options, run) {
  const server = createServer(options);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { await run(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
}

test('同時に来ても配信元への問い合わせは 1 回で、失敗したら前回分を返す', async () => {
  let time = 1e12, calls = 0, fail = null;
  const news = createNews({
    sources: [{ id: 'a' }], now: () => time,
    load: async () => { calls++; if (fail) throw fail; return [{ title: 't' + calls }]; },
  });
  const [x, y] = await Promise.all([news(), news()]);
  assert.equal(x, y);
  assert.equal(calls, 1);
  time += 61e3; fail = new Error('timeout');
  assert.equal(JSON.parse(await news()).items.a[0].title, 't1');
  time += 61e3; fail = Object.assign(new Error('HTTP 429'), { status: 429 });
  await news();
  assert.equal(calls, 3);
  time += 61e3;
  await news();
  assert.equal(calls, 3, '断られた直後は問い合わせない');
  time += 5 * 24 * 3600e3;
  assert.deepEqual(JSON.parse(await news()).items, {}, '4 日より古い記事は返さない');
});

test('許可した画面だけが読め、壊れた要求でも止まらない', async () => {
  await withServer({ news: async () => '{}' }, async base => {
    const get = (path, origin) => fetch(base + path, { headers: origin ? { Origin: origin } : {} });
    assert.equal((await get('/news.json', 'https://fushimin1892.github.io')).headers.get('access-control-allow-origin'), 'https://fushimin1892.github.io');
    assert.equal((await get('/news.json', 'https://example.com')).headers.get('access-control-allow-origin'), null);
    for (const [path, status] of [['//', 404], ['/server.mjs', 404], ['/api/stock/other', 404], ['/api/stock/quote?symbol=../x', 400], ['/api/stock/search?q=', 400], ['/api/stock/quote?symbol=' + 'A'.repeat(16), 400]]) {
      assert.equal((await get(path)).status, status, path);
    }
    assert.equal((await fetch(base + '/news.json', { method: 'POST' })).status, 405);
    assert.equal((await get('/health')).status, 200);
  });
});

test('Google ニュース経由の FXStreet は、見出しの配信元名と要約を取り除く', () => {
  const [item] = parseFeed('<item><title>Gold slips - FXStreet</title><link>https://news.google.com/x</link><description>&lt;a&gt;Gold slips&lt;/a&gt; FXStreet</description></item>', { id: 'fxstreet' });
  assert.equal(item.title, 'Gold slips');
  assert.equal(item.desc, '');
});

test('RSS の記事を読み取り、HTML を取り除く', () => {
  const [item] = parseFeed('<rss><item><title><![CDATA[<b>A &amp; B</b>]]></title><link>https://example.com/1</link><pubDate>Thu, 17 Dec 2026 00:00:00 GMT</pubDate></item></rss>', { id: 'x' });
  assert.deepEqual(item, { title: 'A & B', link: 'https://example.com/1', desc: '', pubDate: Date.UTC(2026, 11, 17) });
});

test('生中継の一覧を読み、断られたら前回分を返す', async () => {
  assert.deepEqual(parseLive('<feed><title>x</title><entry><yt:videoId>90Tg6Gc3k5U</yt:videoId><title>A &amp; B</title></entry></feed>'), [{ id: '90Tg6Gc3k5U', title: 'A & B' }]);
  let time = 1e12, calls = 0, fail = false;
  const live = createLive({ now: () => time, fetchNow: async () => null, fetchList: async () => { calls++; if (fail) throw new Error('HTTP 503'); return [{ id: '90Tg6Gc3k5U', title: 't' }]; } });
  const id = 'UC' + 'a'.repeat(22);
  await Promise.all([live(id), live(id)]);
  assert.equal(calls, 1);
  assert.equal((await live('UC../x')).status, 400);
  assert.equal((await live(null)).status, 400);
  time += 16 * 60e3; fail = true;
  assert.equal((await live(id)).status, 200);
  time += 49 * 3600e3;
  assert.equal((await live(id)).status, 502);
  const seen = [], ids = ['b', 'c'].map(x => 'UC' + x.repeat(22));
  const tour = createLive({ now: () => time, fetchNow: async () => null, fetchChannels: async () => ids, fetchList: async c => { seen.push(c); if (c === ids[0]) throw new Error('HTTP 503'); return []; } });
  await tour.step(); await tour.step(); await tour.step();
  assert.deepEqual(seen, ids, '断られた局も読めた局も、続けては問い合わせない');
});

test('/live ページから今の生中継を読み、一覧の先頭に置く', async () => {
  const page = (live) => '{"videoPrimaryInfoRenderer":{"title":{"runs":[{"text":"Watch \\u0026 \\"live\\""}]},"viewCount":{"videoViewCountRenderer":{"isLive":' + live + '}}},"updatedMetadataEndpoint":{"videoId":"53SxFKpbKDE","initialDelayMs":5000}';
  assert.deepEqual(parseNow(page('true')), { id: '53SxFKpbKDE', title: 'Watch & "live"', live: true });
  assert.equal(parseNow(page('false')), null, '放送中でなければ使わない');
  assert.equal(parseNow('"scheduledStartTime":"1797564600","isUpcoming":true,' + page('true')), null, '放送予定は使わない');
  assert.equal(parseNow('<html>sign in</html>'), null);
  let nowCalls = 0;
  const live = createLive({ fetchList: async () => [{ id: 'aaaaaaaaaaa', title: 'old' }, { id: '53SxFKpbKDE', title: 'dup' }], fetchNow: async () => { nowCalls++; return { id: '53SxFKpbKDE', title: 'now', live: true }; } });
  const id = 'UC' + 'd'.repeat(22);
  const { body } = await live(id);
  assert.deepEqual(JSON.parse(body).videos.map(v => v.id), ['53SxFKpbKDE', 'aaaaaaaaaaa']);
  await live(id);
  assert.equal(nowCalls, 1, '/live ページは10分に1回まで');
  const down = createLive({ fetchList: async () => { throw new Error('HTTP 503'); }, fetchNow: async () => ({ id: '53SxFKpbKDE', title: 'now', live: true }) });
  assert.equal((await down(id)).status, 200, 'フィードが落ちていても今の生中継は返す');
});
