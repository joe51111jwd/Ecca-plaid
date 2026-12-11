// Renders index.html to an mp4, one frame at a time.
//
//   node docs/demo/launch-video/render.mjs                      -> docs/demo/stipend-button-launch.mp4
//   node docs/demo/launch-video/render.mjs --stills 1,7.5,20     -> PNG stills in --out-dir (for checking)
//   node docs/demo/launch-video/render.mjs --fps 30 --out x.mp4  -> quicker draft
//
// Needs Playwright's Chromium, ffmpeg, and python3 with numpy (for the sound track).
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
const { chromium } = createRequire(import.meta.url)('playwright');

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? a.push([v.slice(2), all[i + 1]?.startsWith('--') ? true : all[i + 1] ?? true]) : 0, a), []));
const fps = Number(args.fps ?? 60);
const out = resolve(args.out ?? join(here, '..', 'stipend-button-launch.mp4'));
const scale = Number(args.scale ?? 1);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
await page.goto(pathToFileURL(join(here, 'index.html')).href + `?bpm=${args.bpm ?? 118.1}&offset=${args.offset ?? -0.034}${args.boost ? '&boost=1' : ''}`);
await page.evaluate(() => window.ready);
const dur = await page.evaluate(() => window.DUR);

if (args.stills) {
  const dir = resolve(args['out-dir'] ?? '.');
  mkdirSync(dir, { recursive: true });
  for (const t of String(args.stills).split(',').map(Number)) {
    await page.evaluate(t => window.render(t), t);
    await page.screenshot({ path: join(dir, `still-${t.toFixed(2).padStart(5, '0')}.png`) });
  }
  await browser.close();
  process.exit(0);
}

// Motion blur: each output frame is the average of `mb` sub-frames spread over a 180-degree shutter (half a frame),
// the way a film camera smears fast movement. --mb 1 turns it off.
const mb = Number(args.mb ?? 4);
const work = mkdtempSync(join(tmpdir(), 'passport-film-'));
const silent = join(work, 'silent.mp4');
const blur = mb > 1 ? `tmix=frames=${mb},select='eq(mod(n\\,${mb})\\,${mb - 1})',setpts=N/${fps}/TB` : 'null';
const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps * mb), '-i', '-',
  '-vf', [blur, scale !== 1 ? 'scale=1920:1080:flags=lanczos' : null].filter(Boolean).join(','),
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(fps), silent], { stdio: ['pipe', 'inherit', 'inherit'] });

const frames = Math.round(dur * fps);
const t0 = Date.now();
for (let f = 0; f < frames; f++) {
  for (let k = 0; k < mb; k++) {
    const t = Math.max(0, f / fps + (mb > 1 ? (k / (mb - 1) - 0.5) * 0.5 / fps : 0));
    await page.evaluate(t => window.render(t), t);
    const buf = await page.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  }
  if (f % fps === 0) process.stdout.write(`\r${(f / fps).toFixed(0)}s / ${dur.toFixed(1)}s  (${((Date.now() - t0) / 1000).toFixed(0)}s elapsed)`);
}
ff.stdin.end();
await new Promise((r, j) => ff.on('close', c => (c ? j(new Error('ffmpeg ' + c)) : r())));
const sfx = await page.evaluate(() => window.SFX);
const gain = await page.evaluate(() => window.MUSIC_GAIN || [[0, 1]]);
await browser.close();
console.log('\nframes done');

// sound track
const cues = join(work, 'cues.json'), wav = join(work, 'sfx.wav');
writeFileSync(cues, JSON.stringify({ dur, cues: sfx }));
execFileSync('python3', ['-I', join(here, 'sfx.py'), cues, wav], { stdio: 'inherit' });
// The film can ask for a gain curve on the music (window.MUSIC_GAIN: [[seconds, gain], ...], linear between points).
function gainExpr(pts) {
  let e = String(pts[pts.length - 1][1]);
  for (let i = pts.length - 2; i >= 0; i--) {
    const [t0, g0] = pts[i], [t1, g1] = pts[i + 1];
    const seg = t1 > t0 ? `${g0}+(${g1 - g0})*(t-${t0.toFixed(3)})/${(t1 - t0).toFixed(3)}` : String(g1);
    e = `if(lt(t\\,${t1.toFixed(3)})\\,${seg}\\,${e})`;
  }
  return e;
}
// Music under the effects. The film's beat grid (--bpm, --offset) has to match the track: by default music.mp3 from
// its start. With another track, pass --music path, --music-start (seconds into the track that play at 0:00) and
// --music-vol (club masters are louder; 0.55 sits well).
const music = resolve(args.music ?? join(here, 'music.mp3'));
const mStart = Number(args['music-start'] ?? 0), mVol = Number(args['music-vol'] ?? 0.92);
const fadeIn = mStart > 0 ? `afade=t=in:st=0:d=0.25,` : '';
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', silent, '-ss', String(mStart), '-i', music, '-i', wav,
  '-filter_complex', `[1:a]atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,${fadeIn}afade=t=out:st=${(dur - 1.6).toFixed(3)}:d=1.6,volume=${mVol},volume='${gainExpr(gain)}':eval=frame[m];[2:a]volume=0.5[s];[m][s]amix=inputs=2:normalize=0,alimiter=limit=0.89:level=0[a]`,
  '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
console.log('wrote', out);
