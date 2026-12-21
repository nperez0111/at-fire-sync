#!/usr/bin/env bash
# mix.sh input.mp4 output.mp4 duration-seconds [scene-start-seconds...]
set -euo pipefail
input=${1:?Missing silent MP4}
output=${2:?Missing output MP4}
shift 2
node "$(dirname "$0")/orbit.mjs" "$@" |
  "${FFMPEG:-ffmpeg}" -hide_banner -loglevel warning -y \
    -i "$input" -f f32le -ar 48000 -ac 2 -i pipe:0 \
    -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k \
    -metadata title="${TITLE:-AT Fire Sync — One Firefox. In your orbit.}" \
    -movflags +faststart -shortest "$output"
