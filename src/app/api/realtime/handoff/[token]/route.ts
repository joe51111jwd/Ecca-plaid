import { NextResponse } from "next/server";
import { getHandoffView, isWellFormedHandoffToken } from "@/server/handoffs";
import { createSseResponse, realtimeChannel } from "@/server/realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Public token-authenticated Server-Sent Events stream for a handoff.
 * Pushes zero-PII status updates (`status`, `step`, `hold`, `award`, `verification.status`) in real time
 * so `<passport-button>` modals and hosted handoff pages update instantaneously with no polling delay.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isWellFormedHandoffToken(token)) {
    return NextResponse.json({ error: { code: "not_found", message: "Handoff not found" } }, { status: 404 });
  }
  const view = await getHandoffView(token);
  if (!view) {
    return NextResponse.json({ error: { code: "not_found", message: "Handoff not found" } }, { status: 404 });
  }

  const publicSnapshot = (v: NonNullable<Awaited<ReturnType<typeof getHandoffView>>>): Record<string, unknown> => ({
    id: v.id,
    status: v.status,
    step: v.step,
    hold: { expiresAt: v.hold.expiresAt },
    verification: v.verification ? { status: v.verification.status, provisional: v.verification.provisional } : null,
    award: v.award ? { amountUsd: v.award.amountUsd } : null,
    sgo: v.sgo ? { id: v.sgo.orgId, name: v.sgo.name } : null,
  });

  const channels = [realtimeChannel.handoff(view.id)];

  return createSseResponse({
    channels,
    initial: { event: "handoff.snapshot", data: publicSnapshot(view) },
    transform: async () => {
      const fresh = await getHandoffView(token);
      if (!fresh) return null;
      return { event: "handoff.updated", data: publicSnapshot(fresh) };
    },
    signal: request.signal,
  });
}
