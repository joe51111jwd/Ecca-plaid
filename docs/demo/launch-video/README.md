# Launch film: the Passport checkout button

`../passport-button-launch.mp4`: a 41-second launch film (1920x1080, 60fps, H.264, sound effects only) of a parent
paying $0 at an EdTech checkout with the Passport button. Made for X DMs to K-12 EdTech founders. It follows
`../edtech-button-video-prompt.md`, restyled after the white-field launch films that founders post on X: short
centered headlines between scenes, the product UI framed close by a moving camera, one accent.

| Time | Scene |
| --- | --- |
| 0:00 | "96% of K-12 students qualify for a federal scholarship." (Treasury's estimate for participating states) |
| 0:04 | "What if your checkout had a [button] for that?" The button flies out of the sentence into the checkout |
| 0:07 | NovaMath checkout: Express checkout with the black Passport button, card form below; the cursor picks Passport |
| 0:10 | Passport sheet, step 1: student, ZIP to Travis County, household of 4, limit $403,200 |
| 0:14 | "Verify income once." |
| 0:16 | Step 2: connect payroll, find the employer, wages $84,200, income verified |
| 0:21 | Step 3: partner SGO, three checks, $399.00 approved |
| 0:25 | Back at checkout: scholarship line, $399.00 struck, $0.00 due today, button turns "Paid with Passport" |
| 0:28 | "You get paid in full." |
| 0:30 | Partner dashboard (payout row lands) next to the two-line install snippet |
| 0:35 | End card: Passport, "The scholarship button for K-12 software.", Launching Q1 2027 |

Numbers on screen: $403,200 is this repo's Travis County figure (Austin MSA median $134,400 x 300%, household of 4,
`data/ami/hud-fy2026-tx.json`), shown as a provisional HUD-derived limit. 96% is Treasury's estimate in the proposed
regulations (see `docs/reference/sgo-verification-rules.md`). NovaMath, Hometown Scholarships, the families, the
dashboard figures and the `usepassport.dev` snippet are fictional.

## Make it again

```bash
node docs/demo/launch-video/render.mjs                                   # writes docs/demo/passport-button-launch.mp4
node docs/demo/launch-video/render.mjs --stills 2,9.9,20.8 --out-dir /tmp/s   # PNG stills to check a change
```

- `index.html` is the whole film. `render(t)` draws second `t`; all timing lives in `T`, `CAM` (camera),
  `CUR` (cursor) and `CLICKS`. Open it in Chromium with `?play` to watch it live, or `?t=12.5` to freeze a moment.
- `render.mjs` steps through every frame with Playwright, pipes PNGs to ffmpeg, then adds the sound track.
- `sfx.py` synthesizes the clicks, key ticks, chimes and whooshes from the cue list (`SFX` in `index.html`); no
  samples are used. Music is not included: lay a licensed track under it in an editor if wanted.

Needs Playwright's Chromium, ffmpeg, python3 with numpy, and the Inter, Inter Display and JetBrains Mono fonts
installed. A full render takes a few minutes.
