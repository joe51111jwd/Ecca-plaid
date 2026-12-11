/**
 * Truv Payroll & Income Verification adapter (RAIL_PROVIDER=truv or RAIL_PROVIDER=auto).
 * REST over fetch using `X-Access-Client-Id` + `X-Access-Secret`:
 *   - POST /v1/users/                     → creates Truv user
 *   - POST /v1/users/:id/tokens/          → creates bridge_token for Truv Bridge
 *   - POST /v1/link-access-tokens/        → exchanges public_token for access_token + link_id
 *   - POST /v1/links/:id/income/report/   → retrieves structured W-2 & paystub income report
 *   - DELETE /v1/links/:id/               → removes Truv link
 *   - Webhook HMAC-SHA256                 → verifies `X-WEBHOOK-SIGN` header BEFORE parsing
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

export const TRUV_BASE_URLS = {
  sandbox: "https://prod.truv.com/v1",
  development: "https://prod.truv.com/v1",
  production: "https://prod.truv.com/v1",
} as const;

export interface TruvConfig {
  clientId: string;
  secret: string;
  webhookSecret?: string | null;
  environment: "sandbox" | "development" | "production";
  fetch?: typeof fetch;
}

const truvCompleteSchema = z.object({
  status: z.enum(["linked", "declined", "error"]).default("linked"),
  publicToken: z.string().min(1).max(500).optional(),
  errorCode: z.string().max(120).optional(),
});

function parsePayFrequency(raw: string | null | undefined): RailPayFrequency | null {
  if (!raw) return null;
  const v = raw.toLowerCase();
  if (v === "W" || v === "weekly") return "weekly";
  if (v === "B" || v === "biweekly") return "biweekly";
  if (v === "S" || v === "semimonthly") return "semimonthly";
  if (v === "M" || v === "monthly") return "monthly";
  return null;
}

export class TruvRail implements RailProvider {
  readonly id = "truv" as const;
  readonly displayName = "Truv";
  readonly sandbox: boolean;
  readonly craPosture = "vendor_states_not_cra" as const;
  private readonly cfg: TruvConfig;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(cfg: TruvConfig) {
    this.cfg = cfg;
    this.sandbox = cfg.environment !== "production";
    this.baseUrl = TRUV_BASE_URLS[cfg.environment];
    this.fetchImpl = cfg.fetch ?? globalThis.fetch;
  }

  private async request(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ raw: string; json: Record<string, unknown> }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers: {
          "X-Access-Client-Id": this.cfg.clientId,
          "X-Access-Secret": this.cfg.secret,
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
          `Truv ${path} failed with HTTP ${res.status}`,
          { retryable: res.status >= 500 || res.status === 429 },
        );
      }
      const json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      return { raw, json };
    } catch (e) {
      if (e instanceof RailProviderError) throw e;
      throw new RailProviderError("provider_unavailable", `Truv ${path} network failure`, { retryable: true });
    } finally {
      clearTimeout(timer);
    }
  }

  async createLinkSession(input: CreateLinkSessionInput): Promise<CreateLinkSessionResult> {
    const userRes = await this.request("/users/", {
      method: "POST",
      body: {
        external_user_id: input.connectionId,
        first_name: input.member.firstName,
        last_name: input.member.lastName,
      },
    });
    const userId = typeof userRes.json.id === "string" ? userRes.json.id : null;
    if (!userId) throw new RailProviderError("provider_unavailable", "Truv did not return a user id");

    const tokRes = await this.request(`/users/${encodeURIComponent(userId)}/tokens/`, {
      method: "POST",
      body: { product_type: "income", tracking_info: input.connectionId },
    });
    const bridgeToken = typeof tokRes.json.bridge_token === "string" ? tokRes.json.bridge_token : null;
    if (!bridgeToken) throw new RailProviderError("provider_unavailable", "Truv did not return a bridge_token");

    return {
      externalId: userId,
      client: {
        provider: "truv",
        sandbox: this.sandbox,
        bridgeToken,
      },
    };
  }

  async completeLink(input: { connection: RailConnection; clientResult: unknown; at: Date }): Promise<CompleteLinkResult> {
    const parsed = truvCompleteSchema.safeParse(input.clientResult ?? {});
    if (!parsed.success) throw badRequest("Invalid Truv completion payload");
    if (parsed.data.status === "declined") return { outcome: "declined" };
    if (parsed.data.status === "error") {
      return {
        outcome: "failed",
        reason: parsed.data.errorCode === "employer_not_found" ? "employer_not_found" : "provider_unavailable",
        detail: parsed.data.errorCode ?? "truv_bridge_error",
      };
    }
    if (!parsed.data.publicToken) throw badRequest("Missing Truv publicToken");

    const exchange = await this.request("/link-access-tokens/", {
      method: "POST",
      body: { public_token: parsed.data.publicToken },
    });
    const accessToken = typeof exchange.json.access_token === "string" ? exchange.json.access_token : null;
    const linkId = typeof exchange.json.link_id === "string" ? exchange.json.link_id : null;
    if (!accessToken || !linkId) throw new RailProviderError("provider_unavailable", "Truv token exchange failed");

    return {
      outcome: "linked",
      externalId: linkId,
      accessToken,
      readiness: { type: "immediate" },
    };
  }

  async fetchIncomeReport(connection: RailConnection, ctx: FetchContext): Promise<FetchIncomeResult> {
    if (!ctx.accessToken) throw new RailProviderError("connection_expired", "Missing Truv access token");

    const res = await this.request("/reports/income/", {
      method: "POST",
      body: { access_token: ctx.accessToken },
    });

    const employments = Array.isArray(res.json.employments) ? (res.json.employments as Array<Record<string, unknown>>) : [];
    const sources: NormalizedIncomeSource[] = [];
    const warnings: string[] = [];
    let recordsSeen = 0;

    for (const emp of employments) {
      const employerName = typeof (emp.company as Record<string, unknown> | undefined)?.name === "string"
        ? ((emp.company as Record<string, unknown>).name as string)
        : typeof emp.employer_name === "string"
          ? emp.employer_name
          : null;

      const w2s = Array.isArray(emp.w2s) ? (emp.w2s as Array<Record<string, unknown>>) : [];
      for (const w2 of w2s) {
        recordsSeen++;
        const taxYear = Number(w2.year ?? w2.tax_year ?? 0);
        const wages = decimalToCents(w2.wages as string | number | null);
        const medicare = decimalToCents(w2.medicare_wages as string | number | null);
        if (Number.isInteger(taxYear) && wages !== null) {
          sources.push({
            type: "w2",
            employerName,
            grossAnnualCents: wages,
            taxYear,
            confidence: "high",
            note: `Form W-2 box 1 wages retrieved via Truv for ${taxYear}.`,
            medicareWagesCents: medicare,
            payDate: null,
            payFrequency: null,
            ytdGrossCents: null,
            providerRef: typeof w2.id === "string" ? w2.id : null,
          });
        }
      }

      const statements = Array.isArray(emp.statements) ? (emp.statements as Array<Record<string, unknown>>) : [];
      const rawStubs: RawPayStub[] = [];
      for (const st of statements) {
        recordsSeen++;
        const payDate = typeof st.pay_date === "string" ? st.pay_date.slice(0, 10) : null;
        const ytdGrossCents = decimalToCents(st.gross_pay_ytd as string | number | null);
        if (payDate && ytdGrossCents !== null) {
          rawStubs.push({
            employerName,
            payDate,
            payFrequency: parsePayFrequency(typeof st.pay_frequency === "string" ? st.pay_frequency : null),
            ytdGrossCents,
            providerRef: typeof st.id === "string" ? st.id : null,
          });
        }
      }
      if (rawStubs.length > 0) {
        const stubResult = payStubSources(rawStubs, ctx.incomeYear, "medium");
        sources.push(...stubResult.sources);
        warnings.push(...stubResult.warnings);
      }
    }

    if (recordsSeen === 0) return { state: "pending", retryAfterMs: RAIL_POLICY.pollIntervalMs };

    const coverage = summarizeCoverage(sources, ctx.incomeYear);
    if (!coverage.incomeYearCovered) warnings.push(`Truv returned ${recordsSeen} payroll record(s), but none closed ${ctx.incomeYear}.`);

    const report: NormalizedIncomeReport = {
      version: 1,
      provider: "truv",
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
      providerResponseSha256: sha256Hex(res.raw),
    };
    return { state: "ready", report };
  }

  async revoke(connection: RailConnection, ctx: { accessToken: string | null; onAccessTokenRevoked?: () => Promise<void> }): Promise<void> {
    if (!connection.externalId) return;
    try {
      await this.request(`/links/${encodeURIComponent(connection.externalId)}/`, { method: "DELETE" });
    } catch (e) {
      if (e instanceof RailProviderError && e.reason === "employer_not_found") return;
      throw e;
    }
    await ctx.onAccessTokenRevoked?.();
  }

  async parseWebhook(rawBody: string, headers: { get(name: string): string | null }): Promise<RailWebhookEvent> {
    const secret = this.cfg.webhookSecret ?? this.cfg.secret;
    const sigHeader = headers.get("x-webhook-sign") ?? headers.get("X-WEBHOOK-SIGN");
    if (!sigHeader) throw new AppError("unauthenticated", "Missing X-WEBHOOK-SIGN header");
    const provided = sigHeader.startsWith("v1=") ? sigHeader.slice(3) : sigHeader;
    const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
    if (provided.length !== expected.length || !timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"))) {
      throw new AppError("unauthenticated", "Invalid Truv webhook signature");
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      throw badRequest("Malformed Truv webhook JSON");
    }
    const eventType = typeof body.event_type === "string" ? body.event_type : "";
    const linkId = typeof body.link_id === "string" ? body.link_id : null;
    if (eventType === "task-status-updated" && body.status === "done") {
      return { externalId: linkId, event: "ready", detail: `${eventType}:done` };
    }
    if (eventType === "task-status-updated" && (body.status === "login_error" || body.status === "mfa_error" || body.status === "config_error")) {
      return { externalId: linkId, event: "failed", detail: `${eventType}:${String(body.status)}` };
    }
    return { externalId: linkId, event: "ignored", detail: eventType || "unknown" };
  }
}

export function createTruvRail(cfg: TruvConfig): TruvRail {
  return new TruvRail(cfg);
}

export function truvRailFromEnv(): TruvRail {
  const e = env();
  if (!e.TRUV_CLIENT_ID || !e.TRUV_SECRET) {
    throw new AppError("not_available", "Truv is not configured (set TRUV_CLIENT_ID and TRUV_SECRET).", { reason: "rail_not_configured" });
  }
  return new TruvRail({
    clientId: e.TRUV_CLIENT_ID,
    secret: e.TRUV_SECRET,
    webhookSecret: e.TRUV_WEBHOOK_SECRET ?? null,
    environment: e.TRUV_ENV,
  });
}
