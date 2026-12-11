#!/usr/bin/env bash
# Builds a narrated demo video: ElevenLabs narration per scene + a Playwright browser recording per scene,
# plus captions (an .srt file and a copy of the video with light burned-in captions).
#
# Needs: the lab running on 127.0.0.1:8765, Google Chrome, ffmpeg, node, python3,
# and an ElevenLabs API key in ELEVENLABS_API_KEY or a file named by ELEVENLABS_KEY_FILE (default: demo/.eleven.labs).
#
# Usage: demo/build.sh [scene ...]                       full walkthrough -> demo/future-silicon-lab.mp4
#        CUT=short demo/build.sh                         ~75 s cut        -> demo/future-silicon-lab-short.mp4
# Naming scenes re-records only those; narration is cached by text.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${CUT:-full}" == "short" ]]; then
  NARRATION=demo/narration-short.tsv BUILD=demo/build/short OUT=demo/future-silicon-lab-short
else
  NARRATION=demo/narration.tsv BUILD=demo/build OUT=demo/future-silicon-lab
fi
LEAD=0.4 TAIL=1.2
mkdir -p "$BUILD/raw"

if [[ -z "${ELEVENLABS_API_KEY:-}" ]]; then
  KEY_FILE="${ELEVENLABS_KEY_FILE:-demo/.eleven.labs}"
  [[ -s "$KEY_FILE" ]] || { echo "Set ELEVENLABS_API_KEY or put the key in $KEY_FILE" >&2; exit 1; }
  ELEVENLABS_API_KEY="$(sed -E 's/^[A-Za-z_]+=//' "$KEY_FILE" | tr -d '[:space:]')"
fi
export ELEVENLABS_API_KEY

duration() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }

echo "==> narration"
python3 demo/voice.py synth "$BUILD" "$NARRATION"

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
  target=$(awk -v a="$(duration "$audio")" -v t="$TAIL" 'BEGIN { printf "%.3f", a + t }')
  ms=$(awk -v l="$LEAD" 'BEGIN { printf "%d", l * 1000 }')
  ffmpeg -nostdin -v error -y -ss "$offset" -i "$video" -i "$audio" \
    -filter_complex "[0:v]tpad=stop_mode=clone:stop_duration=3,fps=30,format=yuv420p[v];[1:a]adelay=$ms|$ms,apad,aresample=44100[a]" \
    -map '[v]' -map '[a]' -t "$target" -c:v libx264 -preset medium -crf 20 -c:a aac -b:a 160k \
    "$BUILD/$scene.muxed.mp4"
  echo "file '$(basename "$scene").muxed.mp4'" >> "$BUILD/concat.txt"
done < "$NARRATION"
ffmpeg -nostdin -v error -y -f concat -safe 0 -i "$BUILD/concat.txt" -c copy -movflags +faststart "$OUT.mp4"

echo "==> captions"
python3 demo/voice.py captions "$BUILD" "$NARRATION" "$LEAD" "$TAIL"
cp "$BUILD/captions.srt" "$OUT.srt"
node demo/captions.mjs "$BUILD" "$OUT.mp4" "$OUT-captioned.mp4"
echo "Wrote $OUT.mp4 ($(duration "$OUT.mp4")s), $OUT.srt and $OUT-captioned.mp4"
