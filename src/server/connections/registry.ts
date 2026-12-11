import { eq, isNotNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { getNationalDatasetStats } from "@/engine/ami";
import { platformJwks } from "@/engine/evidence";
import { now } from "@/lib/clock";
import { env, jobsInline, usingEmbeddedDb } from "@/lib/env";
import { getJobStats } from "@/server/jobs";
import { inlineRunnerStatus } from "@/server/jobs/runner";
import { configuredRailProviderId, isRailConfigured } from "@/server/rails/providers";
import { RAIL_PROVIDER_IDS } from "@/server/rails/types";
import { getRealtimeStats } from "@/server/realtime";
import { PARTICIPATING_STATES_2027, PARTICIPATING_STATES_2027_AS_OF } from "@/server/sgos";

export type ConnectionStatus = "ready" | "sandbox" | "not_configured" | "degraded";
export type ConnectionCategory = "core" | "income_rails" | "payments_disbursements" | "sgo_automation" | "compliance_data";

export interface ConnectionProbe {
  id: string;
  name: string;
  category: ConnectionCategory;
  provider: string;
  status: ConnectionStatus;
  required: boolean;
  mode: "live" | "sandbox" | "local" | "unconfigured";
  latencyMs: number | null;
  summary: string;
  details: Record<string, string | number | boolean | null>;
}

export interface ConnectionsReport {
  ok: boolean;
  checkedAt: string;
  environment: string;
  summary: {
    total: number;
    ready: number;
    sandbox: number;
    notConfigured: number;
    degraded: number;
  };
  connections: ConnectionProbe[];
}

function roundMs(startedAt: number): number {
  return Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10);
}

/**
 * Probes every internal and external connection powering Passport's instant scholarship & checkout flow.
 * Never returns raw secrets or credentials; safe for `/admin/connections`, `/api/health?detail=1`, and CLI checks.
 */
export async function getConnectionsReport(): Promise<ConnectionsReport> {
  const e = env();
  const checkedAt = now().toISOString();
  const connections: ConnectionProbe[] = [];

  // 1. Database (Postgres / embedded PGlite)
  let dbHealthy = false;
  const dbStart = performance.now();
  try {
    const db = await getDb();
    await db.execute(sql`select 1 as ok`);
    dbHealthy = true;
    const embedded = usingEmbeddedDb();
    connections.push({
      id: "database",
      name: "Database",
      category: "core",
      provider: embedded ? "pglite (embedded)" : "postgresql",
      status: "ready",
      required: true,
      mode: embedded ? "local" : "live",
      latencyMs: roundMs(dbStart),
      summary: embedded ? "Embedded Postgres (PGlite) responding to queries." : "External PostgreSQL pool connected and responding.",
      details: { embedded, dataDir: embedded ? e.ECCA_DATA_DIR : null },
    });
  } catch (err) {
    connections.push({
      id: "database",
      name: "Database",
      category: "core",
      provider: usingEmbeddedDb() ? "pglite (embedded)" : "postgresql",
      status: "degraded",
      required: true,
      mode: usingEmbeddedDb() ? "local" : "live",
      latencyMs: roundMs(dbStart),
      summary: `Database unreachable: ${err instanceof Error ? err.message : String(err)}`,
      details: { embedded: usingEmbeddedDb() },
    });
  }

  // 2. Job Queue & Instant Runner
  if (dbHealthy) {
    const jobStart = performance.now();
    try {
      const [stats, runner] = await Promise.all([getJobStats(), Promise.resolve(inlineRunnerStatus())]);
      const inline = jobsInline();
      const degraded = stats.byStatus.dead > 0 || runner.consecutiveFailures > 0;
      connections.push({
        id: "jobs",
        name: "Job Queue & Instant Wake",
        category: "core",
        provider: inline ? "inline-runner (~15ms wake)" : "external-worker",
        status: degraded ? "degraded" : "ready",
        required: true,
        mode: inline ? "local" : "live",
        latencyMs: roundMs(jobStart),
        summary: degraded
          ? `${stats.byStatus.dead} dead job(s); inline runner failures: ${runner.consecutiveFailures}.`
          : `${stats.due} due, ${stats.byStatus.running} running, ${stats.scheduled} scheduled; instant wake enabled.`,
        details: {
          inlineEnabled: inline,
          inlineRunning: runner.running,
          due: stats.due,
          running: stats.byStatus.running,
          retrying: stats.retrying,
          dead: stats.byStatus.dead,
          succeeded: stats.byStatus.succeeded,
        },
      });
    } catch (err) {
      connections.push({
        id: "jobs",
        name: "Job Queue & Instant Wake",
        category: "core",
        provider: jobsInline() ? "inline-runner" : "external-worker",
        status: "degraded",
        required: true,
        mode: "local",
        latencyMs: roundMs(jobStart),
        summary: `Queue stats error: ${err instanceof Error ? err.message : String(err)}`,
        details: {},
      });
    }
  } else {
    connections.push({
      id: "jobs",
      name: "Job Queue & Instant Wake",
      category: "core",
      provider: jobsInline() ? "inline-runner" : "external-worker",
      status: "degraded",
      required: true,
      mode: "local",
      latencyMs: null,
      summary: "Skipped because database is unreachable.",
      details: {},
    });
  }

  // 3. Realtime SSE Bus
  const rt = getRealtimeStats();
  connections.push({
    id: "realtime",
    name: "Realtime SSE Stream Bus",
    category: "core",
    provider: "in-process SSE pub/sub",
    status: "ready",
    required: true,
    mode: "local",
    latencyMs: 0,
    summary: `${rt.activeSubscribers} active subscriber(s) across ${rt.activeChannels} channel(s); ${rt.publishedTotal} events published.`,
    details: {
      activeChannels: rt.activeChannels,
      activeSubscribers: rt.activeSubscribers,
      publishedTotal: rt.publishedTotal,
      handoffStream: "/api/realtime/handoff/[token]",
      verificationStream: "/api/realtime/verification/[id]",
    },
  });

  // 4. Encrypted Object Storage
  const s3Configured = Boolean(e.S3_BUCKET && e.S3_REGION && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY);
  const storageStatus: ConnectionStatus = e.STORAGE_PROVIDER === "local" ? "ready" : s3Configured ? "ready" : "degraded";
  connections.push({
    id: "storage",
    name: "Encrypted Object Storage",
    category: "core",
    provider: e.STORAGE_PROVIDER === "s3" ? `s3 (${e.S3_BUCKET ?? "unset"})` : "local AES-256-GCM",
    status: storageStatus,
    required: true,
    mode: e.STORAGE_PROVIDER === "s3" ? "live" : "local",
    latencyMs: null,
    summary:
      e.STORAGE_PROVIDER === "local"
        ? `Envelope-encrypted files under ${e.ECCA_DATA_DIR}/objects.`
        : s3Configured
          ? `S3 bucket ${e.S3_BUCKET} in ${e.S3_REGION} configured with envelope encryption.`
          : "STORAGE_PROVIDER=s3 selected, but S3_BUCKET / S3_REGION / credentials are incomplete.",
    details: {
      provider: e.STORAGE_PROVIDER,
      masterKeyConfigured: Boolean(e.ECCA_MASTER_KEY),
      s3Configured,
    },
  });

  // 5. Email Delivery
  let failedEmails = 0;
  if (dbHealthy) {
    try {
      const db = await getDb();
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.emails)
        .where(eq(schema.emails.status, "failed"));
      failedEmails = Number(row?.n ?? 0);
    } catch {
      // Non-fatal
    }
  }
  const emailDegraded = (e.EMAIL_PROVIDER === "resend" && !e.RESEND_API_KEY) || failedEmails > 0;
  connections.push({
    id: "email",
    name: "Email Delivery",
    category: "core",
    provider: e.EMAIL_PROVIDER === "resend" ? "Resend" : "Dev Outbox (/dev/mail)",
    status: emailDegraded ? "degraded" : e.EMAIL_PROVIDER === "resend" ? "ready" : "sandbox",
    required: false,
    mode: e.EMAIL_PROVIDER === "resend" ? "live" : "sandbox",
    latencyMs: null,
    summary:
      e.EMAIL_PROVIDER === "resend"
        ? e.RESEND_API_KEY
          ? `Resend configured (${failedEmails} failed outbox messages).`
          : "EMAIL_PROVIDER=resend selected, but RESEND_API_KEY is missing."
        : `Development outbox active at /dev/mail (${failedEmails} failed).`,
    details: {
      provider: e.EMAIL_PROVIDER,
      from: e.EMAIL_FROM,
      resendKeySet: Boolean(e.RESEND_API_KEY),
      failedEmails,
    },
  });

  // 6. Payments & Stripe Connect
  let connectedSgos = 0;
  let connectedBusinesses = 0;
  if (dbHealthy) {
    try {
      const db = await getDb();
      const [sgoRow] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.sgoProfiles)
        .where(isNotNull(schema.sgoProfiles.paymentsAccountId));
      const [bizRow] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.businessProfiles)
        .where(isNotNull(schema.businessProfiles.payoutAccountId));
      connectedSgos = Number(sgoRow?.n ?? 0);
      connectedBusinesses = Number(bizRow?.n ?? 0);
    } catch {
      // Non-fatal
    }
  }
  const stripeReady = Boolean(e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET);
  const paymentsStatus: ConnectionStatus =
    e.PAYMENTS_PROVIDER === "sandbox" ? "sandbox" : stripeReady ? "ready" : "degraded";
  connections.push({
    id: "payments_connect",
    name: "Payments & Stripe Connect",
    category: "payments_disbursements",
    provider: e.PAYMENTS_PROVIDER === "stripe" ? "Stripe + Connect" : "Sandbox Payments",
    status: paymentsStatus,
    required: false,
    mode: e.PAYMENTS_PROVIDER === "stripe" ? "live" : "sandbox",
    latencyMs: null,
    summary:
      e.PAYMENTS_PROVIDER === "stripe"
        ? stripeReady
          ? `Stripe live/test API configured. ${connectedSgos} SGO(s) and ${connectedBusinesses} business(es) connected.`
          : "PAYMENTS_PROVIDER=stripe selected, but STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET is missing."
        : `Sandbox processor active. ${connectedSgos} SGO(s) and ${connectedBusinesses} business(es) have Connect account IDs.`,
    details: {
      provider: e.PAYMENTS_PROVIDER,
      stripeSecretSet: Boolean(e.STRIPE_SECRET_KEY),
      stripeWebhookSecretSet: Boolean(e.STRIPE_WEBHOOK_SECRET),
      connectedSgos,
      connectedBusinesses,
    },
  });

  // 7. Multi-Rail Income Verification
  const configuredRails = RAIL_PROVIDER_IDS.filter((id) => isRailConfigured(id));
  const realRails = configuredRails.filter((id) => id !== "simulated");
  const resolvedTestRail = configuredRailProviderId("test");
  const explicitMissing = e.RAIL_PROVIDER !== "auto" && !isRailConfigured(e.RAIL_PROVIDER);
  const railStatus: ConnectionStatus = explicitMissing
    ? "degraded"
    : realRails.length > 0 && e.RAIL_PROVIDER !== "simulated"
      ? "ready"
      : "sandbox";
  connections.push({
    id: "income_rails",
    name: "Multi-Rail Income Verification",
    category: "income_rails",
    provider: e.RAIL_PROVIDER === "auto" ? `auto (active: ${resolvedTestRail})` : e.RAIL_PROVIDER,
    status: railStatus,
    required: false,
    mode: realRails.length > 0 && e.RAIL_PROVIDER !== "simulated" ? "live" : "sandbox",
    latencyMs: null,
    summary: explicitMissing
      ? `RAIL_PROVIDER=${e.RAIL_PROVIDER} selected, but credentials are missing.`
      : `Configured rails: ${configuredRails.join(", ")}. Active mode: ${e.RAIL_PROVIDER}.`,
    details: {
      configuredMode: e.RAIL_PROVIDER,
      plaidConfigured: isRailConfigured("plaid"),
      argyleConfigured: isRailConfigured("argyle"),
      pinwheelConfigured: isRailConfigured("pinwheel"),
      truvConfigured: isRailConfigured("truv"),
      simulatedAvailable: true,
      webhookRoutes: "/api/webhooks/{plaid,argyle,pinwheel,truv}",
    },
  });

  // 8. Disbursement Providers (Issuing, Connect Payouts, AP Partner, Sandbox)
  let totalDisbursements = 0;
  if (dbHealthy) {
    try {
      const db = await getDb();
      const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.disbursements);
      totalDisbursements = Number(row?.n ?? 0);
    } catch {
      // Non-fatal
    }
  }
  let disbStatus: ConnectionStatus = "sandbox";
  let disbSummary = `Sandbox card issuing & vendor payouts active (${totalDisbursements} disbursement rows).`;
  if (e.DISBURSEMENTS_PROVIDER === "disabled") {
    disbStatus = "not_configured";
    disbSummary = "Electronic card/payout partner disabled; recorded SGO bank checks/ACH remain available.";
  } else if (e.DISBURSEMENTS_PROVIDER === "stripe_issuing") {
    disbStatus = e.STRIPE_SECRET_KEY ? "ready" : "degraded";
    disbSummary = e.STRIPE_SECRET_KEY
      ? "Stripe Issuing single-use merchant-locked virtual cards ready."
      : "DISBURSEMENTS_PROVIDER=stripe_issuing requires STRIPE_SECRET_KEY.";
  } else if (e.DISBURSEMENTS_PROVIDER === "stripe_connect") {
    disbStatus = e.STRIPE_SECRET_KEY ? "ready" : "degraded";
    disbSummary = e.STRIPE_SECRET_KEY
      ? "Stripe Connect vendor transfers ready."
      : "DISBURSEMENTS_PROVIDER=stripe_connect requires STRIPE_SECRET_KEY.";
  } else if (e.DISBURSEMENTS_PROVIDER === "ap_payout") {
    const okAp = Boolean(e.AP_PAYOUT_BASE_URL && e.AP_PAYOUT_API_KEY);
    disbStatus = okAp ? "ready" : "degraded";
    disbSummary = okAp
      ? `Embedded AP payout partner (${e.AP_PAYOUT_PROVIDER_NAME}) configured with webhook /api/webhooks/disbursements.`
      : "DISBURSEMENTS_PROVIDER=ap_payout requires AP_PAYOUT_BASE_URL and AP_PAYOUT_API_KEY.";
  }
  connections.push({
    id: "disbursements",
    name: "Card Issuing & Vendor Payouts",
    category: "payments_disbursements",
    provider: e.DISBURSEMENTS_PROVIDER,
    status: disbStatus,
    required: false,
    mode:
      e.DISBURSEMENTS_PROVIDER === "disabled"
        ? "unconfigured"
        : e.DISBURSEMENTS_PROVIDER === "sandbox"
          ? "sandbox"
          : "live",
    latencyMs: null,
    summary: disbSummary,
    details: {
      provider: e.DISBURSEMENTS_PROVIDER,
      totalDisbursements,
      apWebhookSecretSet: Boolean(e.AP_PAYOUT_WEBHOOK_SECRET),
    },
  });

  // 9. SGO Standing Auto-Approval Pools
  let enabledPolicies = 0;
  let totalCapCents = 0;
  let totalReservedCents = 0;
  if (dbHealthy) {
    try {
      const db = await getDb();
      const rows = await db
        .select({
          budgetCapCents: schema.sgoAutoApprovalPolicies.budgetCapCents,
          budgetReservedCents: schema.sgoAutoApprovalPolicies.budgetReservedCents,
        })
        .from(schema.sgoAutoApprovalPolicies)
        .where(eq(schema.sgoAutoApprovalPolicies.enabled, true));
      enabledPolicies = rows.length;
      for (const r of rows) {
        totalCapCents += r.budgetCapCents;
        totalReservedCents += r.budgetReservedCents;
      }
    } catch {
      // Non-fatal
    }
  }
  connections.push({
    id: "auto_approval",
    name: "SGO Standing Auto-Approval Pools",
    category: "sgo_automation",
    provider: "atomic FOR UPDATE budget pool",
    status: enabledPolicies > 0 ? "ready" : "not_configured",
    required: false,
    mode: enabledPolicies > 0 ? "live" : "unconfigured",
    latencyMs: null,
    summary:
      enabledPolicies > 0
        ? `${enabledPolicies} SGO policy pool(s) enabled · $${Math.round((totalCapCents - totalReservedCents) / 100).toLocaleString()} remaining of $${Math.round(totalCapCents / 100).toLocaleString()}.`
        : "No SGOs have opted into standing auto-approval yet (disabled by default).",
    details: {
      enabledPolicies,
      totalCapCents,
      totalReservedCents,
      remainingCents: Math.max(0, totalCapCents - totalReservedCents),
    },
  });

  // 10. External SGO Platform Connectors (SFT / ClassWallet / Webhook / Sandbox Instant)
  let activeConnectors = 0;
  let erroredConnectors = 0;
  let sandboxConnectors = 0;
  if (dbHealthy) {
    try {
      const db = await getDb();
      const rows = await db.select().from(schema.sgoConnectors).where(eq(schema.sgoConnectors.status, "active"));
      activeConnectors = rows.length;
      erroredConnectors = rows.filter((r) => Boolean(r.lastError)).length;
      sandboxConnectors = rows.filter((r) => r.kind === "sandbox_instant").length;
    } catch {
      // Non-fatal
    }
  }
  const connectorStatus: ConnectionStatus =
    erroredConnectors > 0
      ? "degraded"
      : activeConnectors > sandboxConnectors
        ? "ready"
        : activeConnectors > 0
          ? "sandbox"
          : "not_configured";
  connections.push({
    id: "sgo_connectors",
    name: "External SGO Platform Bridges",
    category: "sgo_automation",
    provider: "SFT / ClassWallet / Webhook / Sandbox",
    status: connectorStatus,
    required: false,
    mode:
      activeConnectors > sandboxConnectors
        ? "live"
        : activeConnectors > 0
          ? "sandbox"
          : "unconfigured",
    latencyMs: null,
    summary:
      activeConnectors > 0
        ? `${activeConnectors} active bridge(s) (${sandboxConnectors} sandbox, ${erroredConnectors} with errors).`
        : "No external SGO platform bridges configured yet (configure under /sgo/settings).",
    details: {
      activeConnectors,
      sandboxConnectors,
      erroredConnectors,
      sftEnvConfigured: Boolean(e.SFT_API_BASE_URL && e.SFT_API_KEY),
      classWalletEnvConfigured: Boolean(e.CLASSWALLET_API_BASE_URL && e.CLASSWALLET_API_KEY),
      callbackRoute: "/api/webhooks/sgo-connector/[connectorId]",
    },
  });

  // 11. Nationwide HUD FY26 Limits, 31 Participating States & Optional Vision OCR
  const nationalStats = getNationalDatasetStats();
  connections.push({
    id: "ami_and_states",
    name: "Nationwide HUD FY26 & 2027 States",
    category: "compliance_data",
    provider: `${nationalStats.version} + IRS list (${PARTICIPATING_STATES_2027_AS_OF})`,
    status: "ready",
    required: true,
    mode: "live",
    latencyMs: 0,
    summary: `${nationalStats.countyCount.toLocaleString()} counties across ${nationalStats.stateCount} states/DC; ${PARTICIPATING_STATES_2027.length} advance-election states for 2027.`,
    details: {
      tableVersion: nationalStats.version,
      effectiveDate: nationalStats.effectiveDate,
      countyCount: nationalStats.countyCount,
      stateCount: nationalStats.stateCount,
      participatingStates2027: PARTICIPATING_STATES_2027.length,
      anthropicVisionEnabled: Boolean(e.ANTHROPIC_API_KEY),
      previewEndpoint: "/api/embed/eligibility-preview",
    },
  });

  // 12. Evidence Signing Keys (Ed25519 JWKS) & Outbound Standard Webhooks
  let activeWebhooks = 0;
  if (dbHealthy) {
    try {
      const db = await getDb();
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.webhookEndpoints)
        .where(eq(schema.webhookEndpoints.status, "active"));
      activeWebhooks = Number(row?.n ?? 0);
    } catch {
      // Non-fatal
    }
  }
  try {
    const jwks = platformJwks();
    const rawKid = jwks.keys[0]?.kid;
    const kid = typeof rawKid === "string" ? rawKid : null;
    connections.push({
      id: "signing_and_webhooks",
      name: "Ed25519 Signing & Outbound Webhooks",
      category: "compliance_data",
      provider: e.EVIDENCE_SIGNING_PRIVATE_KEY ? "Ed25519 (env key)" : "Ed25519 (local dev key)",
      status: jwks.keys.length > 0 ? "ready" : "degraded",
      required: true,
      mode: e.EVIDENCE_SIGNING_PRIVATE_KEY ? "live" : "local",
      latencyMs: 0,
      summary: `JWKS active (kid: ${kid ?? "none"}); ${activeWebhooks} active outbound webhook endpoint(s).`,
      details: {
        jwksKeyCount: jwks.keys.length,
        activeKeyId: kid,
        envSigningKeySet: Boolean(e.EVIDENCE_SIGNING_PRIVATE_KEY),
        activeWebhookEndpoints: activeWebhooks,
        jwksRoute: "/.well-known/jwks.json",
      },
    });
  } catch (err) {
    connections.push({
      id: "signing_and_webhooks",
      name: "Ed25519 Signing & Outbound Webhooks",
      category: "compliance_data",
      provider: "Ed25519",
      status: "degraded",
      required: true,
      mode: "local",
      latencyMs: null,
      summary: `Signing key error: ${err instanceof Error ? err.message : String(err)}`,
      details: { activeWebhookEndpoints: activeWebhooks },
    });
  }

  const summary = {
    total: connections.length,
    ready: connections.filter((c) => c.status === "ready").length,
    sandbox: connections.filter((c) => c.status === "sandbox").length,
    notConfigured: connections.filter((c) => c.status === "not_configured").length,
    degraded: connections.filter((c) => c.status === "degraded").length,
  };
  const ok = !connections.some((c) => c.required && c.status === "degraded");

  return {
    ok,
    checkedAt,
    environment: e.NODE_ENV,
    summary,
    connections,
  };
}
