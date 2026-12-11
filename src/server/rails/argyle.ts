/**
 * Argyle Payroll Income adapter (RAIL_PROVIDER=argyle or RAIL_PROVIDER=auto).
 * REST over fetch using Basic auth (API key + API secret) against Argyle v2 endpoints:
 *   - POST /v2/users           → creates user + short-lived user_token for Argyle Link
 *   - GET  /v2/forms?user=...  → fetches W-2 tax forms for the income year
 *   - GET  /v2/payouts?user=.. → fetches pay stubs for YTD gross fallback
 *   - DELETE /v2/users/:id     → revokes user access
 *   - Webhook HMAC-SHA512      → verifies `X-Argyle-Signature` header before parsing payload
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sha256Hex } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, badRequest } from "@/lib/errors";
import { decimalToCents, payStubSources, summarizeCoverage, type RawPayStub } from "./normalize";
import { RAIL_POLICY } from "./policy";
import {
  RailProviderError,
  type CompleteLinkResult,
  type CreateLinkSessionInput,
  type CreateLinkSessionResult,
  type FetchContext,
  type FetchIncomeResult,
  type NormalizedIncomeReport,
  type NormalizedIncomeSource,
  type RailConnection,
  type RailPayFrequency,
  type RailProvider,
  type RailWebhookEvent,
} from "./types";

export const ARGYLE_BASE_URLS = {
  sandbox: "https://api-sandbox.argyle.com/v2",
  production: "https://api.argyle.com/v2",
} as const;

export interface ArgyleConfig {
  apiKey: string;
  apiSecret: string;
  webhookSecret?: string | null;
  environment: "sandbox" | "production";
  fetch?: typeof fetch;
}

const argyleCompleteSchema = z.object({
  status: z.enum(["linked", "declined", "error"]).default("linked"),
  accountId: z.string().min(1).max(200).optional(),
  userId: z.string().min(1).max(200).optional(),
  errorCode: z.string().max(120).optional(),
});

function parsePayFrequency(raw: string | null | undefined): RailPayFrequency | null {
  if (!raw) return null;
  const v = raw.toLowerCase();
  if (v === "weekly") return "weekly";
  if (v === "biweekly") return "biweekly";
  if (v === "semimonthly") return "semimonthly";
  if (v === "monthly") return "monthly";
  return null;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (cleanA.length !== cleanB.length || cleanA.length === 0) return false;
  return timingSafeEqual(Buffer.from(cleanA, "utf8"), Buffer.from(cleanB, "utf8"));
}

export class ArgyleRail implements RailProvider {
  readonly id = "argyle" as const;
  readonly displayName = "Argyle";
  readonly sandbox: boolean;
  readonly craPosture = "vendor_states_not_cra" as const;
  private readonly cfg: ArgyleConfig;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(cfg: ArgyleConfig) {
    this.cfg = cfg;
    this.sandbox = cfg.environment !== "production";
    this.baseUrl = ARGYLE_BASE_URLS[cfg.environment];
    this.fetchImpl = cfg.fetch ?? globalThis.fetch;
  }

  private authHeader(): string {
    return `Basic ${Buffer.from(`${this.cfg.apiKey}:${this.cfg.apiSecret}`, "utf8").toString("base64")}`;
  }

  private async request(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ raw: string; json: Record<string, unknown> }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers: {
          Authorization: this.authHeader(),
          Accept: "application/json",
          ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: controller.signal,
      });
      const raw = await res.text();
      if (!res.ok) {
        throw new RailProviderError(
          res.status === 404 ? "employer_not_found" : "provider_unavailable",
          `Argyle ${path} failed with HTTP ${res.status}`,
          { retryable: res.status >= 500 || res.status === 429 },
        );
      }
      const json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      return { raw, json };
    } catch (e) {
      if (e instanceof RailProviderError) throw e;
      throw new RailProviderError("provider_unavailable", `Argyle ${path} network failure`, { retryable: true });
    } finally {
      clearTimeout(timer);
    }
  }

  async createLinkSession(input: CreateLinkSessionInput): Promise<CreateLinkSessionResult> {
    const { json } = await this.request("/users", {
      method: "POST",
      body: { external_id: input.connectionId },
    });
    const userId = typeof json.id === "string" ? json.id : null;
    const userToken = typeof json.user_token === "string" ? json.user_token : null;
    if (!userId || !userToken) {
      throw new RailProviderError("provider_unavailable", "Argyle did not return a user_token", { retryable: false });
    }
    return {
      externalId: userId,
      client: {
        provider: "argyle",
        sandbox: this.sandbox,
        userToken,
        linkKey: this.cfg.apiKey,
        apiHost: this.baseUrl,
      },
    };
  }

  async completeLink(input: { connection: RailConnection; clientResult: unknown; at: Date }): Promise<CompleteLinkResult> {
    const parsed = argyleCompleteSchema.safeParse(input.clientResult ?? {});
    if (!parsed.success) throw badRequest("Invalid Argyle completion payload");
    if (parsed.data.status === "declined") return { outcome: "declined" };
    if (parsed.data.status === "error") {
      return {
        outcome: "failed",
        reason: parsed.data.errorCode === "employer_not_found" ? "employer_not_found" : "provider_unavailable",
        detail: parsed.data.errorCode ?? "argyle_link_error",
      };
    }
    const externalId = parsed.data.userId ?? input.connection.externalId;
    if (!externalId) throw badRequest("Missing Argyle user id");
    return {
      outcome: "linked",
      externalId,
      accessToken: parsed.data.accountId ?? null,
      readiness: { type: "webhook", fallbackPollMs: RAIL_POLICY.webhookFallbackPollMs },
    };
  }

  async fetchIncomeReport(connection: RailConnection, ctx: FetchContext): Promise<FetchIncomeResult> {
    const userId = connection.externalId;
    if (!userId) throw new RailProviderError("connection_expired", "Missing Argyle user id");

    const [formsRes, payoutsRes] = await Promise.all([
      this.request(`/forms?user=${encodeURIComponent(userId)}&form_type=w2`),
      this.request(`/payouts?user=${encodeURIComponent(userId)}&limit=100`),
    ]);

    const forms = Array.isArray(formsRes.json.results) ? (formsRes.json.results as Array<Record<string, unknown>>) : [];
    const payouts = Array.isArray(payoutsRes.json.results) ? (payoutsRes.json.results as Array<Record<string, unknown>>) : [];
    const sources: NormalizedIncomeSource[] = [];
    const warnings: string[] = [];

    for (const f of forms) {
      const taxYear = Number(f.tax_year ?? f.year ?? 0);
      const wages = decimalToCents((f.wages_tips_other_compensation ?? f.wages ?? (f.data as Record<string, unknown> | undefined)?.wages_tips_other_compensation) as string | number | null);
      const medicare = decimalToCents((f.medicare_wages_and_tips ?? (f.data as Record<string, unknown> | undefined)?.medicare_wages_and_tips) as string | number | null);
      if (Number.isInteger(taxYear) && wages !== null) {
        sources.push({
          type: "w2",
          employerName: typeof f.employer_name === "string" ? f.employer_name : typeof f.employer === "string" ? f.employer : null,
          grossAnnualCents: wages,
          taxYear,
          confidence: "high",
          note: `Form W-2 box 1 wages retrieved via Argyle for ${taxYear}.`,
          medicareWagesCents: medicare,
          payDate: null,
          payFrequency: null,
          ytdGrossCents: null,
          providerRef: typeof f.id === "string" ? f.id : null,
        });
      }
    }

    const rawStubs: RawPayStub[] = [];
    for (const p of payouts) {
      const payDate = typeof p.payout_date === "string" ? p.payout_date.slice(0, 10) : null;
      const ytd = decimalToCents((p.gross_pay_ytd ?? (p.gross_pay as Record<string, unknown> | undefined)?.ytd) as string | number | null);
      if (payDate && ytd !== null) {
        rawStubs.push({
          employerName: typeof p.employer === "string" ? p.employer : null,
          payDate,
          payFrequency: parsePayFrequency(typeof p.pay_cycle === "string" ? p.pay_cycle : null),
          ytdGrossCents: ytd,
          providerRef: typeof p.id === "string" ? p.id : null,
        });
      }
    }

    if (rawStubs.length > 0) {
      const stubResult = payStubSources(rawStubs, ctx.incomeYear, "medium");
      sources.push(...stubResult.sources);
      warnings.push(...stubResult.warnings);
    }

    const recordsSeen = forms.length + payouts.length;
    if (recordsSeen === 0) {
      return { state: "pending", retryAfterMs: RAIL_POLICY.pollIntervalMs };
    }

    const coverage = summarizeCoverage(sources, ctx.incomeYear);
    if (!coverage.incomeYearCovered) {
      warnings.push(`Argyle returned ${recordsSeen} payroll record(s), but none closed ${ctx.incomeYear}.`);
    }

    const report: NormalizedIncomeReport = {
      version: 1,
      provider: "argyle",
      kind: "payroll",
      sandbox: this.sandbox,
      retrievedAt: ctx.retrievedAt.toISOString(),
      incomeYear: ctx.incomeYear,
      person: { name: `${ctx.member.firstName} ${ctx.member.lastName}`.trim() || null },
      sources,
      coverage,
      dataBasis: "payroll_gross",
      recordsSeen,
      warnings,
      providerResponseSha256: sha256Hex(`${formsRes.raw}\n${payoutsRes.raw}`),
    };
    return { state: "ready", report };
  }

  async revoke(connection: RailConnection, ctx: { accessToken: string | null; onAccessTokenRevoked?: () => Promise<void> }): Promise<void> {
    if (!connection.externalId) return;
    try {
      await this.request(`/users/${encodeURIComponent(connection.externalId)}`, { method: "DELETE" });
    } catch (e) {
      if (e instanceof RailProviderError && e.reason === "employer_not_found") return;
      throw e;
    }
    await ctx.onAccessTokenRevoked?.();
  }

  async parseWebhook(rawBody: string, headers: { get(name: string): string | null }): Promise<RailWebhookEvent> {
    const secret = this.cfg.webhookSecret;
    if (!secret) throw new AppError("unauthenticated", "Argyle webhook secret is not configured");
    const sig = headers.get("x-argyle-signature") ?? headers.get("X-Argyle-Signature");
    if (!sig) throw new AppError("unauthenticated", "Missing X-Argyle-Signature header");
    const expected = createHmac("sha512", secret).update(rawBody, "utf8").digest("hex");
    if (!timingSafeHexEqual(sig, expected)) {
      throw new AppError("unauthenticated", "Invalid Argyle webhook signature");
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      throw badRequest("Malformed Argyle webhook JSON");
    }
    const eventName = typeof body.event === "string" ? body.event : "";
    const data = (body.data && typeof body.data === "object" ? body.data : {}) as Record<string, unknown>;
    const userId = typeof data.user === "string" ? data.user : typeof body.user === "string" ? body.user : null;

    if (eventName === "forms.fully_synced" || eventName === "payouts.fully_synced" || eventName === "accounts.connected") {
      return { externalId: userId, event: "ready", detail: eventName };
    }
    if (eventName === "accounts.failed" || eventName === "accounts.connection_failed") {
      return { externalId: userId, event: "failed", detail: eventName };
    }
    return { externalId: userId, event: "ignored", detail: eventName || "unknown" };
  }
}

export function createArgyleRail(cfg: ArgyleConfig): ArgyleRail {
  return new ArgyleRail(cfg);
}

export function argyleRailFromEnv(): ArgyleRail {
  const e = env();
  if (!e.ARGYLE_API_KEY || !e.ARGYLE_API_SECRET) {
    throw new AppError("not_available", "Argyle is not configured (set ARGYLE_API_KEY and ARGYLE_API_SECRET).", { reason: "rail_not_configured" });
  }
  return new ArgyleRail({
    apiKey: e.ARGYLE_API_KEY,
    apiSecret: e.ARGYLE_API_SECRET,
    webhookSecret: e.ARGYLE_WEBHOOK_SECRET ?? null,
    environment: e.ARGYLE_ENV,
  });
}
