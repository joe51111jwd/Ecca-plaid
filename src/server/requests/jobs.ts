import { z } from "zod";
import { MS } from "@/lib/clock";
import type { JobHandlers, RecurringJob } from "@/server/jobs/types";
import { REQUEST_VERIFICATION_UPDATED_JOB } from "@/server/verifications";
import { expireStaleRequests, REQUEST_EXPIRE_JOB } from "./expiry";
import { REQUEST_RECEIPT_REMINDERS_JOB, sendReceiptReminders } from "./receipts";
import { applyVerificationToRequest } from "./sync";

const id = z.string().min(1).max(128);
const updatedPayload = z.object({ requestId: id, verificationId: id });

/** Job handlers owned by this domain. Keys are job type names. Every handler is idempotent and safe to retry. */
export const jobHandlers: JobHandlers = {
  /** Moves a submitted request along after its verification changed: `{ requestId, verificationId }`. */
  [REQUEST_VERIFICATION_UPDATED_JOB]: async (payload) => {
    await applyVerificationToRequest(updatedPayload.parse(payload));
  },
  /** Expires stale drafts and unanswered questions. */
  [REQUEST_EXPIRE_JOB]: async () => {
    await expireStaleRequests();
  },
  /** Emails receipt reminders and marks receipts overdue (each stage at most once per request). */
  [REQUEST_RECEIPT_REMINDERS_JOB]: async () => {
    await sendReceiptReminders();
  },
};

/** Scheduled work owned by this domain. */
export const recurringJobs: RecurringJob[] = [
  { type: REQUEST_EXPIRE_JOB, everyMs: MS.hour },
  { type: REQUEST_RECEIPT_REMINDERS_JOB, everyMs: MS.hour },
];
