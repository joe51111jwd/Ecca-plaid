import { z } from "zod";
import { MS } from "@/lib/clock";
import type { JobHandlers, RecurringJob } from "@/server/jobs/types";
import { DISBURSEMENT_SWEEP_JOB, DISBURSEMENT_SYNC_JOB, sweepDisbursements, syncDisbursement } from "./sync";

const syncPayload = z.object({ disbursementId: z.string().min(1).max(128) });

/** Job handlers owned by this domain. Every handler is idempotent: a settled payment is never settled twice. */
export const jobHandlers: JobHandlers = {
  /** Asks the provider about a payout in flight and settles it, ends it, or leaves it for the sweep: `{ disbursementId }`. */
  [DISBURSEMENT_SYNC_JOB]: async (payload) => {
    await syncDisbursement(syncPayload.parse(payload).disbursementId);
  },
  /** Expires unanswered links and unused cards, retries unanswered payouts, syncs payouts in flight. */
  [DISBURSEMENT_SWEEP_JOB]: async () => {
    await sweepDisbursements();
  },
};

/** Scheduled work owned by this domain. */
export const recurringJobs: RecurringJob[] = [{ type: DISBURSEMENT_SWEEP_JOB, everyMs: MS.hour }];
