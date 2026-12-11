import { subscribeRealtime, type RealtimeEvent } from "./bus";

export interface SseStreamOptions {
  channels: string[];
  /** Optional initial snapshot sent immediately on connect. */
  initial?: { event: string; data: Record<string, unknown> } | null;
  /** Optional transform/filter for each realtime event before writing to the client (return null to skip). */
  transform?: (event: RealtimeEvent) => Promise<{ event: string; data: Record<string, unknown> } | null> | { event: string; data: Record<string, unknown> } | null;
  /** Keep-alive comment interval in ms. Default 15 000. */
  heartbeatMs?: number;
  /** Request abort signal so the stream closes cleanly when the client disconnects. */
  signal?: AbortSignal;
}

const encoder = new TextEncoder();

export function formatSseMessage(event: string, data: Record<string, unknown>, id?: string): Uint8Array {
  const lines: string[] = [];
  if (id) lines.push(`id: ${id}`);
  lines.push(`event: ${event}`);
  lines.push(`data: ${JSON.stringify(data)}`);
  return encoder.encode(`${lines.join("\n")}\n\n`);
}

export function createSseResponse(opts: SseStreamOptions): Response {
  const heartbeatMs = opts.heartbeatMs ?? 15_000;
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const unsubscribers: Array<() => void> = [];
      let heartbeat: ReturnType<typeof setInterval> | null = null;

      const close = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        for (const unsub of unsubscribers) unsub();
        unsubscribers.length = 0;
        if (opts.signal) opts.signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          // Already closed by consumer.
        }
      };
      cleanup = close;

      const safeEnqueue = (chunk: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          close();
        }
      };

      safeEnqueue(encoder.encode("retry: 2000\n\n"));
      if (opts.initial) {
        safeEnqueue(formatSseMessage(opts.initial.event, opts.initial.data));
      }

      for (const ch of opts.channels) {
        unsubscribers.push(
          subscribeRealtime(ch, (evt) => {
            if (closed) return;
            if (!opts.transform) {
              safeEnqueue(formatSseMessage(evt.type, evt.data, evt.id));
              return;
            }
            Promise.resolve(opts.transform(evt))
              .then((out) => {
                if (out && !closed) safeEnqueue(formatSseMessage(out.event, out.data, evt.id));
              })
              .catch(() => {
                // Skip transient transform failure; next event or reconnect recovers.
              });
          }),
        );
      }

      if (heartbeatMs > 0) {
        heartbeat = setInterval(() => {
          safeEnqueue(encoder.encode(": ping\n\n"));
        }, heartbeatMs);
        heartbeat.unref?.();
      }

      if (opts.signal) {
        if (opts.signal.aborted) close();
        else opts.signal.addEventListener("abort", close, { once: true });
      }
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
