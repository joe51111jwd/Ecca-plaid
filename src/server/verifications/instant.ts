import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { drainDueJobsNow } from "@/server/jobs/runner";
import { publishRealtime, realtimeChannel } from "@/server/realtime";
import { decideVerificationJob } from "./decide";
import { generateEvidenceJob } from "./evidence";
import { extractDocumentJob } from "./extract";
import { loadVerificationRow } from "./internal";
import { DECIDED_STATUSES } from "./policy";

export interface InstantPipelineResult {
  verificationId: string;
  status: string;
  stage: string;
  evidenceReady: boolean;
  extractedCount: number;
  downstreamJobsRan: number;
  elapsedMs: number;
}

/**
 * Runs the entire verification decision + evidence + downstream handoff/request/auto-approval
 * chain synchronously in a single request instead of waiting across multiple polling ticks:
 *   1. Extract any pending uploaded documents for this verification.
 *   2. Run the deterministic eligibility decision engine (`decideVerificationJob`).
 *   3. If decided (`eligible` or `ineligible`), generate the signed Ed25519 JSON + PDF evidence pack (`generateEvidenceJob`).
 *   4. Drain due downstream jobs (`handoff.verification_updated`, `request.verification_updated`, webhooks, emails)
 *      within a tight wall-clock budget so standing auto-approval / external SGO bridges execute immediately.
 *   5. Publish realtime SSE updates on the verification (and linked handoff) channels.
 *
 * Fully idempotent and lock-safe: every step reuses the exact same transactional job functions.
 */
export async function runInstantVerificationPipeline(
  verificationId: string,
  opts: { drainDownstream?: boolean; maxDownstreamMs?: number } = {},
): Promise<InstantPipelineResult | null> {
  const started = performance.now();
  const db = await getDb();
  let v = await loadVerificationRow(db, verificationId);
  if (!v) return null;

  // 1. Synchronously extract any pending documents on this verification.
  let extractedCount = 0;
  const pendingDocs = await db
    .select({ id: schema.documents.id })
    .from(schema.documents)
    .where(and(eq(schema.documents.verificationId, v.id), inArray(schema.documents.status, ["uploaded", "extracting"]), isNull(schema.documents.removedAt)))
    .orderBy(asc(schema.documents.createdAt));

  for (const doc of pendingDocs) {
    await extractDocumentJob(doc.id);
    extractedCount++;
  }

  // 2. Run decision immediately if still submitted/processing.
  v = await loadVerificationRow(db, verificationId);
  if (!v) return null;
  if (v.status === "pending" && (v.stage === "submitted" || v.stage === "processing")) {
    await decideVerificationJob(v.id);
  }

  // 3. Generate signed evidence pack immediately when decided.
  v = await loadVerificationRow(db, verificationId);
  if (!v) return null;
  if (DECIDED_STATUSES.has(v.status) && (!v.evidencePdfObjectId || !v.evidenceJsonObjectId)) {
    await generateEvidenceJob(v.id);
  }

  // 4. Drain downstream cross-domain jobs (handoff sync, standing auto-approval, request sync, webhooks, emails).
  let downstreamJobsRan = 0;
  if (opts.drainDownstream !== false) {
    try {
      const cycle = await drainDueJobsNow({ maxRounds: 8, timeBudgetMs: opts.maxDownstreamMs ?? 3_500 });
      downstreamJobsRan = cycle.ran;
    } catch {
      // Background runner remains as durable fallback if an inline drain hits contention.
    }
  }

  v = await loadVerificationRow(db, verificationId);
  if (!v) return null;

  const evidenceReady = Boolean(v.evidencePdfObjectId && v.evidenceJsonObjectId);
  publishRealtime(realtimeChannel.verification(v.id), "verification.updated", {
    verificationId: v.id,
    status: v.status,
    stage: v.stage,
    evidenceReady,
  });
  if (v.handoffId) {
    publishRealtime(realtimeChannel.handoff(v.handoffId), "handoff.verification_progress", {
      handoffId: v.handoffId,
      verificationId: v.id,
      verificationStatus: v.status,
      evidenceReady,
    });
  }

  return {
    verificationId: v.id,
    status: v.status,
    stage: v.stage,
    evidenceReady,
    extractedCount,
    downstreamJobsRan,
    elapsedMs: Math.round(performance.now() - started),
  };
}
