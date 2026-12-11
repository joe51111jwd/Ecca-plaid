import { randomUUID } from "node:crypto";

export interface RealtimeEvent {
  id: string;
  channel: string;
  type: string;
  at: string;
  data: Record<string, unknown>;
}

export type RealtimeListener = (event: RealtimeEvent) => void;

interface BusState {
  channels: Map<string, Set<RealtimeListener>>;
  recent: Map<string, RealtimeEvent[]>;
  publishedTotal: number;
}

const MAX_RECENT_PER_CHANNEL = 10;
const MAX_RECENT_CHANNELS = 500;

const g = globalThis as unknown as { __passportRealtimeBus?: BusState };

function getBus(): BusState {
  if (!g.__passportRealtimeBus) {
    g.__passportRealtimeBus = {
      channels: new Map(),
      recent: new Map(),
      publishedTotal: 0,
    };
  }
  return g.__passportRealtimeBus;
}

export const realtimeChannel = {
  handoff: (handoffId: string) => `handoff:${handoffId}`,
  verification: (verificationId: string) => `verification:${verificationId}`,
  request: (requestId: string) => `request:${requestId}`,
  sgo: (orgId: string) => `sgo:${orgId}`,
  business: (orgId: string) => `business:${orgId}`,
} as const;

/**
 * Publishes an in-process real-time event to all active SSE subscribers on `channel`.
 * Never throws: a broken listener is isolated so mutations and jobs always succeed.
 */
export function publishRealtime(channel: string, type: string, data: Record<string, unknown> = {}): RealtimeEvent {
  const bus = getBus();
  const event: RealtimeEvent = {
    id: randomUUID(),
    channel,
    type,
    at: new Date().toISOString(),
    data,
  };
  bus.publishedTotal++;

  const history = bus.recent.get(channel) ?? [];
  history.push(event);
  if (history.length > MAX_RECENT_PER_CHANNEL) history.shift();
  bus.recent.set(channel, history);
  if (bus.recent.size > MAX_RECENT_CHANNELS) {
    const oldest = bus.recent.keys().next().value;
    if (oldest !== undefined) bus.recent.delete(oldest);
  }

  const listeners = bus.channels.get(channel);
  if (listeners) {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // Isolate failing stream writers.
      }
    }
  }
  return event;
}

/** Subscribes to `channel` and returns an idempotent unsubscribe function. */
export function subscribeRealtime(channel: string, listener: RealtimeListener): () => void {
  const bus = getBus();
  let set = bus.channels.get(channel);
  if (!set) {
    set = new Set();
    bus.channels.set(channel, set);
  }
  set.add(listener);
  return () => {
    const current = bus.channels.get(channel);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) bus.channels.delete(channel);
  };
}

/** Recent events buffered on `channel` (oldest first), useful for reconnect replay or diagnostics. */
export function recentRealtimeEvents(channel: string): RealtimeEvent[] {
  return [...(getBus().recent.get(channel) ?? [])];
}

/** Diagnostic stats for `/admin/connections` and health checks. */
export function getRealtimeStats(): { activeChannels: number; activeSubscribers: number; publishedTotal: number } {
  const bus = getBus();
  let activeSubscribers = 0;
  for (const set of bus.channels.values()) activeSubscribers += set.size;
  return {
    activeChannels: bus.channels.size,
    activeSubscribers,
    publishedTotal: bus.publishedTotal,
  };
}

/** Test-only cleanup to isolate unit tests. */
export function resetRealtimeBusForTests(): void {
  g.__passportRealtimeBus = {
    channels: new Map(),
    recent: new Map(),
    publishedTotal: 0,
  };
}
