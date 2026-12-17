'use strict';

// ニュースの取得と株価の中継をする API（Oracle Cloud。中身は server/）。
// 変えるときは index.html の CSP(connect-src)と sw.js の NEWS_URL も合わせる
const API_BASE = 'https://news.129-221-221-244.sslip.io';
