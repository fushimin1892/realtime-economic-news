import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { USER_AGENT, readText, stripHtml } from './feed.mjs';

// YouTube のチャンネルの「ライブ」一覧を、公開フィードから読む（新しい順。ON AIR が使う）。
// フィードはときどき 503 を返すので、裏で 1 局ずつゆっくり巡回し、最後に読めた一覧を返す。
// 放送中かどうかはフィードに無く、24 時間放送は古い配信なのでフィードの 15 件に載らないことがある。
// そこで問い合わせが来た局だけ、チャンネルの /live ページから今の生中継の番号を読み、先頭に置く。
const STATIONS_URL = 'https://fushimin1892.github.io/onair-news-tv/stations.json';
const STEP_MS = 10 * 1000;
const FRESH_MS = 15 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const STALE_MS = 48 * 60 * 60 * 1000;
const STATIONS_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 300;
const CHANNEL = /^UC[\w-]{22}$/;
const NOW_MS = 10 * 60 * 1000;
const NOW_RETRY_MS = 2 * 60 * 1000;
const NOW_WAIT_MS = 5000; // 画面は 12 秒待つので、それより十分短く
const PAGE_MAX = 3 * 1024 * 1024;
const MARK = /"updatedMetadataEndpoint":\{"videoId":"([\w-]{11})"/;

// /live ページ（見ている人向けの HTML）から、今放送中の動画の番号と題名を取り出す。放送中でなければ null
export function parseNow(html) {
  const id = html.match(MARK)?.[1];
  const info = html.match(/"videoPrimaryInfoRenderer":\{"title":\{"runs":\[\{"text":("(?:[^"\\]|\\.)*")[\s\S]{0,800}?"isLive":(true|false)/);
  if (!id || info?.[2] !== 'true') return null;
  // 放送予定（待機所）も isLive が true になるので除く。どちらの印も止めて読む所より前にある
  if (/"isUpcoming":true|"scheduledStartTime":"\d+"/.test(html)) return null;
  let title = '';
  try { title = JSON.parse(info[1]); } catch { /* 題名が読めなくても番号は使える */ }
  return { id, title, live: true };
}

async function loadNow(channel) {
  const res = await fetch('https://www.youtube.com/channel/' + channel + '/live', { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(NOW_WAIT_MS) });
  if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
  // 必要な所はページの前半にあるので、見つかった所で読むのをやめる
  const decoder = new TextDecoder();
  let html = '', size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    html += decoder.decode(chunk, { stream: true });
    if (MARK.test(html) || size > PAGE_MAX) break;
  }
  return parseNow(html);
}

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

export function createLive({ fetchList = loadList, fetchNow = loadNow, fetchChannels = loadChannels, now = Date.now, file = null } = {}) {
  const nowCache = new Map(); // チャンネル → { value: 今の生中継 or null, next, pending }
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

  function refreshNow(channel) {
    let entry = nowCache.get(channel);
    if (!entry) {
      nowCache.set(channel, entry = { value: null, next: 0, pending: null });
      if (nowCache.size > CACHE_MAX) nowCache.delete(nowCache.keys().next().value);
    }
    if (!entry.pending && entry.next <= now()) {
      entry.pending = fetchNow(channel).then(
        value => { Object.assign(entry, { value, next: now() + NOW_MS }); },
        () => { entry.next = now() + NOW_RETRY_MS; },
      ).finally(() => { entry.pending = null; });
    }
    return entry;
  }

  async function live(channel) {
    if (!CHANNEL.test(channel || '')) return { status: 400, body: '{"error":"invalid parameter"}' };
    const entry = entryOf(channel);
    const usable = () => entry.videos && now() - entry.at < STALE_MS;
    const pending = refresh(channel);
    const onAir = refreshNow(channel);
    const wait = ms => new Promise(r => setTimeout(r, ms).unref?.());
    await Promise.race([Promise.all([usable() ? null : pending, onAir.pending]), wait(NOW_WAIT_MS + 500)]);
    const found = onAir.value;
    if (!usable() && !found) return { status: 502, body: '{"error":"upstream unavailable"}' };
    const videos = [...(found ? [found] : []), ...(usable() ? entry.videos : []).filter(v => v.id !== found?.id)];
    return { status: 200, body: JSON.stringify({ videos }), seconds: 60 };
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
