"use server";

import { revalidatePath } from "next/cache";
import { roleAtLeast } from "@/server/auth";
import { startStripeConnectOnboarding } from "@/server/payments";
import { upsertAutoApprovalPolicy } from "@/server/routing";
import { createSgoConnector, setSgoConnectorStatus } from "@/server/sgo-connectors";
import { SGO_PATHS } from "@/features/sgo/nav";
import { MANAGE_ROLE } from "@/features/sgo/policy";
import { requireSgoActor } from "@/features/sgo/server/context";

export async function saveAutoApprovalPolicyAction(formData: FormData) {
  const ctx = await requireSgoActor();
  if (!roleAtLeast(ctx.role, MANAGE_ROLE)) return;
  const enabled = formData.get("enabled") === "on" || formData.get("enabled") === "true";
  const budgetCapDollars = Number(formData.get("budgetCapDollars") ?? "0");
  const maxAwardDollars = Number(formData.get("maxAwardDollars") ?? "0");
  const maxPerStudentDollars = Number(formData.get("maxPerStudentDollars") ?? "0");
  const autoIssueDisbursement = formData.get("autoIssueDisbursement") === "on";
  const authorizationNote = String(formData.get("authorizationNote") ?? "").trim() || null;

  await upsertAutoApprovalPolicy(
    ctx.org.id,
    ctx.mode,
    {
      enabled,
      budgetCapCents: Math.max(0, Math.round(budgetCapDollars * 100)),
      maxAwardCents: Math.max(0, Math.round(maxAwardDollars * 100)),
      maxPerStudentYearCents: Math.max(0, Math.round(maxPerStudentDollars * 100)),
      autoIssueDisbursement,
      authorizationNote,
    },
    { type: "user", userId: ctx.user.id },
  );
  revalidatePath(SGO_PATHS.settings);
}

export async function createSgoConnectorAction(formData: FormData) {
  const ctx = await requireSgoActor();
  if (!roleAtLeast(ctx.role, MANAGE_ROLE)) return;
  const kind = String(formData.get("kind") ?? "sandbox_instant") as "sft_bridge" | "classwallet_bridge" | "webhook_bridge" | "sandbox_instant";
  const name = String(formData.get("name") ?? "").trim() || "External SGO Connector";
  const endpointUrl = String(formData.get("endpointUrl") ?? "").trim() || null;
  const apiKey = String(formData.get("apiKey") ?? "").trim() || null;
  await createSgoConnector(
    ctx.org.id,
    ctx.mode,
    { kind, name, endpointUrl, apiKey },
    { type: "user", userId: ctx.user.id },
  );
  revalidatePath(SGO_PATHS.settings);
}

export async function toggleSgoConnectorAction(formData: FormData) {
  const ctx = await requireSgoActor();
  if (!roleAtLeast(ctx.role, MANAGE_ROLE)) return;
  const connectorId = String(formData.get("connectorId") ?? "");
  const nextStatus = formData.get("nextStatus") === "active" ? "active" : "disabled";
  await setSgoConnectorStatus(ctx.org.id, connectorId, nextStatus, { type: "user", userId: ctx.user.id });
  revalidatePath(SGO_PATHS.settings);
}

export async function startSgoConnectAction() {
  const ctx = await requireSgoActor();
  if (!roleAtLeast(ctx.role, MANAGE_ROLE)) return;
  await startStripeConnectOnboarding({
    orgId: ctx.org.id,
    orgKind: "sgo",
    actor: { type: "user", id: ctx.user.id },
  });
  revalidatePath(SGO_PATHS.settings);
}
