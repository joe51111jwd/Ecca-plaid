import { describe, expect, it, beforeEach } from "vitest";
import {
  createSseResponse,
  getRealtimeStats,
  publishRealtime,
  realtimeChannel,
  recentRealtimeEvents,
  resetRealtimeBusForTests,
  subscribeRealtime,
} from "./index";

describe("realtime bus & SSE", () => {
  beforeEach(() => {
    resetRealtimeBusForTests();
  });

  it("delivers published events to subscribers and cleans up on unsubscribe", () => {
    const channel = realtimeChannel.handoff("ho_123");
    const received: string[] = [];
    const unsub = subscribeRealtime(channel, (evt) => received.push(`${evt.type}:${evt.data.status}`));

    expect(getRealtimeStats().activeSubscribers).toBe(1);
    publishRealtime(channel, "handoff.updated", { status: "awarded" });
    expect(received).toEqual(["handoff.updated:awarded"]);
    expect(recentRealtimeEvents(channel)).toHaveLength(1);

    unsub();
    expect(getRealtimeStats().activeSubscribers).toBe(0);
    publishRealtime(channel, "handoff.updated", { status: "completed" });
    expect(received).toHaveLength(1);
  });

  it("streams initial snapshot and live events over SSE and cleans up on abort", async () => {
    const channel = realtimeChannel.verification("ver_123");
    const ac = new AbortController();
    const res = createSseResponse({
      channels: [channel],
      initial: { event: "snapshot", data: { status: "pending" } },
      heartbeatMs: 0,
      signal: ac.signal,
    });

    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    expect(res.headers.get("Cache-Control")).toContain("no-store");

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    const first = await reader.read();
    const initialText = decoder.decode(first.value);
    expect(initialText).toContain("retry: 2000");

    let collected = initialText;
    if (!collected.includes("event: snapshot")) {
      const second = await reader.read();
      collected += decoder.decode(second.value);
    }
    expect(collected).toContain("event: snapshot");
    expect(collected).toContain('"status":"pending"');

    publishRealtime(channel, "verification.updated", { status: "eligible" });
    const next = await reader.read();
    const liveText = decoder.decode(next.value);
    expect(liveText).toContain("event: verification.updated");
    expect(liveText).toContain('"status":"eligible"');

    ac.abort();
    await reader.cancel();
    expect(getRealtimeStats().activeSubscribers).toBe(0);
  });
});
