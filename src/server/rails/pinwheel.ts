/**
 * Pinwheel Payroll Income adapter (RAIL_PROVIDER=pinwheel or RAIL_PROVIDER=auto).
 * REST over fetch using `X-API-SECRET` + `Pinwheel-Version: 2023-11-22`:
 *   - POST /v1/link_tokens                   → creates Link token for Pinwheel Link
 *   - GET  /v1/accounts/:id/tax_forms        → fetches W-2 tax forms
 *   - GET  /v1/accounts/:id/paystubs         → fetches pay stubs
 *   - DELETE /v1/accounts/:id                → removes connected payroll account
 *   - Webhook HMAC-SHA256                    → verifies `X-Pinwheel-Signature` + `X-Timestamp` BEFORE parsing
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

export const PINWHEEL_BASE_URLS = {
  sandbox: "https://sandbox.getpinwheel.com/v1",
  development: "https://development.getpinwheel.com/v1",
  production: "https://api.getpinwheel.com/v1",
} as const;

export const PINWHEEL_API_VERSION = "2023-11-22";

export interface PinwheelConfig {
  apiSecret: string;
  webhookSecret?: string | null;
  environment: "sandbox" | "development" | "production";
  fetch?: typeof fetch;
}

const pinwheelCompleteSchema = z.object({
  status: z.enum(["linked", "declined", "error"]).default("linked"),
  accountId: z.string().min(1).max(200).optional(),
  errorCode: z.string().max(120).optional(),
});

function parsePayFrequency(raw: string | null | undefined): RailPayFrequency | null {
  if (!raw) return null;
  const v = raw.toLowerCase();
  if (v === "weekly") return "weekly";
  if (v === "bi-weekly" || v === "biweekly") return "biweekly";
  if (v === "semi-monthly" || v === "semimonthly") return "semimonthly";
  if (v === "monthly") return "monthly";
  return null;
}

export class PinwheelRail implements RailProvider {
  readonly id = "pinwheel" as const;
  readonly displayName = "Pinwheel";
  readonly sandbox: boolean;
  readonly craPosture = "vendor_states_not_cra" as const;
  private readonly cfg: PinwheelConfig;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(cfg: PinwheelConfig) {
    this.cfg = cfg;
    this.sandbox = cfg.environment !== "production";
    this.baseUrl = PINWHEEL_BASE_URLS[cfg.environment];
    this.fetchImpl = cfg.fetch ?? globalThis.fetch;
  }

  private async request(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ raw: string; json: Record<string, unknown> }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers: {
          "X-API-SECRET": this.cfg.apiSecret,
          "Pinwheel-Version": PINWHEEL_API_VERSION,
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
          `Pinwheel ${path} failed with HTTP ${res.status}`,
          { retryable: res.status >= 500 || res.status === 429 },
        );
      }
      const json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      return { raw, json };
    } catch (e) {
      if (e instanceof RailProviderError) throw e;
      throw new RailProviderError("provider_unavailable", `Pinwheel ${path} network failure`, { retryable: true });
    } finally {
      clearTimeout(timer);
    }
  }

  async createLinkSession(input: CreateLinkSessionInput): Promise<CreateLinkSessionResult> {
    const { json } = await this.request("/link_tokens", {
      method: "POST",
      body: {
        end_user_id: input.connectionId,
        required_jobs: ["tax_forms", "paystubs"],
        language: input.locale,
      },
    });
    const data = (json.data && typeof json.data === "object" ? json.data : json) as Record<string, unknown>;
    const token = typeof data.token === "string" ? data.token : null;
    const id = typeof data.id === "string" ? data.id : input.connectionId;
    if (!token) throw new RailProviderError("provider_unavailable", "Pinwheel did not return a link token");
    return {
      externalId: id,
      client: {
        provider: "pinwheel",
        sandbox: this.sandbox,
        linkToken: token,
        expiration: typeof data.expires === "number" ? new Date(data.expires * 1000).toISOString() : null,
      },
    };
  }

  async completeLink(input: { connection: RailConnection; clientResult: unknown; at: Date }): Promise<CompleteLinkResult> {
    const parsed = pinwheelCompleteSchema.safeParse(input.clientResult ?? {});
    if (!parsed.success) throw badRequest("Invalid Pinwheel completion payload");
    if (parsed.data.status === "declined") return { outcome: "declined" };
    if (parsed.data.status === "error") {
      return {
        outcome: "failed",
        reason: parsed.data.errorCode === "employer_not_found" ? "employer_not_found" : "provider_unavailable",
        detail: parsed.data.errorCode ?? "pinwheel_link_error",
      };
    }
    const accountId = parsed.data.accountId;
    if (!accountId) throw badRequest("Missing Pinwheel accountId");
    return {
      outcome: "linked",
      externalId: accountId,
      accessToken: null,
      readiness: { type: "webhook", fallbackPollMs: RAIL_POLICY.webhookFallbackPollMs },
    };
  }

  async fetchIncomeReport(connection: RailConnection, ctx: FetchContext): Promise<FetchIncomeResult> {
    const accountId = connection.externalId;
    if (!accountId) throw new RailProviderError("connection_expired", "Missing Pinwheel account id");

    const [formsRes, stubsRes] = await Promise.all([
      this.request(`/accounts/${encodeURIComponent(accountId)}/tax_forms`),
      this.request(`/accounts/${encodeURIComponent(accountId)}/paystubs`),
    ]);

    const forms = Array.isArray(formsRes.json.data) ? (formsRes.json.data as Array<Record<string, unknown>>) : [];
    const stubs = Array.isArray(stubsRes.json.data) ? (stubsRes.json.data as Array<Record<string, unknown>>) : [];
    const sources: NormalizedIncomeSource[] = [];
    const warnings: string[] = [];

    for (const f of forms) {
      if (f.form_type && String(f.form_type).toLowerCase() !== "w2" && String(f.form_type).toLowerCase() !== "w-2") continue;
      const taxYear = Number(f.year ?? f.tax_year ?? 0);
      const wages =
        typeof f.wages_tips_other_compensation === "number"
          ? Math.round(f.wages_tips_other_compensation)
          : decimalToCents(f.wages_tips_other_compensation as string | number | null);
      const medicare =
        typeof f.medicare_wages_and_tips === "number"
          ? Math.round(f.medicare_wages_and_tips)
          : decimalToCents(f.medicare_wages_and_tips as string | number | null);
      if (Number.isInteger(taxYear) && wages !== null) {
        sources.push({
          type: "w2",
          employerName: typeof f.employer_name === "string" ? f.employer_name : null,
          grossAnnualCents: wages,
          taxYear,
          confidence: "high",
          note: `Form W-2 box 1 wages retrieved via Pinwheel for ${taxYear}.`,
          medicareWagesCents: medicare,
          payDate: null,
          payFrequency: null,
          ytdGrossCents: null,
          providerRef: typeof f.id === "string" ? f.id : null,
        });
      }
    }

    const rawStubs: RawPayStub[] = [];
    for (const s of stubs) {
      const payDate = typeof s.pay_date === "string" ? s.pay_date.slice(0, 10) : null;
      const ytdGrossCents = typeof s.gross_pay_ytd === "number" ? Math.round(s.gross_pay_ytd) : decimalToCents(s.gross_pay_ytd as string | null);
      if (payDate && ytdGrossCents !== null) {
        rawStubs.push({
          employerName: typeof s.employer_name === "string" ? s.employer_name : null,
          payDate,
          payFrequency: parsePayFrequency(typeof s.pay_frequency === "string" ? s.pay_frequency : null),
          ytdGrossCents,
          providerRef: typeof s.id === "string" ? s.id : null,
        });
      }
    }
    if (rawStubs.length > 0) {
      const stubResult = payStubSources(rawStubs, ctx.incomeYear, "medium");
      sources.push(...stubResult.sources);
      warnings.push(...stubResult.warnings);
    }

    const recordsSeen = forms.length + stubs.length;
    if (recordsSeen === 0) return { state: "pending", retryAfterMs: RAIL_POLICY.pollIntervalMs };

    const coverage = summarizeCoverage(sources, ctx.incomeYear);
    if (!coverage.incomeYearCovered) warnings.push(`Pinwheel returned ${recordsSeen} payroll record(s), but none closed ${ctx.incomeYear}.`);

    const report: NormalizedIncomeReport = {
      version: 1,
      provider: "pinwheel",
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
      providerResponseSha256: sha256Hex(`${formsRes.raw}\n${stubsRes.raw}`),
    };
    return { state: "ready", report };
  }

  async revoke(connection: RailConnection, ctx: { accessToken: string | null; onAccessTokenRevoked?: () => Promise<void> }): Promise<void> {
    if (!connection.externalId) return;
    try {
      await this.request(`/accounts/${encodeURIComponent(connection.externalId)}`, { method: "DELETE" });
    } catch (e) {
      if (e instanceof RailProviderError && e.reason === "employer_not_found") return;
      throw e;
    }
    await ctx.onAccessTokenRevoked?.();
  }

  async parseWebhook(rawBody: string, headers: { get(name: string): string | null }): Promise<RailWebhookEvent> {
    const secret = this.cfg.webhookSecret ?? this.cfg.apiSecret;
    const timestamp = headers.get("x-timestamp") ?? headers.get("X-Timestamp");
    const sigHeader = headers.get("x-pinwheel-signature") ?? headers.get("X-Pinwheel-Signature");
    if (!timestamp || !sigHeader) {
      throw new AppError("unauthenticated", "Missing Pinwheel webhook signature headers");
    }
    const provided = sigHeader.startsWith("v2=") ? sigHeader.slice(3) : sigHeader;
    const expected = createHmac("sha256", secret).update(`v2:${timestamp}:${rawBody}`, "utf8").digest("hex");
    if (provided.length !== expected.length || !timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"))) {
      throw new AppError("unauthenticated", "Invalid Pinwheel webhook signature");
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      throw badRequest("Malformed Pinwheel webhook JSON");
    }
    const eventName = typeof body.event === "string" ? body.event : "";
    const payload = (body.payload && typeof body.payload === "object" ? body.payload : {}) as Record<string, unknown>;
    const accountId = typeof payload.account_id === "string" ? payload.account_id : null;
    if (eventName === "tax_forms.added" || eventName === "paystubs.fully_synced" || eventName === "account.added") {
      return { externalId: accountId, event: "ready", detail: eventName };
    }
    if (eventName === "account.login_failed") {
      return { externalId: accountId, event: "failed", detail: eventName };
    }
    return { externalId: accountId, event: "ignored", detail: eventName || "unknown" };
  }
}

export function createPinwheelRail(cfg: PinwheelConfig): PinwheelRail {
  return new PinwheelRail(cfg);
}

export function pinwheelRailFromEnv(): PinwheelRail {
  const e = env();
  if (!e.PINWHEEL_API_SECRET) {
    throw new AppError("not_available", "Pinwheel is not configured (set PINWHEEL_API_SECRET).", { reason: "rail_not_configured" });
  }
  return new PinwheelRail({
    apiSecret: e.PINWHEEL_API_SECRET,
    webhookSecret: e.PINWHEEL_WEBHOOK_SECRET ?? null,
    environment: e.PINWHEEL_ENV,
  });
}
