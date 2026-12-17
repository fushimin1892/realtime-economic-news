import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { USER_AGENT, readText, stripHtml } from './feed.mjs';

// YouTube のチャンネルの「ライブ」一覧を、公開フィードから読む（新しい順。ON AIR が使う）。
// フィードはときどき 503 を返すので、裏で 1 局ずつゆっくり巡回し、最後に読めた一覧を返す。
// 放送中かどうかはフィードに無いので、再生する画面の側で確かめる。
const STATIONS_URL = 'https://fushimin1892.github.io/onair-news-tv/stations.json';
const STEP_MS = 10 * 1000;
const FRESH_MS = 15 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const STALE_MS = 48 * 60 * 60 * 1000;
const STATIONS_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 300;
const CHANNEL = /^UC[\w-]{22}$/;

export function parseLive(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    return id ? [{ id, title: stripHtml(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]) }] : [];
  });
}

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8000) });
  const body = await readText(res);
  if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
  return body;
}

async function loadList(channel) {
  try {
    return parseLive(await get('https://www.youtube.com/feeds/videos.xml?playlist_id=UULV' + channel.slice(2)));
  } catch (error) {
    if (error.status === 404) return []; // 生中継をしたことがないチャンネル
    throw error;
  }
}

async function loadChannels() {
  const data = JSON.parse(await get(STATIONS_URL));
  return (Array.isArray(data) ? data : data.stations).filter(s => s.channel && !s.stream).map(s => s.channel);
}

export function createLive({ fetchList = loadList, fetchChannels = loadChannels, now = Date.now, file = null } = {}) {
  const cache = new Map(); // チャンネル → { videos, at: 読めた時刻, next: 次に問い合わせてよい時刻, pending }
  let channels = [], channelsNext = 0;

  if (file) {
    try {
      for (const [channel, { videos, at }] of JSON.parse(readFileSync(file, 'utf8'))) {
        if (CHANNEL.test(channel)) cache.set(channel, { videos, at, next: at + FRESH_MS, pending: null });
      }
    } catch { /* 初回は無い */ }
  }

  function save() {
    if (!file) return;
    try {
      writeFileSync(file + '.tmp', JSON.stringify([...cache].filter(([, e]) => e.videos).map(([c, { videos, at }]) => [c, { videos, at }])));
      renameSync(file + '.tmp', file);
    } catch { /* 残せなくても配れる */ }
  }

  function entryOf(channel) {
    let entry = cache.get(channel);
    if (!entry) {
      cache.set(channel, entry = { videos: null, at: 0, next: 0, pending: null });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    return entry;
  }

  function refresh(channel) {
    const entry = entryOf(channel);
    if (!entry.pending && entry.next <= now()) {
      entry.pending = fetchList(channel).then(
        videos => { Object.assign(entry, { videos, at: now(), next: now() + FRESH_MS }); save(); },
        () => { entry.next = now() + RETRY_MS; },
      ).finally(() => { entry.pending = null; });
    }
    return entry.pending;
  }

  async function live(channel) {
    if (!CHANNEL.test(channel || '')) return { status: 400, body: '{"error":"invalid parameter"}' };
    const entry = entryOf(channel);
    const usable = () => entry.videos && now() - entry.at < STALE_MS;
    const pending = refresh(channel);
    if (!usable()) await pending;
    if (!usable()) return { status: 502, body: '{"error":"upstream unavailable"}' };
    return { status: 200, body: JSON.stringify({ videos: entry.videos }), seconds: 60 };
  }

  // 巡回の 1 歩：読めた時刻がいちばん古く、問い合わせてよい局を 1 つだけ読む
  live.step = async () => {
    if (channelsNext <= now()) {
      channelsNext = now() + RETRY_MS;
      try { channels = (await fetchChannels()).filter(c => CHANNEL.test(c)); channelsNext = now() + STATIONS_MS; } catch { /* 次の回に */ }
    }
    const due = channels.filter(c => (cache.get(c)?.next ?? 0) <= now());
    due.sort((a, b) => (cache.get(a)?.at ?? 0) - (cache.get(b)?.at ?? 0) || (cache.get(a)?.next ?? 0) - (cache.get(b)?.next ?? 0));
    if (due.length) await refresh(due[0]);
  };
  live.start = () => {
    const loop = () => live.step().catch(() => {}).finally(() => setTimeout(loop, STEP_MS).unref());
    loop();
    return live;
  };
  return live;
}
