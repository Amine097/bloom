#!/usr/bin/env bash
# Copies the web version to the home server and restarts it. Run from the repo root:
#   server/deploy.sh [bank.json]
# A bank.json given here replaces the question bank (her progress, in state.json, is never touched).
set -euo pipefail
HOST="${BLOOM_SERVER:?set BLOOM_SERVER=user@host (the home server, kept out of this public repo)}"
KEY="${BLOOM_SERVER_KEY:?set BLOOM_SERVER_KEY to the ssh key for it}"
DIR="docker/bloom-web"
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")
"${SSH[@]}" "mkdir -p $DIR/app $DIR/data"
rsync -a --delete -e "ssh -i $KEY -o BatchMode=yes" \
  --exclude 'media-defaults.js' --exclude 'vendor/' --exclude 'fonts/' \
  ui server "$HOST:$DIR/app/"
scp -q -i "$KEY" -o BatchMode=yes server/docker-compose.yml "$HOST:$DIR/docker-compose.yml"
if [ "${1:-}" ]; then
  scp -q -i "$KEY" -o BatchMode=yes "$1" "$HOST:$DIR/data/bank.json.new"
  "${SSH[@]}" "mv $DIR/data/bank.json.new $DIR/data/bank.json"
fi
"${SSH[@]}" "cd $DIR && docker compose up -d --force-recreate >/dev/null && sleep 2 && curl -fsS -o /dev/null -w 'bloom-web: %{http_code}\n' http://127.0.0.1:3190/"
