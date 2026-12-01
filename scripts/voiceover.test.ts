import { describe, expect, it } from "vitest";
import { FPS, GAP_MS, LEAD_MS, MAX_PAUSE_MS, SAMPLE_RATE, mixTrack, planVoiceover, readWav, retime, speakable, spokenText, tightenPauses, writeWav } from "./voiceover";

describe("speakable", () => {
  it("spells out what the voice would stumble over", () => {
    expect(speakable("the $1,700 cap per taxpayer")).toBe("the 1,700 dollar cap per taxpayer");
    expect(speakable("$92,880 versus $201,000 for two people")).toBe("92,880 dollars versus 201,000 dollars for two people");
    expect(speakable("the consumer-directed design the FCRA calls for")).toBe("the consumer-directed design the Fair Credit Reporting Act calls for");
    expect(speakable("emails land in the development outbox at /dev/mail.")).toBe("emails land in the development outbox at slash dev slash mail.");
    expect(speakable("the 300%-of-area-median income limit")).toBe("the 300 percent of area median income limit");
    expect(speakable("every fee (none here) stay in the record")).toBe("every fee, none here, stay in the record");
    expect(speakable("Anyone can check it against /.well-known/jwks.json with npm run evidence:verify.")).toBe(
      "Anyone can check it against the published public key with the evidence verify command.",
    );
    expect(speakable("Then open localhost:3000 — /sgo, /give, /demo/camp.")).toBe("Then open localhost, port 3000, slash SGO, slash give, slash demo slash camp.");
  });

  it("reads a card as its title and then its lines", () => {
    expect(spokenText({ lines: ["Chapter 1: The website", "The public home page at /: what Passport is"] })).toBe("Chapter 1: The website. The public home page: what Passport is.");
  });
});

describe("planVoiceover", () => {
  const frames = (ms: number): number => Math.round((ms * FPS) / 1000);

  it("leaves the recording alone when every line fits", () => {
    const plan = planVoiceover([{ atMs: 0, holdMs: 3000 }, { atMs: 5000, holdMs: 3000 }], [2000, 2000], 10_000);
    expect(plan.freezes).toEqual([]);
    expect(plan.totalFrames).toBe(frames(10_000));
    expect(plan.cues.map((c) => c.startMs)).toEqual([LEAD_MS, 5000 + LEAD_MS]);
  });

  it("holds the picture inside the reading pause when a line is too long, and moves later lines", () => {
    const marks = [{ atMs: 0, holdMs: 3000 }, { atMs: 4000, holdMs: 3000 }, { atMs: 8000, holdMs: 3000 }];
    const clips = [6000, 1000, 9000];
    const plan = planVoiceover(marks, clips, 12_000);
    expect(plan.freezes).toHaveLength(2);
    expect(plan.freezes[0]!.frame).toBe(frames(2400));
    // No line starts before the one before it has finished, with its gap.
    plan.cues.slice(1).forEach((cue, i) => {
      expect(cue.startMs).toBeGreaterThanOrEqual(plan.cues[i]!.startMs + clips[i]! + GAP_MS - 1000 / FPS);
    });
    // The last line ends inside the video.
    expect((plan.totalFrames * 1000) / FPS).toBeGreaterThanOrEqual(plan.cues[2]!.startMs + clips[2]!);
    expect(retime(plan, 4000)).toBe(plan.cues[1]!.startMs - LEAD_MS);
    expect(retime(plan, 0)).toBe(0);
  });

  it("copes with two marks at the same moment", () => {
    const plan = planVoiceover([{ atMs: 1000, holdMs: 0 }, { atMs: 1000, holdMs: 3000 }], [2000, 2000], 9000);
    expect(plan.cues[1]!.startMs).toBeGreaterThanOrEqual(plan.cues[0]!.startMs + 2000 + GAP_MS - 1000 / FPS);
  });
});

describe("tightenPauses", () => {
  const ms = (n: number): number => (n * SAMPLE_RATE) / 1000;
  const tone = (n: number): number[] => Array.from({ length: ms(n) }, (_v, i) => (i % 2 === 0 ? 9000 : -9000));
  const silence = (n: number): number[] => Array.from({ length: ms(n) }, () => 0);

  it("cuts the silence around the words and shortens a long pause, keeping every word", () => {
    const clip = Int16Array.from([...silence(700), ...tone(300), ...silence(4000), ...tone(200), ...silence(900)]);
    const out = tightenPauses(clip);
    const loud = (a: Int16Array): number => a.reduce((n, v) => n + (Math.abs(v) > 1000 ? 1 : 0), 0);
    expect(loud(out)).toBe(loud(clip));
    expect(out.length).toBeGreaterThanOrEqual(ms(300 + MAX_PAUSE_MS + 200));
    expect(out.length).toBeLessThanOrEqual(ms(300 + MAX_PAUSE_MS + 200 + 150));
  });

  it("leaves a short pause alone", () => {
    const clip = Int16Array.from([...tone(300), ...silence(300), ...tone(200)]);
    expect(tightenPauses(clip).length).toBeGreaterThanOrEqual(ms(800));
  });
});

describe("audio", () => {
  it("round-trips a WAV and places clips at their cues", () => {
    const clip = Int16Array.from({ length: SAMPLE_RATE / 10 }, (_v, i) => (i % 2 === 0 ? 8000 : -8000));
    expect(Array.from(readWav(writeWav(clip)).subarray(0, 4))).toEqual([8000, -8000, 8000, -8000]);
    const track = mixTrack([clip], [{ index: 0, startMs: 500 }], 1000);
    expect(track.length).toBe(SAMPLE_RATE);
    expect(track[SAMPLE_RATE / 2 - 1]).toBe(0);
    expect(Math.abs(track[SAMPLE_RATE / 2]!)).toBeGreaterThan(20_000);
    expect(track[SAMPLE_RATE - 1]).toBe(0);
  });
});
