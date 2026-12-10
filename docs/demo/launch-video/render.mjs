// Renders index.html to an mp4, one frame at a time.
//
//   node docs/demo/launch-video/render.mjs                      -> docs/demo/passport-button-launch.mp4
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
const out = resolve(args.out ?? join(here, '..', 'passport-button-launch.mp4'));
const scale = Number(args.scale ?? 1);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
await page.goto(pathToFileURL(join(here, 'index.html')).href);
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

const work = mkdtempSync(join(tmpdir(), 'passport-film-'));
const silent = join(work, 'silent.mp4');
const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
  '-vf', scale !== 1 ? 'scale=1920:1080:flags=lanczos' : 'null',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', String(fps), silent], { stdio: ['pipe', 'inherit', 'inherit'] });

const frames = Math.round(dur * fps);
const t0 = Date.now();
for (let f = 0; f < frames; f++) {
  await page.evaluate(t => window.render(t), f / fps);
  const buf = await page.screenshot({ type: 'png' });
  if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  if (f % fps === 0) process.stdout.write(`\r${(f / fps).toFixed(0)}s / ${dur}s  (${((Date.now() - t0) / 1000).toFixed(0)}s elapsed)`);
}
ff.stdin.end();
await new Promise((r, j) => ff.on('close', c => (c ? j(new Error('ffmpeg ' + c)) : r())));
const sfx = await page.evaluate(() => window.SFX);
await browser.close();
console.log('\nframes done');

// sound track
const cues = join(work, 'cues.json'), wav = join(work, 'sfx.wav');
writeFileSync(cues, JSON.stringify({ dur, cues: sfx }));
execFileSync('python3', ['-I', join(here, 'sfx.py'), cues, wav], { stdio: 'inherit' });
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', silent, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
console.log('wrote', out);
