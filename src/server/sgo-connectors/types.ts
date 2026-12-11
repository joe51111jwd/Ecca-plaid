import type { Mode, SgoConnectorKind } from "@/db/schema";

export interface SgoConnectorDispatchPayload {
  handoffId: string;
  sgoOrgId: string;
  businessName: string;
  bookingRef: string;
  bookingDescription: string | null;
  bookingAmountCents: number;
  expenseCategory: string | null;
  verificationId: string;
  verificationStatus: "eligible";
  evidenceRecordSha256: string | null;
  callbackUrl: string;
  mode: Mode;
}

export interface SgoConnectorDecisionResponse {
  status: "approved" | "declined" | "pending";
  externalRequestId: string;
  awardAmountCents?: number | null;
  reason?: string | null;
  raw?: Record<string, unknown>;
}

export interface SgoConnectorDispatchConfig {
  connectorId: string;
  kind: SgoConnectorKind;
  endpointUrl: string | null;
  apiKey: string | null;
  webhookSecret: string | null;
  config: Record<string, unknown>;
  fetch?: typeof fetch;
}

export interface SgoConnectorCallbackPayload {
  externalRequestId?: string | null;
  handoffId?: string | null;
  status: "approved" | "declined";
  awardAmountCents?: number | null;
  reason?: string | null;
}
