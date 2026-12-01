/**
 * Adds the spoken narration to a recorded walkthrough: every title card and caption is read aloud, in step with the
 * screen. Run it after scripts/record-demo.ts (which records a silent video and writes walkthrough-timeline.json).
 *
 *   npx tsx scripts/voiceover.ts                                              (docs/demo/passport-walkthrough.mp4)
 *   npx tsx scripts/voiceover.ts --video docs/demo/any-vendor.mp4 --chapter 6   (a chapter exported on its own)
 *
 * Options: --timeline <file> (default: walkthrough-timeline.json next to the video), --voice <name> (default
 * am_michael), --speed <n> (default 1.08), --models <dir> (where the voice model is kept), --cache <dir> (default
 * .voiceover), --uv / --ffmpeg <path>, --clips <dir> (use clips made by a voice service instead of the built-in
 * voice: one <id>.mp3 per line; the first run writes missing.json there, listing each line's id and its words),
 * --tempo <n> (with --clips: play the clips this much faster, pitch unchanged; default 1).
 *
 * How it works. The times in the timeline are first corrected from the picture (scripts/voiceover/align.py: the
 * recorder's clock can run a second or more ahead of the recorded video). The voice is Kokoro, an open-source model that runs on this machine (scripts/voiceover/tts.py, run
 * with `uv`): no account, and no text leaves the computer. One clip is made per card or caption and kept in the
 * cache, so only changed lines are spoken again. A line that takes longer to say than its screen lasts gets the
 * time it needs: the picture is held still at the end of that caption's reading pause, and everything after it moves
 * later. The video therefore gets a little longer, and walkthrough-script.md is rewritten with the new times.
 *
 * The silent recording is kept in <cache>/silent, so this can be run again (another voice, a corrected
 * pronunciation) without recording again.
 */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { clock, renderScript, type TimelineEntry, type WalkthroughTimeline } from "./record-demo";

export const FPS = 30;
export const SAMPLE_RATE = 24_000;
/** The voice starts this long after its card or caption appears. */
export const LEAD_MS = 300;
/** Silence left between one line and the next. */
export const GAP_MS = 350;
/** Silence left after the last line. */
export const TAIL_MS = 800;
/** No pause inside a line is left longer than this. */
export const MAX_PAUSE_MS = 350;
/** Below this sample level (about -40 dB) a clip counts as silent. */
const QUIET_LEVEL = 330;
/** How loud the narration is in the finished video (the usual level for speech online). */
const LOUDNESS_LUFS = -16;
/** The picture is held this long before the end of a caption's reading pause, where the screen is sure to be still. */
const HOLD_MARGIN_MS = 600;

/* ---------------------------------------------------------------------------------------------- spoken text */

/** Written forms the voice would stumble over, and how to say them. Order matters: specific before general. */
const SAY: ReadonlyArray<readonly [RegExp, string]> = [
  [/[“”"]/g, ""],
  [/\s+at \/:/g, ":"],
  [/\/\.well-known\/jwks\.json/g, "the published public key"],
  [/README\.md and docs\/how-it-works\.md/g, "the read-me and the how-it-works guide"],
  [/npm run evidence:verify/g, "the evidence verify command"],
  [/npm run db:seed/g, "N P M run D B seed"],
  [/\bnpm\b/g, "N P M"],
  [/localhost:(\d+)/g, "localhost, port $1"],
  [/\(Ed25519\)/g, ""],
  [/\bCCC-DEMO-0*(\d+)\b/g, "C C C demo $1"],
  [/\b530\(b\)\(3\)\(A\)/g, "five thirty, b, 3, A"],
  [/\b25F\b/g, "25 F"],
  [/\bFY (\d{4})\b/g, "fiscal year $1"],
  [/(\d)%-of-area-median/g, "$1 percent of area median"],
  [/(\d)%/g, "$1 percent"],
  [/\$(\d[\d,]*) cap\b/g, "$1 dollar cap"],
  [/\$(\d[\d,]*(?:\.\d+)?)/g, "$1 dollars"],
  [/\bFCRA\b/g, "Fair Credit Reporting Act"],
  [/\bTruv\b/g, "Troov"],
  [/\bTIN\b/g, "T I N"],
  [/\bHUD\b/g, "Hud"],
  [/\bSNAP\b/g, "Snap"],
  [/\bZIP\b/g, "zip"],
  [/\bPROVISIONAL\b/g, "provisional"],
  [/\bpayroll\/bank\b/g, "payroll or bank"],
  [/\s&\s/g, " and "],
  // Paths: "/dev/mail" is said "slash dev slash mail".
  [/(^|[\s(])\/(?=[a-z])/g, "$1slash "],
  [/(?<=[a-z])\/(?=[a-z])/g, " slash "],
  [/\bslash sgo\b/g, "slash SGO"],
  [/\s*·\s*/g, ", "],
  [/\s*—\s*/g, ", "],
  [/\s*\(([^)]*)\)/g, ", $1,"],
  [/,\s*([.,;:!?])/g, "$1"],
  [/\s+([.,;:!?])/g, "$1"],
  [/\s{2,}/g, " "],
];

/** A caption or card line as the narrator should say it. */
export function speakable(text: string): string {
  let out = text;
  for (const [pattern, to] of SAY) out = out.replace(pattern, to);
  return out.trim();
}

/** What the narrator says for one timeline entry: a caption as written, a card as its title and then its lines. */
export function spokenText(entry: Pick<TimelineEntry, "lines">): string {
  return entry.lines
    .map((l) => speakable(l))
    .filter((l) => l.length > 0)
    .map((l) => (/[.!?:]$/.test(l) ? l : `${l}.`))
    .join(" ");
}

/* --------------------------------------------------------------------------------------------------- timing */

export interface Mark {
  atMs: number;
  holdMs: number;
}

export interface Plan {
  /** When each clip starts in the narrated video. */
  cues: Array<{ index: number; startMs: number }>;
  /** Hold the picture: cut the recording before frame `frame` and repeat the frame before it `frames` times. */
  freezes: Array<{ frame: number; frames: number }>;
  totalFrames: number;
}

const toFrame = (ms: number): number => Math.round((ms * FPS) / 1000);
const toMs = (frames: number): number => (frames * 1000) / FPS;

/**
 * Fits the clips to the recording. `marks` are in recording time, in order; `clipMs[i]` is how long line i takes to
 * say. No two lines overlap; the picture is only held where a line would otherwise run into the next one.
 */
export function planVoiceover(marks: readonly Mark[], clipMs: readonly number[], totalMs: number): Plan {
  const cues: Plan["cues"] = [];
  const freezes: Plan["freezes"] = [];
  let shift = 0;
  marks.forEach((mark, i) => {
    const at = toFrame(mark.atMs);
    const last = i === marks.length - 1;
    const end = Math.max(at, last ? toFrame(totalMs) : toFrame(marks[i + 1]!.atMs));
    cues.push({ index: i, startMs: toMs(at + shift) + LEAD_MS });
    const extra = toFrame(LEAD_MS + clipMs[i]! + (last ? TAIL_MS : GAP_MS)) - (end - at);
    if (extra <= 0) return;
    const stillUntil = at + toFrame(Math.max(mark.holdMs, 1_000) - HOLD_MARGIN_MS);
    const frame = Math.max(1, Math.min(end, Math.max(at + 1, stillUntil)));
    const previous = freezes[freezes.length - 1];
    if (previous && previous.frame === frame) previous.frames += extra;
    else freezes.push({ frame, frames: extra });
    shift += extra;
  });
  return { cues, freezes, totalFrames: toFrame(totalMs) + shift };
}

/** Where a moment of the recording lands in the narrated video. */
export function retime(plan: Pick<Plan, "freezes">, ms: number): number {
  const frame = toFrame(ms);
  return toMs(frame + plan.freezes.reduce((sum, f) => sum + (f.frame <= frame ? f.frames : 0), 0));
}

/* ---------------------------------------------------------------------------------------------------- audio */

/** The samples of a 16-bit mono WAV at SAMPLE_RATE. */
export function readWav(file: Buffer): Int16Array {
  if (file.toString("latin1", 0, 4) !== "RIFF" || file.toString("latin1", 8, 12) !== "WAVE") throw new Error("Not a WAV file");
  let at = 12;
  let ok = false;
  while (at + 8 <= file.length) {
    const id = file.toString("latin1", at, at + 4);
    const size = file.readUInt32LE(at + 4);
    if (id === "fmt ") {
      ok = file.readUInt16LE(at + 8) === 1 && file.readUInt16LE(at + 10) === 1 && file.readUInt32LE(at + 12) === SAMPLE_RATE && file.readUInt16LE(at + 22) === 16;
    } else if (id === "data") {
      if (!ok) break;
      const bytes = Math.min(size, file.length - at - 8);
      const out = new Int16Array(bytes >> 1);
      for (let i = 0; i < out.length; i++) out[i] = file.readInt16LE(at + 8 + i * 2);
      return out;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`Expected 16-bit mono PCM at ${SAMPLE_RATE} Hz`);
}

export function writeWav(samples: Int16Array): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + samples.length * 2, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(samples.length * 2, 40);
  return Buffer.concat([header, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]);
}

/**
 * A clip with its pauses kept short: silence before the first word and after the last is cut, and no pause inside
 * is longer than `maxPauseMs` (voice services sometimes leave pauses of several seconds). Only silence is removed.
 */
export function tightenPauses(samples: Int16Array, maxPauseMs = MAX_PAUSE_MS): Int16Array {
  const win = SAMPLE_RATE / 100;
  const count = Math.floor(samples.length / win);
  const loud: boolean[] = [];
  for (let w = 0; w < count; w++) {
    let peak = 0;
    for (let i = w * win; i < (w + 1) * win; i++) peak = Math.max(peak, Math.abs(samples[i]!));
    loud.push(peak >= QUIET_LEVEL);
  }
  const first = loud.indexOf(true);
  const last = loud.lastIndexOf(true);
  if (first < 0) return samples;
  const keep = Math.round(maxPauseMs / 10);
  const half = Math.floor(keep / 2);
  const parts: Int16Array[] = [];
  let from = Math.max(0, first - 3);
  let quietFrom = -1;
  for (let w = first; w <= last; w++) {
    if (!loud[w]) {
      if (quietFrom < 0) quietFrom = w;
      continue;
    }
    if (quietFrom >= 0 && w - quietFrom > keep) {
      parts.push(samples.subarray(from * win, (quietFrom + half) * win));
      from = w - half;
    }
    quietFrom = -1;
  }
  parts.push(samples.subarray(from * win, Math.min(count, last + 9) * win));
  const out = new Int16Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** One track the length of the video, each clip at its cue, raised to a steady level (peak just under full scale). */
export function mixTrack(clips: readonly Int16Array[], cues: Plan["cues"], totalMs: number): Int16Array {
  const track = new Float32Array(Math.ceil((totalMs * SAMPLE_RATE) / 1000));
  for (const cue of cues) {
    const clip = clips[cue.index]!;
    const start = Math.round((cue.startMs * SAMPLE_RATE) / 1000);
    for (let i = 0; i < clip.length && start + i < track.length; i++) track[start + i]! += clip[i]!;
  }
  let peak = 1;
  for (const v of track) peak = Math.max(peak, Math.abs(v));
  const gain = (32767 * 0.84) / peak;
  const out = new Int16Array(track.length);
  for (let i = 0; i < track.length; i++) out[i] = Math.round(track[i]! * gain);
  return out;
}

/* ----------------------------------------------------------------------------------------------------- main */

const run = promisify(execFile);

function probe(ffprobe: string, file: string, entries: string, select?: string): string {
  const args = ["-v", "error", ...(select ? ["-select_streams", select] : []), "-show_entries", entries, "-of", "default=nw=1:nk=1", file];
  return execFileSync(ffprobe, args, { encoding: "utf8" }).trim();
}

async function pool<T>(items: readonly T[], size: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await work(items[i]!, i);
      }
    }),
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      video: { type: "string", default: "docs/demo/passport-walkthrough.mp4" },
      timeline: { type: "string" },
      chapter: { type: "string" },
      voice: { type: "string", default: "am_michael" },
      speed: { type: "string", default: "1.08" },
      models: { type: "string" },
      clips: { type: "string" },
      tempo: { type: "string", default: "1" },
      cache: { type: "string", default: ".voiceover" },
      uv: { type: "string", default: "uv" },
      ffmpeg: { type: "string", default: "ffmpeg" },
    },
  });
  const video = resolve(values.video);
  const ffmpeg = values.ffmpeg;
  const ffprobe = ffmpeg.replace(/ffmpeg$/, "ffprobe");
  const cache = resolve(values.cache);
  const silent = join(cache, "silent", basename(video));
  const work = join(tmpdir(), `passport-voiceover-${Date.now().toString(36)}`);
  mkdirSync(join(cache, "silent"), { recursive: true });
  mkdirSync(join(cache, "clips"), { recursive: true });
  mkdirSync(work, { recursive: true });

  // The recording as made. A video that already has sound is the result of an earlier run: start from its silent copy.
  if (probe(ffprobe, video, "stream=codec_type", "a") === "") copyFileSync(video, silent);
  else if (!existsSync(silent)) throw new Error(`${values.video} already has a narration and ${silent} is missing. Record it again, or restore the silent recording.`);

  const noted = JSON.parse(readFileSync(resolve(values.timeline ?? join(dirname(video), "walkthrough-timeline.json")), "utf8")) as WalkthroughTimeline;
  const totalMs = Math.round(Number(probe(ffprobe, silent, "format=duration")) * 1000);
  const only = values.chapter === undefined ? null : Number(values.chapter);
  const wanted = only === null ? noted.chapters : noted.chapters.filter((c) => c.id === only).map((c) => ({ ...c, startMs: 0 }));
  if (wanted.length === 0) throw new Error(`Chapter ${values.chapter} is not in the timeline`);

  // Clips made elsewhere (a voice service): they are used as they are, and the lines that have none are listed.
  const idOf = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 20);
  const given = values.clips ? resolve(values.clips) : null;
  const clipFile = (dir: string, id: string): string | undefined => ["wav", "mp3", "m4a"].map((ext) => join(dir, `${id}.${ext}`)).find((f) => existsSync(f));
  if (given) {
    const texts = noted.entries.filter((e) => wanted.some((c) => c.id === e.chapter)).map((e) => spokenText(e)).filter((t) => t.length > 0);
    const missing = [...new Set(texts)].filter((text) => !clipFile(given, idOf(text))).map((text) => ({ id: idOf(text), text }));
    if (missing.length > 0) {
      mkdirSync(given, { recursive: true });
      writeFileSync(join(given, "missing.json"), `${JSON.stringify(missing, null, 1)}\n`);
      throw new Error(`${missing.length} line(s) have no clip in ${values.clips}. They are listed in missing.json there: add <id>.mp3 (or .wav, .m4a) for each and run this again.`);
    }
    rmSync(join(given, "missing.json"), { force: true });
  }

  // 0. The recorder's clock runs ahead of the picture by a second or more in places (see align.py), so the times
  //    are measured from the picture itself before anything is fitted to them.
  const measured = join(work, "timeline.json");
  writeFileSync(measured, JSON.stringify({ ...noted, totalMs, chapters: wanted, entries: noted.entries.filter((e) => wanted.some((c) => c.id === e.chapter)) }));
  const here = dirname(resolve(process.argv[1]!));
  execFileSync(values.uv, ["run", "-q", join(here, "voiceover", "align.py"), "--video", silent, "--timeline", measured, "--ffmpeg", ffmpeg, "--write"], { stdio: "inherit" });
  const whole = JSON.parse(readFileSync(measured, "utf8")) as WalkthroughTimeline;
  const chapters = whole.chapters;
  const startOf = new Map(chapters.map((c) => [c.id, c.startMs]));
  const entries = whole.entries
    .filter((e) => startOf.has(e.chapter))
    .map((e) => ({ entry: e, atMs: startOf.get(e.chapter)! + e.atMs, text: spokenText(e) }))
    .filter((e) => e.text.length > 0 && e.atMs < totalMs)
    .sort((a, b) => a.atMs - b.atMs);

  // 1. One clip per line (only lines not said before are made).
  const clipDir = given ? join(work, "clips") : join(cache, "clips", `${values.voice}-${values.speed}`);
  const items = [...new Map(entries.map((e) => [idOf(e.text), { id: idOf(e.text), text: e.text }])).values()];
  if (given) {
    // Brought to the form the mixer reads.
    mkdirSync(clipDir, { recursive: true });
    await pool(items, 4, async (item) => {
      await run(ffmpeg, ["-y", "-loglevel", "error", "-i", clipFile(given, item.id)!, "-af", `atempo=${Number(values.tempo)}`, "-ar", String(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", join(clipDir, `${item.id}.wav`)]);
    });
  } else {
    const itemsFile = join(work, "items.json");
    writeFileSync(itemsFile, JSON.stringify(items));
    const tts = ["run", "-q", join(here, "voiceover", "tts.py"), "--items", itemsFile, "--out", clipDir, "--voice", values.voice, "--speed", values.speed];
    if (values.models) tts.push("--models", resolve(values.models));
    execFileSync(values.uv, tts, { stdio: "inherit" });
  }
  const clips = entries.map((e) => tightenPauses(readWav(readFileSync(join(clipDir, `${idOf(e.text)}.wav`)))));

  // 2. Fit the lines to the picture.
  const plan = planVoiceover(
    entries.map((e) => ({ atMs: e.atMs, holdMs: e.entry.holdMs ?? 0 })),
    clips.map((c) => (c.length * 1000) / SAMPLE_RATE),
    totalMs,
  );
  const outMs = toMs(plan.totalFrames);

  // 3. The picture, in pieces: each piece ends where the picture is held.
  const bounds = [0, ...plan.freezes.map((f) => f.frame), toFrame(totalMs)];
  const pieces = bounds.slice(0, -1).map((from, i) => ({ from, to: bounds[i + 1]!, hold: plan.freezes[i]?.frames ?? 0, file: join(work, `piece-${String(i).padStart(4, "0")}.mp4`) }));
  const real = pieces.filter((p) => p.to > p.from);
  await pool(real, 4, async (p) => {
    const filters = [`trim=end_frame=${p.to - p.from}`, "setpts=PTS-STARTPTS", ...(p.hold > 0 ? [`tpad=stop_mode=clone:stop=${p.hold}`] : [])];
    const seek = Math.max(0, (p.from - 0.5) / FPS).toFixed(4);
    const read = ((p.to - p.from + 2) / FPS).toFixed(4);
    await run(ffmpeg, ["-y", "-loglevel", "error", "-ss", seek, "-t", read, "-i", silent, "-vf", filters.join(","), "-r", String(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "25", "-pix_fmt", "yuv420p", "-an", p.file]);
  });

  // 4. The voice track, then picture and voice together.
  const track = join(work, "narration.wav");
  writeFileSync(track, writeWav(mixTrack(clips, plan.cues, outMs)));
  const list = join(work, "pieces.txt");
  writeFileSync(list, real.map((p) => `file '${p.file.replace(/'/g, "'\\''")}'`).join("\n"));
  const narrated = join(work, "narrated.mp4");
  execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-i", track, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-af", `pan=stereo|c0=c0|c1=c0,loudnorm=I=${LOUDNESS_LUFS}:TP=-2:LRA=11,alimiter=limit=0.79:level=false`, "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", narrated]);
  const madeMs = Math.round(Number(probe(ffprobe, narrated, "format=duration")) * 1000);
  if (Math.abs(madeMs - outMs) > 500) throw new Error(`The narrated video is ${madeMs} ms long; ${Math.round(outMs)} ms was planned`);
  copyFileSync(narrated, `${video}.part`);
  renameSync(`${video}.part`, video);

  // 5. The script, with the new times (whole video only).
  if (only === null) {
    const starts = new Map(chapters.map((c) => [c.id, retime(plan, c.startMs)]));
    const moved = whole.entries.filter((e) => startOf.has(e.chapter)).map((e) => ({ ...e, atMs: retime(plan, startOf.get(e.chapter)! + e.atMs) - starts.get(e.chapter)! }));
    writeFileSync(join(dirname(video), "walkthrough-script.md"), renderScript(chapters, moved, starts, madeMs, whole.recordedOn));
  }
  rmSync(work, { recursive: true, force: true });
  const held = toMs(plan.freezes.reduce((sum, f) => sum + f.frames, 0));
  console.log(`Wrote ${values.video} (${clock(madeMs)}): ${entries.length} lines spoken by ${given ? `the clips in ${values.clips}` : values.voice}; the picture is held for ${clock(held)} in ${plan.freezes.length} places (the silent recording was ${clock(totalMs)}).`);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/voiceover.ts")) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
