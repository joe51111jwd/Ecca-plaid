# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy"]
# ///
"""Finds when each title card and caption really appears in a recorded walkthrough, by looking at the picture.

    uv run scripts/voiceover/align.py --video docs/demo/passport-walkthrough.mp4 --timeline docs/demo/walkthrough-timeline.json [--write]

The recorder notes the time of every card and caption with its own clock, and the recorded video can start a
second or two later than that clock (once per browser window it opens). This reads the caption bar out of every
frame, lists each moment its text changes or a title card comes up, and matches those moments to the timeline in
order. With --write the timeline's times are replaced by the measured ones (chapter starts too); without it the
differences are only printed. A line that cannot be found keeps its place relative to the line before it.

The geometry is the recorder's: 1280x720, caption bar along the bottom (inside the phone picture for phone
chapters), title cards and the padding beside the phone in the same dark colour.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile

import numpy as np

FPS = 15  # frames looked at per second
TOP = 600  # the caption bar never reaches above this row
ROWS = 720 - TOP
CELL = 4  # one signature row per 4 picture rows
BAR = (33, 47)  # gray level of the caption bar's background
DARK = (22, 32)  # gray level of title cards and of the padding beside the phone
PHONE_X = 477  # a column just inside the phone picture
MIN_BAR_ROWS = 28
TEXT = 90  # brighter than this is lettering
STABLE = FPS // 3  # a caption counts once it has stood this many frames (the bar is redrawn when a page loads)


def read_frames(video: str, ffmpeg: str):
    graph = (
        f"[0:v]fps={FPS},format=gray,split=4[a][b][c][d];"
        f"[a]crop=32:{ROWS}:4:{TOP},scale=1:{ROWS}:flags=area[left];"
        f"[b]crop=8:{ROWS}:{PHONE_X}:{TOP},scale=1:{ROWS}:flags=area[phone];"
        f"[c]crop=1280:{ROWS}:0:{TOP},scale=320:{ROWS // CELL}:flags=area[strip];"
        f"[d]scale=160:90:flags=area[small]"
    )
    sizes = {"left": ROWS, "phone": ROWS, "strip": 320 * (ROWS // CELL), "small": 160 * 90}
    out = {}
    with tempfile.TemporaryDirectory() as tmp:
        cmd = [ffmpeg, "-v", "error", "-i", video, "-filter_complex", graph]
        for name in sizes:
            cmd += ["-map", f"[{name}]", "-f", "rawvideo", os.path.join(tmp, name)]
        subprocess.run(cmd, check=True)
        for name, size in sizes.items():
            out[name] = np.fromfile(os.path.join(tmp, name), dtype=np.uint8).reshape(-1, size)
    return out


def longest_run(flags) -> tuple[int, int]:
    """The longest stretch of true values, as (first, one past last)."""
    best = (0, 0)
    start = None
    for i, on in enumerate(list(flags) + [False]):
        if on and start is None:
            start = i
        elif not on and start is not None:
            if i - start > best[1] - best[0]:
                best = (start, i)
            start = None
    return best


def appearances(f):
    """[(ms, kind)] for every moment a new caption or a new title card comes on screen."""
    inside = lambda values, lo_hi: (values >= lo_hi[0]) & (values <= lo_hi[1])
    out = []
    shown = None  # (kind, signature) of the caption or card last counted
    pending = None  # (frame, kind, signature) of what is on screen now
    stable = 0
    for i in range(len(f["left"])):
        left, phone = f["left"][i], f["phone"][i]
        kind = None
        for column, ok in ((left, True), (phone, bool(inside(left, DARK).all()))):
            first, end = longest_run(inside(column, BAR))
            if ok and end - first >= MIN_BAR_ROWS:
                # Lettering inside the bar only: the page above it scrolls and must not count as a change.
                sig = f["strip"][i].reshape(ROWS // CELL, 320) > TEXT
                sig[: -(-first // CELL)] = False
                sig[end // CELL :] = False
                kind = "caption"
                break
        if kind is None and inside(left, DARK).all() and inside(phone, DARK).all():
            kind, sig = "card", f["small"][i] > TEXT
        if kind is None:
            pending, stable = None, 0
            continue
        same = lambda other: other is not None and other[0] == kind and int((other[1] != sig).sum()) < 30
        if pending is not None and same(pending[1:]):
            stable += 1
        else:
            pending, stable = (i, kind, sig), 1
        if stable == STABLE:
            if not same(shown):
                out.append((round(pending[0] * 1000 / FPS), kind))
            shown = (kind, pending[2])
    return out


def match(expected, found):
    """Pairs timeline entries [(ms, kind)] with what was seen [(ms, kind)], both in order: {entry index: seen index}.

    The recorder's clock runs a steady amount ahead of the picture within one browser window and jumps between
    windows, so the cost of a pairing is how much that amount changes from one pair to the next. An entry that
    was never seen and a sighting that is no entry (a caption redrawn mid-change) each cost a fixed amount.
    """
    MISSED, EXTRA, CAP = 3000.0, 800.0, 8000.0
    n, m = len(expected), len(found)
    best, back = {}, {}
    for i in range(n):
        for j in range(m):
            if expected[i][1] != found[j][1]:
                continue
            ahead = found[j][0] - expected[i][0]
            cost, prev = i * MISSED + j * EXTRA + 0.2 * min(abs(ahead), CAP), None
            for (i2, j2), c2 in best.items():
                if i2 < i and j2 < j:
                    c = c2 + (i - i2 - 1) * MISSED + (j - j2 - 1) * EXTRA + min(abs(ahead - (found[j2][0] - expected[i2][0])), CAP)
                    if c < cost:
                        cost, prev = c, (i2, j2)
            best[(i, j)], back[(i, j)] = cost, prev
    if not best:
        return {}
    at = min(best, key=lambda ij: best[ij] + (n - 1 - ij[0]) * MISSED + (m - 1 - ij[1]) * EXTRA)
    pairs = {}
    while at is not None:
        pairs[at[0]] = at[1]
        at = back[at]
    return pairs


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--video", required=True)
    p.add_argument("--timeline", required=True)
    p.add_argument("--ffmpeg", default="ffmpeg")
    p.add_argument("--write", action="store_true")
    a = p.parse_args()

    tl = json.load(open(a.timeline, encoding="utf-8"))
    seen = appearances(read_frames(a.video, a.ffmpeg))
    chapters = tl["chapters"]
    entries = tl["entries"]
    # Chapter starts: the title card nearest to each noted start.
    cards = [t for t, k in seen if k == "card"]
    starts = {}
    for c in chapters:
        near = min(cards, key=lambda t: abs(t - c["startMs"])) if cards else None
        starts[c["id"]] = near if near is not None and abs(near - c["startMs"]) < 3000 else c["startMs"]
    starts[chapters[0]["id"]] = min(starts[chapters[0]["id"]], chapters[0]["startMs"])
    failed = []
    order = [c["id"] for c in chapters]
    for n, cid in enumerate(order):
        lo = starts[cid]
        hi = starts[order[n + 1]] if n + 1 < len(order) else tl["totalMs"] + 1000
        mine = [e for e in entries if e["chapter"] == cid]
        found = [(t, k) for t, k in seen if lo - 100 <= t < hi - 100]
        old_start = next(c["startMs"] for c in chapters if c["id"] == cid)
        pairs = match([(old_start + e["atMs"], e["kind"]) for e in mine], found)
        ahead = 0
        moved = []
        for i, e in enumerate(mine):
            noted = old_start + e["atMs"]
            if i in pairs:
                ahead = found[pairs[i]][0] - noted
            moved.append(noted + ahead)
        shifts = [t - (old_start + e["atMs"]) for t, e in zip(moved, mine)]
        missed = [i for i in range(len(mine)) if i not in pairs]
        print(
            f"chapter {cid}: {len(pairs)} of {len(mine)} found in the picture ({len(found) - len(pairs)} extra sightings); "
            f"picture minus timeline, ms: {min(shifts)} to {max(shifts)}" + (f"; not found: {[mine[i]['lines'][0][:40] for i in missed]}" if missed else ""),
            file=sys.stderr,
        )
        failed += missed
        for t, e in zip(moved, mine):
            e["atMs"] = max(0, t - lo)
    for c in chapters:
        c["startMs"] = starts[c["id"]]
    if a.write:
        with open(a.timeline, "w", encoding="utf-8") as out:
            json.dump(tl, out, indent=1, ensure_ascii=False)
            out.write("\n")
    if failed:
        print(f"{len(failed)} line(s) were not found in the picture; they keep their place relative to the line before.", file=sys.stderr)


if __name__ == "__main__":
    main()
