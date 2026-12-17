import { fetchSource, validSources } from './feed.mjs';

const FRESH_MS = 60 * 1000;
// X は回数の制限が厳しいので間隔を空ける
const X_FRESH_MS = 10 * 60 * 1000;
const REFUSED_WAIT_MS = 15 * 60 * 1000;
const LAST_GOOD_MS = 4 * 24 * 60 * 60 * 1000;

export function createNews({ sources = validSources(), load = fetchSource, now = Date.now } = {}) {
  const state = new Map();
  let current = null;

  async function refresh(source) {
    const s = state.get(source.id) || { nextAt: 0, good: null, goodAt: 0 };
    state.set(source.id, s);
    if (now() >= s.nextAt) {
      try {
        s.good = await load(source);
        s.goodAt = now();
        s.nextAt = now() + (source.type === 'x' ? X_FRESH_MS : FRESH_MS);
      } catch (error) {
        // 断られた配信元（403・429 など）には、しばらく問い合わせない
        s.nextAt = now() + (error.status >= 400 && error.status < 500 ? REFUSED_WAIT_MS : FRESH_MS);
      }
    }
    return s.good && now() - s.goodAt <= LAST_GOOD_MS ? s.good : null;
  }

  async function build() {
    const items = {};
    const results = await Promise.all(sources.map(refresh));
    sources.forEach((source, i) => { if (results[i]) items[source.id] = results[i]; });
    return JSON.stringify({ generatedAt: new Date(now()).toISOString(), items });
  }

  // 1 分間は同じ結果を返す。同時に何人来ても、配信元への問い合わせは 1 回にまとめる
  return function news() {
    if (!current || now() >= current.until) {
      const entry = { until: Infinity, body: build() };
      entry.body.then(() => { entry.until = now() + FRESH_MS; }, () => { if (current === entry) current = null; });
      current = entry;
    }
    return current.body;
  };
}
