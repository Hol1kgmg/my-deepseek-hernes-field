#!/bin/sh
set -eu

# 復元前に dsh が書き始めると、復元で消えるか空の履歴がバックアップを上書きする
until [ -e /tmp/dsh-start ]; do sleep 0.1; done

mkdir -p /data/home
cd /data

node /opt/dsh/forward.mjs &

# 起動トークンが出力に載るため、コンテナのログには流さない
exec node /opt/dsh/node_modules/.bin/dsh --profile web --patch /opt/dsh/deployment.patch.yml \
  --no-open --port 3080 --public-url "https://$PUBLIC_HOST/" --trusted-host "$PUBLIC_HOST" \
  >/tmp/dsh.log 2>&1
