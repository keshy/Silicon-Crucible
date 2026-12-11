#!/usr/bin/env bash
# Builds demo/future-silicon-lab.mp4: ElevenLabs narration per scene + a Playwright browser recording per scene.
#
# Needs: the lab running on 127.0.0.1:8765, Google Chrome, ffmpeg, jq, curl, node,
# and an ElevenLabs API key in ELEVENLABS_API_KEY or a file named by ELEVENLABS_KEY_FILE (default: demo/.eleven.labs).
# Usage: demo/build.sh [scene ...]   (re-records only the named scenes; narration is cached by text)
set -euo pipefail
cd "$(dirname "$0")/.."

VOICE_ID="${ELEVENLABS_VOICE_ID:-JBFqnCBsd6RMkjVDRZzb}"
MODEL_ID="${ELEVENLABS_MODEL_ID:-eleven_multilingual_v2}"
BUILD=demo/build
OUT=demo/future-silicon-lab.mp4
mkdir -p "$BUILD/raw"

if [[ -z "${ELEVENLABS_API_KEY:-}" ]]; then
  KEY_FILE="${ELEVENLABS_KEY_FILE:-demo/.eleven.labs}"
  [[ -s "$KEY_FILE" ]] || { echo "Set ELEVENLABS_API_KEY or put the key in $KEY_FILE" >&2; exit 1; }
  ELEVENLABS_API_KEY="$(sed -E 's/^[A-Za-z_]+=//' "$KEY_FILE" | tr -d '[:space:]')"
fi

synthesize() {
  local scene="$1" text="$2" out="$BUILD/$1.mp3" stamp="$BUILD/$1.txt"
  if [[ -s "$out" && -f "$stamp" && "$(cat "$stamp")" == "$VOICE_ID|$text" ]]; then
    return
  fi
  local status
  status=$(jq -n --arg text "$text" --arg model "$MODEL_ID" \
    '{text: $text, model_id: $model, voice_settings: {stability: 0.5, similarity_boost: 0.75, style: 0.15, use_speaker_boost: true}}' |
    curl -sS -o "$out" -w '%{http_code}' -X POST \
      "https://api.elevenlabs.io/v1/text-to-speech/$VOICE_ID?output_format=mp3_44100_128" \
      -H "xi-api-key: $ELEVENLABS_API_KEY" -H 'Content-Type: application/json' --data-binary @-)
  if [[ "$status" != "200" ]]; then
    echo "ElevenLabs synthesis failed for $scene (HTTP $status): $(head -c 300 "$out")" >&2
    rm -f "$out"
    exit 1
  fi
  printf '%s' "$VOICE_ID|$text" > "$stamp"
}

duration() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }

echo "==> narration"
echo '{}' > "$BUILD/durations.json"
while IFS=$'\t' read -r scene text; do
  [[ -z "$scene" ]] && continue
  synthesize "$scene" "$text"
  jq --arg s "$scene" --argjson d "$(duration "$BUILD/$scene.mp3")" '.[$s] = $d' "$BUILD/durations.json" > "$BUILD/d.tmp" && mv "$BUILD/d.tmp" "$BUILD/durations.json"
done < demo/narration.tsv

echo "==> tutor reply (built-in analyst, offline)"
backend/.venv/bin/python - "$BUILD/idea_reply.json" <<'EOF'
import json, pathlib, sys, tempfile
sys.path.insert(0, "backend")
from fsl.assistant import Assistant
from fsl.store import Store
a = Assistant(Store(pathlib.Path(tempfile.mkdtemp()) / "demo.sqlite"))
q = "My idea: What if we put thin cooling layers between stacked chips?"
r = a._chat_offline([{"role": "user", "content": q}], {"tab": "learn", "mode": "learn", "page": "ideas"})
json.dump(r, open(sys.argv[1], "w"))
EOF

echo "==> recording"
[[ -d demo/node_modules ]] || (cd demo && npm install --silent)
node demo/record.mjs "$BUILD" "$@"

echo "==> mux"
: > "$BUILD/concat.txt"
while IFS=$'\t' read -r scene _; do
  [[ -z "$scene" ]] && continue
  video="$BUILD/$scene.webm" audio="$BUILD/$scene.mp3"
  offset=$(cat "$BUILD/$scene.offset")
  target=$(awk -v a="$(duration "$audio")" 'BEGIN { printf "%.3f", a + 1.2 }')
  ffmpeg -nostdin -v error -y -ss "$offset" -i "$video" -i "$audio" \
    -filter_complex "[0:v]tpad=stop_mode=clone:stop_duration=3,fps=30,format=yuv420p[v];[1:a]adelay=400|400,apad,aresample=44100[a]" \
    -map '[v]' -map '[a]' -t "$target" -c:v libx264 -preset medium -crf 20 -c:a aac -b:a 160k \
    "$BUILD/$scene.muxed.mp4"
  echo "file '$scene.muxed.mp4'" >> "$BUILD/concat.txt"
done < demo/narration.tsv

ffmpeg -nostdin -v error -y -f concat -safe 0 -i "$BUILD/concat.txt" -c copy -movflags +faststart "$OUT"
echo "Wrote $OUT ($(duration "$OUT")s)"
