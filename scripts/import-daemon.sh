#!/bin/zsh
# Importador contínuo do Privacy para o Henry VIP (R2 + banco + espelho).
# Roda para sempre: importa os MP4 novos, gera as prévias e dorme 5 min.
# Log: data/import/daemon.log · PID: data/import/daemon.pid
set -u
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")/.."
mkdir -p data/import
echo "[daemon] iniciado em $(date '+%Y-%m-%d %H:%M:%S')" >> data/import/daemon.log
# 3 workers em paralelo (download/transcode/upload simultâneos), depois prévias.
WORKERS=3
while true; do
  for i in $(seq 0 $((WORKERS - 1))); do
    node --disable-warning=ExperimentalWarning scripts/import-privacy.js --limit 0 --shard "$i/$WORKERS" >> data/import/daemon.log 2>&1 &
  done
  wait
  node --disable-warning=ExperimentalWarning scripts/make-previews.js --limit 0 >> data/import/daemon.log 2>&1
  sleep 300
done
