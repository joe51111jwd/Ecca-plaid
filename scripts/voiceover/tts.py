# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["kokoro-onnx>=0.4", "soundfile", "numpy"]
# ///
"""Narration clips for the walkthrough video, made with Kokoro: an open-source voice model (Apache-2.0) that runs on
the CPU and needs no account. scripts/voiceover.ts calls this; run it on its own to debug a line:

    uv run scripts/voiceover/tts.py --items items.json --out clips/ [--voice am_michael] [--speed 1.08]
    uv run scripts/voiceover/tts.py --phonemes "A 2025 W-2, synthetic."

items.json is [{"id": "...", "text": "..."}]. Each clip is written to <out>/<id>.wav (24 kHz, mono, 16-bit) unless it
is already there. The model (about 350 MB) is downloaded once into --models and checked against a known hash.
"""
import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

SOURCE = "https://huggingface.co/fastrtc/kokoro-onnx/resolve/main/"
FILES = {
    "kokoro-v1.0.onnx": "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def ensure_models(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for name, expected in FILES.items():
        path = directory / name
        if not path.exists():
            print(f"Downloading {name} ...", file=sys.stderr)
            urllib.request.urlretrieve(SOURCE + name, path)
        if sha256(path) != expected:
            raise SystemExit(f"{path} does not match the expected hash; delete it and run again.")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--items")
    p.add_argument("--out")
    p.add_argument("--phonemes")
    p.add_argument("--voice", default="am_michael")
    p.add_argument("--speed", type=float, default=1.08)
    p.add_argument("--models", default=str(Path.home() / ".cache" / "passport-voiceover"))
    a = p.parse_args()

    models = Path(a.models)
    ensure_models(models)
    from kokoro_onnx import Kokoro
    import soundfile as sf

    kokoro = Kokoro(str(models / "kokoro-v1.0.onnx"), str(models / "voices-v1.0.bin"))
    if a.phonemes is not None:
        for line in a.phonemes.split("\n"):
            print(f"{line}\n    {kokoro.tokenizer.phonemize(line, 'en-us')}")
        return
    if not a.items or not a.out:
        raise SystemExit("Give --items and --out, or --phonemes.")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    items = json.loads(Path(a.items).read_text(encoding="utf-8"))
    made = 0
    for item in items:
        target = out / f"{item['id']}.wav"
        if target.exists():
            continue
        samples, rate = kokoro.create(item["text"], voice=a.voice, speed=a.speed, lang="en-us")
        if rate != 24000:
            raise SystemExit(f"Unexpected sample rate {rate}")
        partial = target.with_suffix(".part.wav")
        sf.write(partial, samples, rate, subtype="PCM_16")
        partial.rename(target)
        made += 1
    print(f"{made} clip(s) made, {len(items) - made} already there", file=sys.stderr)


if __name__ == "__main__":
    main()
