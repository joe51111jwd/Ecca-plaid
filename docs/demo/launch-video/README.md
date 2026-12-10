# Launch film: the Passport checkout button

`../passport-button-launch.mp4` is a 39-second launch film of a parent paying $0 at an EdTech checkout with the
Passport button. It is 1920x1080, 60fps, H.264, with music and sound effects, and was made for X DMs to K-12
EdTech founders. It follows `../edtech-button-video-prompt.md`, styled after the white-field launch films founders
post on X:

- a pure white ground and crisp black headlines that rise out of masks, with one colored word;
- small product cards floating around each headline;
- the product UI framed close by a camera that never stops;
- cuts and clicks that land on the music's beats.

| Time | Scene |
| --- | --- |
| 0:00 | "96% of K-12 students qualify for a federal scholarship." with floating cards for tutoring, coding, curriculum, apps and tuition. 96% is Treasury's estimate for participating states. |
| 0:04 | "What if your checkout had a [button] for that?" The button flies out of the sentence into the checkout. |
| 0:07 | NovaMath checkout: Express checkout with the black Passport button and the card form below it. The cursor picks Passport. |
| 0:11 | The Passport sheet slides up over the checkout, which steps back. Step 1: student, ZIP to Travis County, household of 4, limit $403,200. |
| 0:15 | "Verify income once." with W-2, employer and SNAP-letter cards. |
| 0:17 | Step 2: connect payroll, find the employer, wages $84,200, income verified. |
| 0:22 | Step 3: partner SGO, three checks, $399.00 approved. "Return to NovaMath". |
| 0:25 | The sheet drops away. Back at checkout: scholarship line, $399.00 struck, $0.00 due today, and the button turns green, "Paid with Passport". |
| 0:29 | "You get paid in full." with the payout, plan, evidence and revenue cards. |
| 0:32 | End card: the mark, "Passport", "The scholarship button for K-12 software.", Launching Q1 2027, Become a founding partner. |

Where the numbers come from:

- $403,200 is this repo's Travis County figure for a household of 4: the Austin MSA median of $134,400 × 300%, from
  `data/ami/hud-fy2026-tx.json`. It is shown as a provisional HUD-derived limit.
- 96% is Treasury's estimate in the proposed regulations (see `docs/reference/sgo-verification-rules.md`).
- NovaMath, Hometown Scholarships, the family and the payout figures are fictional.

## Make it again

```bash
node docs/demo/launch-video/render.mjs                                         # writes docs/demo/passport-button-launch.mp4
node docs/demo/launch-video/render.mjs --stills 2,10.9,25.2 --out-dir /tmp/s   # PNG stills to check a change
```

- **`index.html`** is the whole film. `render(t)` draws second `t`, and all timing is in beats of the music:
  - `B(b)` turns a beat into seconds.
  - `CAM` holds the camera keys. A monotone cubic path runs through them, so the camera's speed never jumps.
  - `CUR` and `CLICKS` hold the cursor path and the clicks.
  - Open the page in Chromium with `?play` to watch it live, or with `?t=12.5` to freeze a moment.
- **`render.mjs`** steps through every frame with Playwright, pipes PNGs to ffmpeg, then mixes the sound.
  - `--mb 4` (the default) renders four sub-frames across a 180° shutter and blends them, for real motion blur.
    Use `--mb 1` for a fast draft.
  - `--bpm 118.1 --offset -0.034` lock the beat grid to `music.mp3`. To cut the film to another track, measure its
    tempo, then pass `--bpm`, `--offset`, `--music <file>`, `--music-start <seconds into the track>` and
    `--music-vol`. Every cut, click and camera move retimes itself, because they are all written in beats.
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
