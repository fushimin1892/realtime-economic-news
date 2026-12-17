# ニュースの API（Oracle Cloud）

画面は GitHub Pages、ニュースの取得と株価の中継は Oracle Cloud の仮想マシン `tools` で動きます（信用残ウォッチの API・Discord の自動返信と同居）。

- URL: `https://news.129-221-221-244.sslip.io/news.json`、`/api/stock/quote?symbol=`、`/api/stock/search?q=`
- 流れ: Caddy（HTTPS）→ `127.0.0.1:3691` の `server/server.mjs`（systemd の `news`）
- 反映: `news-deploy.timer` が 10 分ごとに main を取り込む。動かない版なら前の版に戻す
- 取り込んだ版: `https://news.129-221-221-244.sslip.io/version`（コミットの ID）
- このフォルダのファイルは自動では反映されない。変えたら仮想マシンで `sudo bash install.sh` を実行する
- Node と Caddy の本体の更新、Caddyfile は `stock-margin-ratio-checker` の `deploy/oracle/` が受け持つ
- 仮想マシンの IP が変わったら `news.caddy`、`js/config.js`、`index.html` の CSP、`sw.js` を直す
