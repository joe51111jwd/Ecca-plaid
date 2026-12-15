#!/usr/bin/env python3
"""
Build the glyph data for the Stipend v5 hero: the "Free money." font cycle and the final face.

    python3 scripts/stipend-v5/build-hero-data.py            # writes _hero/hero-data.ts and _hero/hero-finals.ts
    python3 scripts/stipend-v5/build-hero-data.py --sheet out.html   # also a contact sheet of every variant

Needs: fonttools, brotli, uharfbuzz, skia-pathops, numpy, pillow (pip install ...), curl, and network access to
fonts.googleapis.com / fonts.gstatic.com. Downloads are cached in node_modules/.cache/stipend-v5-fonts.

What it does
  * Fetches each family in hero_fonts.py from the Google Fonts css2 API with &text=Free money., which returns a
    TrueType subset of a few KB, and refuses any file whose name table does not carry the OFL or Apache licence.
  * Shapes "Free money." with HarfBuzz (kerning, ligatures, contextual forms) and draws the outlines with fontTools.
  * Normalises every variant to one frame: the one-line ink width is TARGET_W units (capped so very condensed faces
    do not grow taller than CAP_MAX x the reference face's cap height), centred on x = 0, baseline on y = 0, y down.
  * Builds the abstract letterings: geometry transforms (stretch, squeeze, jumbled, wave, ransom), and coarse
    bitmaps of the words that the runtime draws as LED dots, pixels, halftone and so on.
  * Writes everything as one TypeScript module of compact relative SVG path strings (integer units).

The end fonts (FINAL_FACES in hero_fonts.py: Instrument Serif italic by default, Bodoni Moda italic and capitals,
Fraunces, Archivo Expanded, Anton) are set from their self-hosted @fontsource packages (SIL OFL) at natural
proportions: shaped by HarfBuzz at the entry's variation axes (as a browser would set them), overlaps removed so an
outline stroke never draws inside a letter, each phrase one line TARGET_W wide, written with one decimal. The default
goes into hero-data.ts (FINAL_FREE / FINAL_EVERYONE); the others into hero-finals.ts, which the runtime loads only when
one is chosen. The cycle keeps its own scale: every variant is sized against Schibsted Grotesk 900 (the page's text
face, from its @fontsource-variable package), so swapping the end font never changes the cycle; CYCLE_REF carries that
reference to the runtime layout.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import quote

import numpy as np
import pathops
import uharfbuzz as hb
from fontTools.misc.bezierTools import calcCubicBounds, calcQuadraticBounds
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
from hero_fonts import FINAL_FACES, FONTS  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "node_modules" / ".cache" / "stipend-v5-fonts"
OUT = ROOT / "src" / "app" / "stipend" / "v5" / "_hero" / "hero-data.ts"
OUT_FINALS = OUT.with_name("hero-finals.ts")
REF_WOFF2 = ROOT / "node_modules" / "@fontsource-variable" / "schibsted-grotesk" / "files" / "schibsted-grotesk-latin-wght-normal.woff2"

TEXT = "Free money."
TEXT_B = "For everyone."
TARGET_W = 2000.0  # one-line ink width of every variant, in data units
CAP_MAX = 1.6  # a variant's cap height may be at most this many times the reference face's
REF_TRACKING = -0.035  # em: the reference face as the page sets it
# Solid, legible faces for the "ransom note" letterings (one letter from each)
RANSOM_POOL = [
    "playfair-black-italic", "abril-fatface", "bodoni-moda", "gloock", "fraunces-soft", "gravitas-one", "alfa-slab-one",
    "ultra", "bevan", "archivo-black", "anton", "bebas-neue", "syne-extrabold", "unbounded-black", "league-gothic",
    "archivo-expanded-black", "orbitron-black", "bungee", "shrikhand", "bagel-fat-one", "unifraktur-maguntia",
    "pirata-one", "grenze-gotisch-black", "pacifico", "space-mono-bold", "martian-mono-black", "black-ops-one",
    "fredoka-bold", "pixelify-sans-bold", "silkscreen", "cinzel-decorative", "monofett",
]

Contour = list[tuple]  # [("M", p), ("L", p), ("Q", c, p), ("C", c1, c2, p), ("Z",)]


# --------------------------------------------------------------------------------------------------------------
# Fetching


def fetch_font(spec: str, text: str = TEXT) -> Path:
    """Download (or reuse) the css2 subset of one family instance for `text`."""
    CACHE.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha1(f"{spec}|{text}".encode()).hexdigest()[:16]
    dest = CACHE / f"{key}.ttf"
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    url = "https://fonts.googleapis.com/css2?family=" + quote(spec.replace(" ", "+"), safe=":,@;+.") + "&text=" + quote(text)
    css = subprocess.run(["curl", "-sSfL", "-A", "curl/8", url], capture_output=True, text=True, check=True).stdout
    m = re.search(r"src:\s*url\(([^)]+)\)", css)
    if not m:
        raise RuntimeError(f"no font url for {spec}")
    subprocess.run(["curl", "-sSfL", "-A", "curl/8", "-o", str(dest), m.group(1)], check=True)
    return dest


def licence_of(font: TTFont) -> str | None:
    text = " ".join(str(r) for r in font["name"].names if r.nameID in (0, 13, 14)).lower()
    if "openfontlicense" in text or "scripts.sil.org/ofl" in text or "open font license" in text:
        return "OFL-1.1"
    if "apache" in text:
        return "Apache-2.0"
    return None


# --------------------------------------------------------------------------------------------------------------
# Outlines


class Recorder(BasePen):
    """Records outlines as absolute contours, through an affine transform (a, b, c, d, e, f)."""

    def __init__(self, glyphset=None, transform=(1, 0, 0, 1, 0, 0)):
        super().__init__(glyphset)
        self.contours: list[Contour] = []
        self.t = transform

    def _x(self, p):
        a, b, c, d, e, f = self.t
        return (a * p[0] + c * p[1] + e, b * p[0] + d * p[1] + f)

    def _moveTo(self, p):
        self.contours.append([("M", self._x(p))])

    def _lineTo(self, p):
        self.contours[-1].append(("L", self._x(p)))

    def _qCurveToOne(self, c, p):
        self.contours[-1].append(("Q", self._x(c), self._x(p)))

    def _curveToOne(self, c1, c2, p):
        self.contours[-1].append(("C", self._x(c1), self._x(c2), self._x(p)))

    def _closePath(self):
        self.contours[-1].append(("Z",))

    def _endPath(self):
        self.contours[-1].append(("Z",))


def transform_contours(contours: list[Contour], fn) -> list[Contour]:
    out = []
    for c in contours:
        out.append([(seg[0], *[fn(p) for p in seg[1:]]) for seg in c])
    return out


def bounds(contours: list[Contour]):
    xs0, ys0, xs1, ys1 = [], [], [], []
    for c in contours:
        cur = None
        for seg in c:
            if seg[0] == "M" or seg[0] == "L":
                p = seg[1]
                xs0.append(p[0]); xs1.append(p[0]); ys0.append(p[1]); ys1.append(p[1])
                cur = p
            elif seg[0] == "Q":
                b = calcQuadraticBounds(cur, seg[1], seg[2])
                xs0.append(b[0]); ys0.append(b[1]); xs1.append(b[2]); ys1.append(b[3])
                cur = seg[2]
            elif seg[0] == "C":
                b = calcCubicBounds(cur, seg[1], seg[2], seg[3])
                xs0.append(b[0]); ys0.append(b[1]); xs1.append(b[2]); ys1.append(b[3])
                cur = seg[3]
    if not xs0:
        return (0.0, 0.0, 0.0, 0.0)
    return (min(xs0), min(ys0), max(xs1), max(ys1))


def to_pathops(contours: list[Contour]) -> pathops.Path:
    path = pathops.Path()
    for c in contours:
        for seg in c:
            k = seg[0]
            if k == "M":
                path.moveTo(*seg[1])
            elif k == "L":
                path.lineTo(*seg[1])
            elif k == "Q":
                path.quadTo(*seg[1], *seg[2])
            elif k == "C":
                path.cubicTo(*seg[1], *seg[2], *seg[3])
            elif k == "Z":
                path.close()
    return path


def from_pathops(path: pathops.Path) -> list[Contour]:
    rec = Recorder()
    path.draw(rec)
    return [c for c in rec.contours if len(c) > 2]


def simplify(contours: list[Contour]) -> list[Contour]:
    p = to_pathops(contours)
    p.simplify(fix_winding=True)
    return from_pathops(p)


def flatten(contours: list[Contour], step: float = 4.0) -> list[list[tuple[float, float]]]:
    """Polygons for rasterising; curves are sampled every ~`step` units."""
    polys = []
    for c in contours:
        pts: list[tuple[float, float]] = []
        cur = None
        for seg in c:
            k = seg[0]
            if k == "M" or k == "L":
                cur = seg[1]
                pts.append(cur)
            elif k == "Q":
                c1, p = seg[1], seg[2]
                n = max(2, int(math.dist(cur, c1) + math.dist(c1, p)) // int(step) + 1)
                for i in range(1, n + 1):
                    t = i / n
                    mt = 1 - t
                    pts.append((mt * mt * cur[0] + 2 * mt * t * c1[0] + t * t * p[0], mt * mt * cur[1] + 2 * mt * t * c1[1] + t * t * p[1]))
                cur = p
            elif k == "C":
                c1, c2, p = seg[1], seg[2], seg[3]
                n = max(2, int(math.dist(cur, c1) + math.dist(c1, c2) + math.dist(c2, p)) // int(step) + 1)
                for i in range(1, n + 1):
                    t = i / n
                    mt = 1 - t
                    pts.append((
                        mt**3 * cur[0] + 3 * mt * mt * t * c1[0] + 3 * mt * t * t * c2[0] + t**3 * p[0],
                        mt**3 * cur[1] + 3 * mt * mt * t * c1[1] + 3 * mt * t * t * c2[1] + t**3 * p[1],
                    ))
                cur = p
        if len(pts) > 2:
            polys.append(pts)
    return polys


# --------------------------------------------------------------------------------------------------------------
# Compact SVG path serialisation (relative commands on an integer grid, so rounding never drifts)


def fmt(q: int, dec: int) -> str:
    if dec == 0:
        return str(q)
    s = f"{q / 10**dec:.{dec}f}".rstrip("0").rstrip(".")
    if s.startswith("0."):
        s = s[1:]
    elif s.startswith("-0."):
        s = "-" + s[2:]
    return "0" if s in ("", "-0", "-") else s


def nums(values: list[int], dec: int) -> str:
    out = ""
    for v in values:
        s = fmt(v, dec)
        if out and not s.startswith("-") and not (s.startswith(".") and "." in re.split(r"[ \-]", out)[-1]):
            out += " "
        out += s
    return out


def to_svg(contours: list[Contour], dec: int = 0, tol: int = 1) -> str:
    k = 10**dec
    q = lambda p: (int(round(p[0] * k)), int(round(p[1] * k)))  # noqa: E731
    out: list[str] = []
    cur = (0, 0)
    start = (0, 0)
    last = ""
    ctrl: tuple[int, int] | None = None

    def emit(cmd: str, values: list[int]):
        nonlocal last
        body = nums(values, dec)
        if cmd == last and cmd not in "mz":
            out.append((" " if not body.startswith("-") else "") + body)
        else:
            out.append(cmd + body)
        last = cmd

    for c in contours:
        for seg in c:
            kind = seg[0]
            if kind == "M":
                p = q(seg[1])
                emit("m", [p[0] - cur[0], p[1] - cur[1]])
                cur = start = p
                last = "l"  # implicit lineto after moveto
            elif kind == "L":
                p = q(seg[1])
                dx, dy = p[0] - cur[0], p[1] - cur[1]
                if dx == 0 and dy == 0:
                    continue
                if dy == 0:
                    emit("h", [dx])
                elif dx == 0:
                    emit("v", [dy])
                else:
                    emit("l", [dx, dy])
                cur = p
            elif kind == "Q":
                c1, p = q(seg[1]), q(seg[2])
                if p == cur and c1 == cur:
                    continue
                # TrueType runs of off-curve points imply on-curve midpoints, so the next control point is
                # (almost exactly) the reflection of the previous one: use "t" when the reflection the browser
                # will compute lands within `tol` grid steps of the real control point.
                if last in "qt" and ctrl is not None:
                    r = (2 * cur[0] - ctrl[0], 2 * cur[1] - ctrl[1])
                    if abs(r[0] - c1[0]) <= tol and abs(r[1] - c1[1]) <= tol:
                        emit("t", [p[0] - cur[0], p[1] - cur[1]])
                        ctrl, cur = r, p
                        continue
                emit("q", [c1[0] - cur[0], c1[1] - cur[1], p[0] - cur[0], p[1] - cur[1]])
                ctrl, cur = c1, p
            elif kind == "C":
                c1, c2, p = q(seg[1]), q(seg[2]), q(seg[3])
                emit("c", [c1[0] - cur[0], c1[1] - cur[1], c2[0] - cur[0], c2[1] - cur[1], p[0] - cur[0], p[1] - cur[1]])
                cur = p
            elif kind == "Z":
                out.append("z")
                last = "z"
                cur = start
    return "".join(out)


# --------------------------------------------------------------------------------------------------------------
# Shaping


@dataclass
class Shaped:
    """A string set in one font: the two words' outlines in font units (y up), and metrics."""

    a: list[Contour]
    b: list[Contour]
    cap: float  # cap height (top of the first glyph, "F")
    upm: int
    glyphs: list[tuple[str, float, float, int]] = field(default_factory=list)  # (name, x, y, cluster)
    font: TTFont | None = None


def shape(
    path: Path | bytes,
    text: str = TEXT,
    tracking_em: float = 0.0,
    features: dict | None = None,
    pairs: dict[str, float] | None = None,
) -> Shaped:
    data = path if isinstance(path, bytes) else path.read_bytes()
    face = hb.Face(data)
    hbfont = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(hbfont, buf, features or {"kern": True, "liga": True, "calt": True})
    import io

    font = TTFont(io.BytesIO(data))
    upm = font["head"].unitsPerEm
    gs = font.getGlyphSet()
    order = font.getGlyphOrder()
    track = tracking_em * upm
    split = text.index(" ") + 1 if " " in text else len(text)  # clusters from here on belong to the second word
    x = 0.0
    a: list[Contour] = []
    b: list[Contour] = []
    glyphs = []
    n = len(buf.glyph_infos)
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        name = order[info.codepoint]
        gx, gy = x + pos.x_offset, pos.y_offset
        rec = Recorder(gs, (1, 0, 0, 1, gx, gy))
        gs[name].draw(rec)
        (a if info.cluster < split else b).extend(rec.contours)
        glyphs.append((name, gx, gy, info.cluster))
        x += pos.x_advance + (track if i < n - 1 else 0)
        if pairs and i < n - 1:
            nxt = buf.glyph_infos[i + 1].cluster
            x += pairs.get(text[info.cluster] + text[nxt], 0.0) * upm
    # cap height: top of the first glyph ("F")
    rec = Recorder(gs)
    gs[glyphs[0][0]].draw(rec)
    cap = bounds(rec.contours)[3] if rec.contours else upm * 0.7
    return Shaped(a=a, b=b, cap=cap, upm=upm, glyphs=glyphs, font=font)


# --------------------------------------------------------------------------------------------------------------
# Normalisation into the shared frame


@dataclass
class Geo:
    a: list[Contour]
    b: list[Contour]
    cap: float  # cap height in data units (positive; baseline is y = 0, caps reach y = -cap)

    def box(self, which: str):
        return bounds(self.a if which == "a" else self.b)


def normalise(sh: Shaped, cap_ref: float | None, xform=None, target_w: float = TARGET_W, cap_max: float = CAP_MAX) -> Geo:
    """Scale/flip/centre a shaped string into the shared frame. `xform` is an optional (sx, sy) pre-scale."""
    sx, sy = xform or (1.0, 1.0)
    a = transform_contours(sh.a, lambda p: (p[0] * sx, p[1] * sy))
    b = transform_contours(sh.b, lambda p: (p[0] * sx, p[1] * sy))
    x0, _, x1, _ = bounds(a + b)
    cap = sh.cap * sy
    s = target_w / (x1 - x0)
    if cap_ref is not None:
        s = min(s, cap_ref * cap_max / cap)
    cx = (x0 + x1) / 2
    fn = lambda p: ((p[0] - cx) * s, -p[1] * s)  # noqa: E731
    return Geo(a=transform_contours(a, fn), b=transform_contours(b, fn), cap=cap * s)


def geo_record(g: Geo, dec: int = 0) -> list:
    ax0, ay0, ax1, ay1 = g.box("a")
    bx0, by0, bx1, by1 = g.box("b")
    r = (lambda v: round(v, 1)) if dec else (lambda v: int(round(v)))
    tol = 0 if dec else 1
    return [to_svg(g.a, dec, tol), to_svg(g.b, dec, tol), r(ax0), r(ay0), r(ax1), r(ay1), r(bx0), r(by0), r(bx1), r(by1), r(g.cap)]


# --------------------------------------------------------------------------------------------------------------
# Bitmaps (for LED, pixel, halftone ... letterings drawn at runtime)


def rasterise(contours: list[Contour], x0: float, y0: float, w: int, h: int, scale: float) -> np.ndarray:
    """Even-odd raster of (overlap-free) contours; pixel (i, j) covers data units x0 + i/scale ..."""
    acc = np.zeros((h, w), dtype=bool)
    for poly in flatten(simplify(contours), step=2.0):
        img = Image.new("L", (w, h), 0)
        ImageDraw.Draw(img).polygon([((x - x0) * scale, (y - y0) * scale) for x, y in poly], fill=1)
        acc ^= np.asarray(img, dtype=bool)
    return acc


def bitmap(g: Geo, cell: float, levels: int = 1, sub: int = 8):
    """Coverage of each word on a grid of `cell` units anchored at (0, 0). levels=1 -> bits, else 0..levels."""
    words = []
    for which in ("a", "b"):
        x0, y0, x1, y1 = g.box(which)
        gx0, gy0 = math.floor(x0 / cell), math.floor(y0 / cell)
        cols, rows = math.ceil(x1 / cell) - gx0, math.ceil(y1 / cell) - gy0
        m = rasterise(g.a if which == "a" else g.b, gx0 * cell, gy0 * cell, cols * sub, rows * sub, sub / cell)
        cov = m.reshape(rows, sub, cols, sub).mean(axis=(1, 3))
        if levels == 1:
            bits = cov >= 0.5
            # trim empty border rows/cols
            data = "".join("1" if v else "0" for v in bits.flatten())
            packed = "".join(f"{int(data[i:i + 4].ljust(4, '0'), 2):x}" for i in range(0, len(data), 4))
        else:
            lv = np.clip(np.round(cov * levels), 0, levels).astype(int)
            packed = "".join(str(v) for v in lv.flatten())
        words.append([gx0, gy0, cols, rows, packed])
    return words


# --------------------------------------------------------------------------------------------------------------
# Abstract geometry transforms


def per_glyph(sh: Shaped, gs, fn) -> Shaped:
    """Redraw a shaped string glyph by glyph, passing each glyph's contours (font units) through fn(i, contours, box)."""
    a: list[Contour] = []
    b: list[Contour] = []
    for i, (name, gx, gy, cluster) in enumerate(sh.glyphs):
        rec = Recorder(gs, (1, 0, 0, 1, gx, gy))
        gs[name].draw(rec)
        if not rec.contours:
            continue
        cs = fn(i, rec.contours, bounds(rec.contours))
        (a if cluster < TEXT.index(" ") + 1 else b).extend(cs)
    return Shaped(a=a, b=b, cap=sh.cap, upm=sh.upm, glyphs=sh.glyphs, font=sh.font)


def rotate_about(contours, cx, cy, ang):
    ca, sa = math.cos(ang), math.sin(ang)
    return transform_contours(contours, lambda p: (cx + (p[0] - cx) * ca - (p[1] - cy) * sa, cy + (p[0] - cx) * sa + (p[1] - cy) * ca))


def ransom(paths: list[Path], seed: int) -> Shaped:
    """Each letter from a different face, matched on cap height, set on one baseline."""
    rnd = random.Random(seed)
    a: list[Contour] = []
    b: list[Contour] = []
    x = 0.0
    cap_ref = 700.0
    picks = rnd.sample(paths, len(TEXT))
    for i, ch in enumerate(TEXT):
        if ch == " ":
            x += 230
            continue
        sh = shape(picks[i], ch)
        s = cap_ref / max(1.0, shape(picks[i], "F").cap)
        cs = transform_contours(sh.a, lambda p, s=s: (p[0] * s, p[1] * s))
        if not cs:
            continue
        # even spacing by ink, not by each face's advance
        bx = bounds(cs)
        dx = x - bx[0] + (0 if i == 0 else 30)
        cs = transform_contours(cs, lambda p, dx=dx: (p[0] + dx, p[1]))
        (a if i < TEXT.index(" ") + 1 else b).extend(cs)
        x = bx[2] + dx
    return Shaped(a=a, b=b, cap=cap_ref, upm=1000)


# --------------------------------------------------------------------------------------------------------------
# Wireframe: outline points and handles


def wire_markers(contours: list[Contour], size: float = 9.0) -> tuple[str, str]:
    """(handles, points): control-polygon lines and small squares on every on-curve point."""
    handles: list[Contour] = []
    pts: list[Contour] = []
    h = size / 2
    for c in contours:
        cur = None
        for seg in c:
            k = seg[0]
            if k in ("M", "L"):
                cur = seg[1]
            elif k == "Q":
                handles.append([("M", cur), ("L", seg[1]), ("L", seg[2])])
                cur = seg[2]
            elif k == "C":
                handles.append([("M", cur), ("L", seg[1])])
                handles.append([("M", seg[2]), ("L", seg[3])])
                cur = seg[3]
            else:
                continue
            x, y = cur
            pts.append([("M", (x - h, y - h)), ("L", (x + h, y - h)), ("L", (x + h, y + h)), ("L", (x - h, y + h)), ("Z",)])
    return to_svg(handles), to_svg(pts)


# --------------------------------------------------------------------------------------------------------------
# End fonts


def sfnt_bytes(path: Path) -> bytes:
    """A woff/woff2 file as plain sfnt bytes (HarfBuzz reads sfnt only)."""
    import io

    f = TTFont(str(path))
    f.flavor = None
    out = io.BytesIO()
    f.save(out)
    return out.getvalue()


def shape_final(data: bytes, axes: dict[str, float], text: str, tracking_em: float) -> Shaped:
    """`text` set in a (variable) font at `axes`, the way a browser sets it: HarfBuzz shapes and draws at the variation
    location (so feature variations such as Fraunces' WONK swaps apply), with kerning and ligatures, plus tracking."""
    face = hb.Face(data)
    font = hb.Font(face)
    if axes:
        font.set_variations(axes)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": True, "calt": True})
    upm = face.upem
    split = text.index(" ") + 1
    a: list[Contour] = []
    b: list[Contour] = []
    x = 0.0
    n = len(buf.glyph_infos)
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        rec = Recorder(None, (1, 0, 0, 1, x + pos.x_offset, pos.y_offset))
        font.draw_glyph_with_pen(info.codepoint, rec)
        (a if info.cluster < split else b).extend(rec.contours)
        x += pos.x_advance + (tracking_em * upm if i < n - 1 else 0)
    rec = Recorder()
    font.draw_glyph_with_pen(buf.glyph_infos[0].codepoint, rec)  # cap height: top of the "F"
    cap = bounds(rec.contours)[3] if rec.contours else upm * 0.7
    # one outline per word: overlapping glyphs (italic swashes, tight tracking) merge, so a stroke never crosses a letter
    return Shaped(a=simplify(a), b=simplify(b), cap=cap, upm=upm)


def build_finals() -> tuple[dict[str, list], dict[str, str]]:
    """{id: [geometry of "Free money.", geometry of "For everyone."]} for every end font, and their licences."""
    finals: dict[str, list] = {}
    licences: dict[str, str] = {}
    for fid, family, rel, axes, caps, tracking in FINAL_FACES:
        data = sfnt_bytes(ROOT / "node_modules" / rel)
        import io

        lic = licence_of(TTFont(io.BytesIO(data)))
        if lic is None:
            raise SystemExit(f"end font {fid}: licence not OFL/Apache")
        licences[family] = lic
        pair = []
        for text in (TEXT, TEXT_B):
            t = text.upper() if caps else text
            pair.append(geo_record(normalise(shape_final(data, axes, t, tracking), None), 1))
        finals[fid] = pair
        free, every = pair
        print(f"end font {fid:17} cap {free[10]:6.1f} / {every[10]:6.1f}  ink {free[5] - free[3]:6.1f} tall", file=sys.stderr)
    return finals, licences


# --------------------------------------------------------------------------------------------------------------
# Main


def instance_bytes(path: Path, axes: dict[str, float]) -> bytes:
    import io

    f = TTFont(str(path))
    inst = instancer.instantiateVariableFont(f, axes)
    inst.flavor = None
    out = io.BytesIO()
    inst.save(out)
    return out.getvalue()


def stack_cap(g: Geo) -> float:
    """Cap height of a geometry in the runtime's two-line frame (widest word TARGET_W wide; see layout.ts)."""
    ax0, _, ax1, _ = g.box("a")
    bx0, _, bx1, _ = g.box("b")
    return g.cap * TARGET_W / max(ax1 - ax0, bx1 - bx0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sheet", help="write an HTML contact sheet of every variant to this path")
    ap.add_argument("--only", help="comma-separated keys to include (debug)")
    args = ap.parse_args()

    finals, final_licences = build_finals()
    # the cycle's scale: the page's text face, as the hero first set it
    ref_free = normalise(shape(instance_bytes(REF_WOFF2, {"wght": 900}), TEXT, REF_TRACKING, pairs={"ry": 0.03}), None)
    cap_ref = ref_free.cap

    geometry: list[list] = []
    variants: list[list] = []  # [kind, geometry index, label, category]
    bitmaps: list[list] = []
    extras: dict[str, list] = {}
    licences: dict[str, str] = {}
    paths_by_key: dict[str, Path] = {}

    def add_geo(g: Geo) -> int:
        geometry.append(geo_record(g))
        return len(geometry) - 1

    only = set(args.only.split(",")) if args.only else None
    for key, spec, cat in FONTS:
        if only and key not in only:
            continue
        try:
            p = fetch_font(spec)
            sh = shape(p)
        except Exception as e:  # noqa: BLE001
            print(f"skip {key}: {e}", file=sys.stderr)
            continue
        lic = licence_of(sh.font)
        if lic is None:
            print(f"skip {key}: licence not OFL/Apache", file=sys.stderr)
            continue
        if not sh.a or not sh.b:
            print(f"skip {key}: empty outlines", file=sys.stderr)
            continue
        licences[spec.split(":")[0]] = lic
        paths_by_key[key] = p
        g = normalise(sh, cap_ref)
        variants.append(["fill", add_geo(g), spec.split(":")[0], cat, key])

    base = lambda k: paths_by_key.get(k)  # noqa: E731

    def geo_of(k: str, xform=None, cap_max: float = CAP_MAX) -> Geo | None:
        p = base(k)
        return normalise(shape(p), cap_ref, xform, cap_max=cap_max) if p else None

    def ref_of(k: str) -> int | None:
        for v in variants:
            if v[4] == k:
                return v[1]
        return None

    # ---- abstract letterings ------------------------------------------------------------------------------
    # Runtime-styled reuse of real outlines (no extra path data): kind -> base face
    for kind, k in [
        ("line", "fraunces-soft"),
        ("dots", "archivo-black"),
        ("double", "alfa-slab-one"),
        ("rings", "bagel-fat-one"),
        ("extrude", "archivo-black"),
        ("echo", "anton"),
        ("stripes", "ultra"),
        ("vstripes", "abril-fatface"),
        ("hatch", "playfair-black-italic"),
        ("cut", "archivo-expanded-black"),
        ("slice", "gravitas-one"),
        ("shadow", "shrikhand"),
        ("scan", "unbounded-black"),
    ]:
        r = ref_of(k)
        if r is not None:
            variants.append([kind, r, f"{kind} / {k}", "abstract", f"{kind}-{k}"])

    # Geometry transforms
    g = geo_of("archivo-black", (1.0, 0.26))
    if g:
        variants.append(["fill", add_geo(g), "stretched flat", "abstract", "flat"])
    g = geo_of("archivo-expanded-black", (0.16, 1.0), cap_max=2.6)
    if g:
        variants.append(["fill", add_geo(g), "squeezed tall", "abstract", "tall"])
    if base("syne-extrabold"):
        sh = shape(base("syne-extrabold"))
        rnd = random.Random(7)
        jumbled = per_glyph(sh, sh.font.getGlyphSet(), lambda i, cs, bx: rotate_about(cs, (bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2, rnd.uniform(-0.38, 0.38)))
        variants.append(["fill", add_geo(normalise(jumbled, cap_ref)), "jumbled", "abstract", "jumbled"])
    if base("fraunces-soft"):
        sh = shape(base("fraunces-soft"))
        n = len(sh.glyphs)

        def wave(i, cs, bx):
            t = i / max(1, n - 1)
            dy = math.sin(t * math.pi * 2.0) * sh.cap * 0.22
            ang = math.cos(t * math.pi * 2.0) * 0.28
            cs = rotate_about(cs, (bx[0] + bx[2]) / 2, 0, -ang)
            return transform_contours(cs, lambda p: (p[0], p[1] + dy))

        variants.append(["fill", add_geo(normalise(per_glyph(sh, sh.font.getGlyphSet(), wave), cap_ref)), "wave", "abstract", "wave"])
    if base("bebas-neue"):
        sh = shape(base("bebas-neue"))
        n = len(sh.glyphs)

        def grow(i, cs, bx):
            s = 0.45 + 0.9 * (i / max(1, n - 1))
            return transform_contours(cs, lambda p: (bx[0] + (p[0] - bx[0]), p[1] * s))

        variants.append(["fill", add_geo(normalise(per_glyph(sh, sh.font.getGlyphSet(), grow), cap_ref)), "crescendo", "abstract", "crescendo"])
    pool = [paths_by_key[k] for k in RANSOM_POOL if k in paths_by_key]
    for seed in (3, 11):
        if len(pool) >= len(TEXT):
            variants.append(["fill", add_geo(normalise(ransom(pool, seed), cap_ref)), "ransom", "abstract", f"ransom-{seed}"])

    # Wireframe of a serif's outline
    r = ref_of("playfair-black-italic")
    if r is not None:
        g = geo_of("playfair-black-italic")
        extras["wire"] = [*wire_markers(g.a), *wire_markers(g.b)]
        variants.append(["wire", r, "wireframe", "abstract", "wire"])

    # Bitmaps drawn at runtime
    for kind, k, rows_per_cap, levels in [
        ("led", "final", 9, 1),
        ("pixel", "archivo-black", 6, 1),
        ("tone", "abril-fatface", 16, 6),
        ("squares", "unbounded-black", 12, 6),
        ("plus", "space-grotesk-light", 0, 1),
        ("bars", "anton", 18, 1),
        ("rows", "bodoni-moda", 22, 1),
        ("hollow", "orbitron-black", 8, 1),
    ]:
        g = ref_free if k == "final" else geo_of(k)
        if g is None:
            continue
        rpc = rows_per_cap or 10
        cell = round(g.cap / rpc, 1)
        bm = bitmap(g, cell, levels)
        bitmaps.append([cell, levels, bm[0], bm[1], round(g.cap)])
        variants.append([kind, len(bitmaps) - 1, f"{kind} / {k}", "abstract", f"{kind}-{k}"])

    data = {
        "geometry": geometry,
        "bitmaps": bitmaps,
        "variants": [[v[0], v[1], v[2]] for v in variants],
        "keys": [v[4] for v in variants],
        "finals": finals,
        "ref": [round(cap_ref, 1), round(stack_cap(ref_free), 1)],
        "wire": extras.get("wire"),
        "licences": {**licences, **final_licences},
    }
    write_ts(data)
    if args.sheet:
        write_sheet(data, Path(args.sheet))
    n_real = sum(1 for v in variants if v[3] != "abstract")
    print(f"{len(variants)} variants ({n_real} typefaces, {len(variants) - n_real} abstract); {OUT.stat().st_size / 1024:.0f} KB", file=sys.stderr)
    print(f"alternate end fonts: {OUT_FINALS.stat().st_size / 1024:.0f} KB (loaded on demand)", file=sys.stderr)


def write_ts(data: dict):
    OUT.parent.mkdir(parents=True, exist_ok=True)
    j = lambda v: json.dumps(v, separators=(",", ":"))  # noqa: E731
    default_id = FINAL_FACES[0][0]
    default_label = f"{FINAL_FACES[0][1]}{' capitals' if FINAL_FACES[0][4] else ''}"
    lines = [
        "// Generated by scripts/stipend-v5/build-hero-data.py. Do not edit by hand.",
        "// Glyph outlines of \"Free money.\" in many typefaces (SIL OFL / Apache, via Google Fonts), normalised to one",
        f"// frame: one-line ink width {TARGET_W:.0f} units centred on x = 0, baseline y = 0, y down. Paths are relative SVG.",
        "",
        "/** [path of \"Free\", path of \"money.\", ...ink box of each word (x0, y0, x1, y1), cap height]. */",
        "export type Geometry = readonly [string, string, number, number, number, number, number, number, number, number, number];",
        "/** A word on a grid: [first column, first row, columns, rows, cells (hex bits, or one digit per cell)]. */",
        "export type Grid = readonly [number, number, number, number, string];",
        "/** [cell size, levels (1 = on/off), grid of \"Free\", grid of \"money.\", cap height]. */",
        "export type Bitmap = readonly [number, number, Grid, Grid, number];",
        "/** [how to draw it, index into GEOMETRY (or BITMAPS for bitmap kinds), label]. */",
        "export type Variant = readonly [string, number, string];",
        "",
        f"export const GEOMETRY: readonly Geometry[] = {j(data['geometry'])};",
        "",
        f"export const BITMAPS: readonly Bitmap[] = {j(data['bitmaps'])};",
        "",
        f"export const VARIANTS: readonly Variant[] = {j(data['variants'])};",
        "",
        f"export const VARIANT_KEYS: readonly string[] = {j(data['keys'])};",
        "",
        "/** Control handles and on-curve points of each word for the \"wire\" variant: [handles, points] x 2. */",
        f"export const WIRE: readonly [string, string, string, string] = {j(data['wire'] or ['', '', '', ''])};",
        "",
        f"/** The default end font ({default_label}): \"{TEXT}\" and \"{TEXT_B}\", each one line {TARGET_W:.0f} wide (one decimal).",
        " * The other end fonts are in hero-finals.ts, loaded on demand. */",
        f"export const FINAL_DEFAULT_FONT = {j(default_id)};",
        f"export const FINAL_FREE: Geometry = {j(data['finals'][default_id][0])};",
        f"export const FINAL_EVERYONE: Geometry = {j(data['finals'][default_id][1])};",
        "",
        "/** The cycle's reference cap height (the page's text face), one line and stacked: variants are sized against it. */",
        f"export const CYCLE_REF: readonly [line: number, stack: number] = {j(data['ref'])};",
        "",
        "/** Licence of every family whose outlines are shipped here. */",
        f"export const LICENCES: Readonly<Record<string, string>> = {j(data['licences'])};",
        "",
    ]
    OUT.write_text("\n".join(lines))
    alt = [
        "// Generated by scripts/stipend-v5/build-hero-data.py. Do not edit by hand.",
        "// The alternate end fonts of the Stipend v5 hero, in the frame of hero-data.ts. Only the colour tuner offers them,",
        "// so this module is imported on demand (never in the main hero bundle); the default end font is in hero-data.ts.",
        "",
        "import type { Geometry } from \"./hero-data\";",
        "",
        "/** End font id -> [\"Free money.\", \"For everyone.\"] (capitals for the caps faces). */",
        "export const FINALS: Readonly<Record<string, readonly [Geometry, Geometry]>> = {",
    ]
    for fid, family, _rel, axes, caps, tracking in FINAL_FACES[1:]:
        ax = ", ".join(f"{k} {v:g}" for k, v in axes.items()) or "static"
        alt.append(f"  // {family} ({ax}){', capitals' if caps else ''}, tracking {tracking:g}em")
        alt.append(f"  {j(fid)}: {j(data['finals'][fid])},")
    alt += ["};", ""]
    OUT_FINALS.write_text("\n".join(alt))


def write_sheet(data: dict, dest: Path):
    """A static HTML grid of every fill-type variant (for curation only)."""
    cells = []
    for i, (kind, ref, label) in enumerate(data["variants"]):
        if kind in ("fill", "line", "wire") or kind in ("dots", "double", "rings", "extrude", "echo", "stripes", "vstripes", "hatch", "cut", "slice", "shadow", "scan"):
            g = data["geometry"][ref]
            vb = "-1150 -900 2300 1300"
            cells.append(
                f'<figure><svg viewBox="{vb}"><path d="{g[0]}" fill="#f3efe6"/><path d="{g[1]}" fill="#f3efe6"/>'
                f'<line x1="-1000" x2="1000" y1="0" y2="0" stroke="#ff5a14" stroke-width="2"/></svg>'
                f"<figcaption>{i} {kind} {label}</figcaption></figure>"
            )
    for fid, pair in data["finals"].items():
        for g, label in ((pair[0], f"END {fid}"), (pair[1], f"END {fid} 2")):
            cells.append(f'<figure><svg viewBox="-1150 -900 2300 1300"><path d="{g[0]}" fill="#f3efe6"/><path d="{g[1]}" fill="#f3efe6"/></svg><figcaption>{label}</figcaption></figure>')
    html = (
        "<!doctype html><meta charset=utf-8><style>body{background:#2f4474;margin:0;display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:8px}"
        "figure{margin:0;background:#2a3d69}svg{width:100%;display:block;overflow:visible}figcaption{color:#f3efe6;font:11px monospace;padding:2px 6px}</style>"
        + "".join(cells)
    )
    dest.write_text(html)


if __name__ == "__main__":
    main()
