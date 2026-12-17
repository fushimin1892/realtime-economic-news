#!/bin/bash
# 経済ニュースの API を Oracle Cloud の仮想マシンに入れる。何度実行してもよい。
#   sudo bash deploy/oracle/install.sh
# 先に stock-margin-ratio-checker の deploy/oracle/install.sh を実行しておくこと（Node・Caddy・防火壁を用意する）。
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo 'sudo を付けて実行してください'; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=https://github.com/fushimin1892/realtime-economic-news.git
for u in news news-src; do
  id $u >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin $u
done
install -d -m 755 /usr/local/lib/news /etc/caddy/sites /opt/news
install -m 755 "$HERE/news-deploy.sh" /usr/local/lib/news/
if [ ! -d /opt/news/app/.git ]; then
  install -d -m 755 -o news-src -g news-src /opt/news/app
  runuser -u news-src -- git clone -q --depth 1 --branch main "$REPO" /opt/news/app
fi
install -m 644 "$HERE/news.caddy" /etc/caddy/sites/news.caddy
/usr/local/bin/caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || { rm /etc/caddy/sites/news.caddy; echo 'news.caddy が正しくありません'; exit 1; }
install -m 644 "$HERE"/*.service "$HERE"/*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q news news-deploy.timer
systemctl restart news caddy
systemctl start news-deploy.timer
sleep 3
systemctl is-active news caddy
