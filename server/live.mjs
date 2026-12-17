import { USER_AGENT, readText, stripHtml } from './feed.mjs';

// YouTube のチャンネルの「ライブ」一覧を、公開フィードから読む（新しい順。ON AIR が使う）。
// 放送中かどうかはフィードに無いので、再生する画面の側で確かめる。
const CACHE_MS = 5 * 60 * 1000;
const RETRY_MS = 30 * 1000;
const STALE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 300;
const TRIES = 3;
const CHANNEL = /^UC[\w-]{22}$/;

export function parseLive(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    return id ? [{ id, title: stripHtml(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]) }] : [];
  });
}

async function load(channel) {
  for (let i = 1; ; i++) {
    const res = await fetch('https://www.youtube.com/feeds/videos.xml?playlist_id=UULV' + channel.slice(2), {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    const body = await readText(res);
    if (res.ok) return parseLive(body);
    if (res.status === 404) return []; // 生中継をしたことがないチャンネル
    if (res.status < 500 || i === TRIES) throw new Error('HTTP ' + res.status);
    await new Promise(r => setTimeout(r, 500 * i));
  }
}

export function createLive({ fetchList = load, now = Date.now } = {}) {
  const cache = new Map();
  return async function live(channel) {
    if (!CHANNEL.test(channel || '')) return { status: 400, body: '{"error":"invalid parameter"}' };
    let entry = cache.get(channel);
    if (!entry) {
      entry = { until: 0, at: 0, videos: null, pending: null };
      cache.set(channel, entry);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    if (entry.until <= now()) {
      entry.pending ??= fetchList(channel).then(
        videos => Object.assign(entry, { videos, at: now(), until: now() + CACHE_MS }),
        () => { entry.until = now() + RETRY_MS; },
      ).finally(() => { entry.pending = null; });
      await entry.pending;
    }
    // 一時的に断られたときは、1 日以内の前回分を返す
    if (!entry.videos || now() - entry.at > STALE_MS) return { status: 502, body: '{"error":"upstream unavailable"}' };
    return { status: 200, body: JSON.stringify({ videos: entry.videos }), seconds: 60 };
  };
}
