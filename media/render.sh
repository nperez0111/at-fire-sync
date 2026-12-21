#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} == --launch ]]; then
  export AT_FIRE_FILM=launch
  shift
fi

deps=$(mktemp -d)
trap 'rm -rf "$deps"' EXIT
npm install --prefix "$deps" --no-fund --no-audit @napi-rs/canvas@1.2.1 fontkit@3.0.0
NODE_PATH="$deps/node_modules" node media/orbit.cjs "$@"
if (($#)); then exit 0; fi

if [[ ${AT_FIRE_FILM:-} == launch ]]; then
  read -ra cues <<< "$(node -p "const {cuts} = require('./media/launch.cjs'); [cuts.at(-1), ...cuts.slice(1, -1)].join(' ')")"
  TITLE="AT Fire Sync — Your browser, unlocked." bash media/audio/mix.sh \
    media/at-fire-sync-launch-silent.mp4 media/at-fire-sync-launch.mp4 "${cues[@]}"
  exit 0
fi

bash media/audio/mix.sh media/at-fire-sync-silent.mp4 media/at-fire-sync.mp4 \
  26 4 7.5 11.5 14.5 18.5 22
"${FFMPEG:-ffmpeg}" -loglevel error -y -i media/at-fire-sync.mp4 \
  -vf scale=720:1280 -c:v libx264 -preset slow -crf 24 -threads 4 \
  -c:a aac -b:a 128k -movflags +faststart public/intro.mp4
