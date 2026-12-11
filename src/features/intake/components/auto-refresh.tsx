"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Keeps a processing screen current: subscribes to verification SSE events immediately when `verificationId`
 * is provided, with visibility-aware polling as a fallback.
 */
export function AutoRefresh({ intervalMs, enabled = true, verificationId }: { intervalMs: number; enabled?: boolean; verificationId?: string | null }) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    let es: EventSource | null = null;
    if (verificationId && typeof window !== "undefined" && typeof EventSource !== "undefined") {
      try {
        es = new EventSource(`/api/realtime/verification/${encodeURIComponent(verificationId)}`);
        const refresh = () => router.refresh();
        es.addEventListener("verification.updated", refresh);
        es.addEventListener("evidence.generated", refresh);
      } catch {
        es = null;
      }
    }
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, intervalMs);
    return () => {
      es?.close();
      clearInterval(timer);
    };
  }, [enabled, intervalMs, router, verificationId]);
  return null;
}
