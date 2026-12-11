# Launch film: the Stipend checkout button

`../stipend-button-launch.mp4` is a 39-second launch film of a parent paying $0 at an EdTech checkout with the
Stipend button. It is 1920x1080, 60fps, H.264, with music and sound effects, and was made for X DMs to K-12
EdTech founders. It follows `../edtech-button-video-prompt.md`.

It is one continuous take: no cuts and no screen shown twice. Each element turns into the next one, in the manner
of the type-driven launch films founders post on X:

- words pop in one at a time with a blue flash that settles to ink, and the line re-centers as it grows;
- text leaves and arrives through a glyph scramble;
- UI builds and breaks in square blocks with a blue frontier, and the Stipend sheet grows out of the button with a
  stepped, pixel edge;
- the payment methods open as an accordion of slices;
- a big pixel hand clicks, grabs and drags, and the camera zooms hard into what it touches;
- chalk #F4F4F4 ground, ink #0B0B0C, one accent (#2F5BFF).

| Time | Scene |
| --- | --- |
| 0:00 | "96% of [K-12] students qualify for a [federal scholarship]". 96% is Treasury's estimate for participating states. |
| 0:04 | The text scrambles away and the pill morphs into the black "Pay with Stipend" button. "Now it's a button." |
| 0:06 | The NovaMath checkout builds outward from the button in blocks. The hand clicks Stipend. |
| 0:09 | The sheet grows out of the button. Step 1: Maya Rivera, ZIP 78701 to Travis County, household of 4, limit $403,200. |
| 0:15 | "Verify income once." The ways to verify open as slices; payroll widens into Austin Health Partners, wages $84,200, income verified. |
| 0:19 | "Scholarship approved": partner SGO, three checks, $399.00. |
| 0:22 | The hand grabs the $399.00 and the sheet breaks apart. It drops the amount on the checkout: the scholarship line opens, $0.00 due today, "Paid with Stipend". |
| 0:25 | A whip pan to NovaMath's payouts: Maya's +$399.00 row lands. "You get paid in full." |
| 0:29 | The camera dives into Maya's blue dot, which squares off into the blue pixel of the Stipend mark; the S builds itself pixel by pixel from it. "Stipend", "The scholarship button for K-12 software.", Launching Q1 2027, Become a founding partner. |

The product is now called Stipend (it was Passport). The mark is in `brand/` (`mark.svg`, `mark-inverse.svg`): an ink
tile and a pixel S on a 5x7 grid whose top end is one blue pixel, the coin. It shares the film's pixel language
(the hand, the block builds), and at 16px it is still an S. `brand/options.png` shows it with the directions it beat.
Neither the name nor the mark is in the app yet (`src/lib/brand.ts`, `public/brand/mark.svg`).

Where the numbers come from:

- $403,200 is this repo's Travis County figure for a household of 4: the Austin MSA median of $134,400 × 300%, from
  `data/ami/hud-fy2026-tx.json`. It is shown as a provisional HUD-derived limit.
- 96% is Treasury's estimate in the proposed regulations (see `docs/reference/sgo-verification-rules.md`).
- NovaMath, Hometown Scholarships, the family and the payout figures are fictional.

## Make it again

```bash
node docs/demo/launch-video/render.mjs                                         # writes docs/demo/stipend-button-launch.mp4
node docs/demo/launch-video/render.mjs --stills 2,10.9,25.2 --out-dir /tmp/s   # PNG stills to check a change
```

- **`index.html`** is the whole film. `render(t)` draws second `t`, and all timing is in beats of the music:
  - `B(b)` turns a beat into seconds.
  - `CAM` holds the camera keys. A monotone cubic path runs through them, so the camera's speed never jumps.
  - `CUR` and `CLICKS` hold the hand's path and its clicks; `SFX` holds the sound cues.
  - Open the page in Chromium with `?play` to watch it live, or with `?t=12.5` to freeze a moment.
- **`render.mjs`** steps through every frame with Playwright, pipes PNGs to ffmpeg, then mixes the sound.
  - `--mb 4` (the default) renders four sub-frames across a 180° shutter and blends them, for real motion blur.
    Use `--mb 1` for a fast draft.
  - `--bpm 118.1 --offset -0.034` lock the beat grid to `music.mp3`. To cut the film to another track, measure its
    tempo, then pass `--bpm`, `--offset`, `--music <file>`, `--music-start <seconds into the track>` and
    `--music-vol`. Every click, build and camera move retimes itself, because they are all written in beats. The
    drop (the amount landing on the checkout) is beat 48, so pick `--music-start` to put the track's drop there.
  - `--boost` lifts the music 2.4x until just before the drop, for a club track cut in at a quiet breakdown.
  - To use a song with vocals, subtract the voice from the original song: separate it with Demucs
    (`htdemucs_ft --two-stems vocals`, which takes the voice and nothing else), line the vocal up with the song
    (Demucs's output of an MP3 runs 1105 samples late: the encoder delay), and subtract it. Everything that is not
    voice stays as recorded. Do not use Demucs's own instrumental: it rebuilds the music from its stems, loses the
    top end and sounds washed out. Looping the few vocal-free bars instead sounds repetitive.
- **`music.mp3`** is an instrumental track made for this film with ElevenLabs Music v2.5 through Higgsfield.
  It is 40 seconds long, 118 BPM, with a felt kick, a plucked synth arpeggio, sub bass and an airy pad. It settles
  under the end card and fades out.
- **`sfx.py`** synthesizes the clicks, key ticks, chimes and whooshes from the cue list (`SFX` in `index.html`). No
  samples are used.

To render, you need:

- Playwright's Chromium and ffmpeg;
- python3 with numpy;
- the Inter, Inter Display and JetBrains Mono fonts installed.

A full render with motion blur takes about half an hour; with `--mb 1` it takes a few minutes.
