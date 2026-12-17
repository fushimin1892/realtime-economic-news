'use strict';

const CACHE_VERSION = 'v4';
const CACHE_PREFIX = 'news-board-';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const NEWS_URL = 'https://news.129-221-221-244.sslip.io/news.json';

const CORE_ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/scale.js',
  './js/theme-init.js',
  './js/sources.js',
  './js/topic-keywords.js',
  './js/sentiment-keywords.js',
  './js/genre-keywords.js',
  './js/market-sessions.js',
  './js/config.js',
  './js/utils.js',
  './js/theme.js',
  './js/feed.js',
  './js/translate.js',
  './js/topic-filter.js',
  './js/genre-filter.js',
  './js/sentiment.js',
  './js/render.js',
  './js/ticker.js',
  './js/sessions.js',
  './js/calendar.js',
  './js/watchlist.js',
  './js/health.js',
  './js/main.js',
  NEWS_URL,
  './privacy.html',
  './css/privacy.css',
  './robots.txt',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png',
];

function cacheKeyFor(requestUrl){
  const url = new URL(requestUrl, self.location.href);
  return url.origin + url.pathname;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.all(
        CORE_ASSETS.map(asset =>
          fetch(asset).then(response => {
            if(response.ok) return cache.put(cacheKeyFor(asset), response);
          }).catch(() => {})
        )
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        // github.io には別のサイトの保存分もあるので、自分の古い分だけ消す
        keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const cacheKey = cacheKeyFor(event.request.url);
  if(event.request.method !== 'GET' || (url.origin !== self.location.origin && cacheKey !== NEWS_URL)) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if(response.ok){
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(cacheKey, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(cacheKey).then(cached => {
        if(cached) return cached;
        throw new Error('offline and not cached: ' + cacheKey);
      }))
  );
});
