"""Convert Blender film frames (RGBA PNG) to the WebP sequence the v5 page scrubs.

    python3 scripts/stipend-v5/frames.py SRC_DIR public/stipend/v5/phone [--quality 80] [--width 1600]

Frames already converted (and newer than their PNG) are skipped, so it can run while a render is in progress.
"""
import argparse
import os
import sys

from PIL import Image


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--quality", type=int, default=80)
    ap.add_argument("--width", type=int, default=0, help="resize to this width (keeps aspect); 0 = as rendered")
    a = ap.parse_args()
    os.makedirs(a.dst, exist_ok=True)
    done = total = 0
    for name in sorted(os.listdir(a.src)):
        if not name.endswith(".png"):
            continue
        src = os.path.join(a.src, name)
        dst = os.path.join(a.dst, name[:-4] + ".webp")
        if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(src):
            continue
        im = Image.open(src).convert("RGBA")
        if a.width and im.width != a.width:
            im = im.resize((a.width, round(im.height * a.width / im.width)), Image.LANCZOS)
        im.save(dst, "WEBP", quality=a.quality, alpha_quality=90, method=6)
        done += 1
        total += os.path.getsize(dst)
    print(f"converted {done} frames, {total / 1e6:.2f} MB", file=sys.stderr)


if __name__ == "__main__":
    main()
