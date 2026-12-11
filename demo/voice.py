"""ElevenLabs narration with character timings, and captions built from them.

  voice.py synth <build-dir> <narration.tsv>   -> <scene>.mp3, <scene>.align.json, durations.json
  voice.py captions <build-dir> <narration.tsv> <lead_s> <tail_s> -> captions.json, captions.srt

Reads the API key from ELEVENLABS_API_KEY. Narration is cached by voice + text.
"""

import base64
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

VOICE_ID = os.environ.get("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb")
MODEL_ID = os.environ.get("ELEVENLABS_MODEL_ID", "eleven_multilingual_v2")
MAX_CHARS = 40
# Narration spells things out for the voice; captions show them as written.
DISPLAY = [
    ("twelve hundred square millimeters", "1,200 mm²"),
    ("twenty twenty-eight", "2028"),
    ("fourteen-A", "14A"),
    ("A-fourteen", "A14"),
]


def scenes(tsv: str) -> list[tuple[str, str]]:
    rows = []
    for line in Path(tsv).read_text().splitlines():
        if line.strip():
            scene, text = line.split("\t", 1)
            rows.append((scene, text.strip()))
    return rows


def duration(path: Path) -> float:
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)])
    return float(out)


def synth(build: Path, tsv: str) -> None:
    key = os.environ["ELEVENLABS_API_KEY"]
    durations = {}
    for scene, text in scenes(tsv):
        mp3, align, stamp = build / f"{scene}.mp3", build / f"{scene}.align.json", build / f"{scene}.txt"
        want = f"{VOICE_ID}|{text}"
        if not (mp3.exists() and align.exists() and stamp.exists() and stamp.read_text() == want):
            body = {
                "text": text,
                "model_id": MODEL_ID,
                "voice_settings": {"stability": 0.5, "similarity_boost": 0.75, "style": 0.15, "use_speaker_boost": True},
            }
            req = urllib.request.Request(
                f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE_ID}/with-timestamps?output_format=mp3_44100_128",
                data=json.dumps(body).encode(),
                headers={"xi-api-key": key, "Content-Type": "application/json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    data = json.load(r)
            except urllib.error.HTTPError as e:
                sys.exit(f"ElevenLabs synthesis failed for {scene} (HTTP {e.code}): {e.read()[:300]!r}")
            mp3.write_bytes(base64.b64decode(data["audio_base64"]))
            align.write_text(json.dumps(data["alignment"]))
            stamp.write_text(want)
            print(f"  synthesized {scene}")
        durations[scene] = duration(mp3)
    (build / "durations.json").write_text(json.dumps(durations, indent=2))


def words(alignment: dict) -> list[tuple[str, float, float]]:
    chars = alignment["characters"]
    starts = alignment["character_start_times_seconds"]
    ends = alignment["character_end_times_seconds"]
    out, cur, t0, t1 = [], "", 0.0, 0.0
    for c, s, e in zip(chars, starts, ends):
        if c.isspace():
            if cur:
                out.append((cur, t0, t1))
            cur = ""
            continue
        if not cur:
            t0 = s
        cur += c
        t1 = e
    if cur:
        out.append((cur, t0, t1))
    return out


def display(ws: list[tuple[str, float, float]]) -> list[tuple[str, float, float]]:
    out, i = [], 0
    while i < len(ws):
        for spoken, shown in DISPLAY:
            n = len(spoken.split())
            group = ws[i : i + n]
            text = " ".join(w[0] for w in group)
            if len(group) == n and text.rstrip(".,:;?!") == spoken:
                out.append((shown + text[len(spoken) :], group[0][1], group[-1][2]))
                i += n
                break
        else:
            out.append(ws[i])
            i += 1
    return out


def cues_for(ws: list[tuple[str, float, float]]) -> list[tuple[str, float, float]]:
    ws = display(ws)
    # Split at sentence/clause punctuation, then break long phrases into balanced lines (no one-word orphans).
    phrases, cur = [], []
    for w in ws:
        cur.append(w)
        if w[0][-1] in ".?!:;" or (w[0][-1] == "," and len(" ".join(x[0] for x in cur)) >= 18):
            phrases.append(cur)
            cur = []
    if cur:
        phrases.append(cur)
    cues = []
    for ph in phrases:
        n = -(-len(" ".join(x[0] for x in ph)) // MAX_CHARS)
        target = len(" ".join(x[0] for x in ph)) / n
        line = []
        for w in ph:
            line.append(w)
            if len(" ".join(x[0] for x in line)) >= target * 0.92 and w is not ph[-1]:
                cues.append(line)
                line = []
        if line:
            cues.append(line)
    return [(" ".join(x[0] for x in c), c[0][1], c[-1][2]) for c in cues]


def srt_time(t: float) -> str:
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def captions(build: Path, tsv: str, lead: float, tail: float) -> None:
    durations = json.loads((build / "durations.json").read_text())
    cues, offset = [], 0.0
    for scene, _ in scenes(tsv):
        align = json.loads((build / f"{scene}.align.json").read_text())
        for text, s, e in cues_for(words(align)):
            cues.append({"text": text, "start": round(offset + lead + s, 3), "end": round(offset + lead + e + 0.3, 3)})
        offset += durations[scene] + tail
    for a, b in zip(cues, cues[1:]):
        a["end"] = min(a["end"], b["start"] - 0.02)
    (build / "captions.json").write_text(json.dumps(cues, indent=2))
    srt = "\n".join(f"{i}\n{srt_time(c['start'])} --> {srt_time(c['end'])}\n{c['text']}\n" for i, c in enumerate(cues, 1))
    (build / "captions.srt").write_text(srt)
    print(f"  {len(cues)} captions")


if __name__ == "__main__":
    cmd, build, tsv = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
    build.mkdir(parents=True, exist_ok=True)
    if cmd == "synth":
        synth(build, tsv)
    else:
        captions(build, tsv, float(sys.argv[4]), float(sys.argv[5]))
