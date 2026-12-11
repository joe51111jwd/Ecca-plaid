"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { HandoffStatus } from "@/db/schema";
import { statusMessage } from "../messages";

export interface LiveStatusProps {
  handoffId: string;
  status: HandoffStatus;
  holdExpiresAt: string | null;
  /** Keep re-reading the page while the handoff is open. */
  poll: boolean;
  intervalMs: number;
  /** Optional handoff token to subscribe to real-time SSE updates instead of waiting for the next poll tick. */
  token?: string | null;
  /** In the embed: the verified origin of the business's page, which receives `handoff.status` messages. */
  parentOrigin?: string | null;
}

/**
 * Keeps an open handoff page current: subscribes to SSE real-time push when `token` is provided (refreshing
 * immediately on state changes) with automatic visibility-aware polling fallback, and immediately posts
 * `handoff.status` messages to the verified parent origin in embeds.
 */
export function LiveStatus({ handoffId, status, holdExpiresAt, poll, intervalMs, token, parentOrigin }: LiveStatusProps) {
  const router = useRouter();

  useEffect(() => {
    if (!parentOrigin || window.parent === window) return;
    window.parent.postMessage(statusMessage({ id: handoffId, status, hold: { expiresAt: holdExpiresAt } }), parentOrigin);
  }, [handoffId, status, holdExpiresAt, parentOrigin]);

  useEffect(() => {
    if (!poll) return;
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };

    let es: EventSource | null = null;
    if (token && typeof window !== "undefined" && typeof EventSource !== "undefined") {
      try {
        es = new EventSource(`/api/realtime/handoff/${encodeURIComponent(token)}`);
        es.addEventListener("handoff.updated", (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as { status?: HandoffStatus; hold?: { expiresAt?: string | null } };
            if (parentOrigin && window.parent !== window && payload.status) {
              window.parent.postMessage(
                statusMessage({ id: handoffId, status: payload.status, hold: { expiresAt: payload.hold?.expiresAt ?? holdExpiresAt } }),
                parentOrigin,
              );
            }
          } catch {
            // Refresh still brings server view in sync.
          }
          router.refresh();
        });
      } catch {
        es = null;
      }
    }

    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      es?.close();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [poll, intervalMs, router, token, handoffId, holdExpiresAt, parentOrigin]);

  return null;
}
