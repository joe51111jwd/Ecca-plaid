import type { Mode } from "@/db/schema";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { argyleRailFromEnv, type ArgyleRail } from "./argyle";
import { SIMULATED_PROVIDER_NAME } from "./copy";
import { pinwheelRailFromEnv, type PinwheelRail } from "./pinwheel";
import { plaidRailFromEnv, type PlaidRail } from "./plaid";
import { simulatedRail } from "./simulated";
import { truvRailFromEnv, type TruvRail } from "./truv";
import type { RailProvider, RailProviderId } from "./types";

/** Static facts about each provider, available without its credentials (for views and the evidence trail). */
export const RAIL_PROVIDER_INFO: Readonly<Record<RailProviderId, { displayName: string; craPosture: RailProvider["craPosture"] }>> = Object.freeze({
  simulated: { displayName: SIMULATED_PROVIDER_NAME, craPosture: "not_applicable" },
  // Plaid's own statement: "Income is a product of Plaid Inc., which is not a consumer reporting agency" (fact 53).
  plaid: { displayName: "Plaid", craPosture: "vendor_states_not_cra" },
  argyle: { displayName: "Argyle", craPosture: "vendor_states_not_cra" },
  pinwheel: { displayName: "Pinwheel", craPosture: "vendor_states_not_cra" },
  truv: { displayName: "Truv", craPosture: "vendor_states_not_cra" },
});

/** Failover order when `RAIL_PROVIDER=auto`: direct payroll aggregators first, then Plaid, then simulated in test mode. */
const AUTO_RAIL_PRIORITY: readonly RailProviderId[] = ["truv", "argyle", "pinwheel", "plaid", "simulated"];

const overrides = new Map<RailProviderId, RailProvider>();
let plaidInstance: { key: string; rail: PlaidRail } | null = null;
let argyleInstance: { key: string; rail: ArgyleRail } | null = null;
let pinwheelInstance: { key: string; rail: PinwheelRail } | null = null;
let truvInstance: { key: string; rail: TruvRail } | null = null;

/** Tests only: replace a provider (for example a rail wired to a mocked fetch). Pass null to restore. */
export function setRailProviderForTests(id: RailProviderId, provider: RailProvider | null): void {
  if (env().NODE_ENV === "production") throw new Error("setRailProviderForTests is not allowed in production");
  if (provider) overrides.set(id, provider);
  else overrides.delete(id);
}

/** Webhook route path for a given rail provider. */
export function webhookPathForRail(id: RailProviderId): string {
  if (id === "argyle") return "/api/webhooks/argyle";
  if (id === "pinwheel") return "/api/webhooks/pinwheel";
  if (id === "truv") return "/api/webhooks/truv";
  return "/api/webhooks/plaid";
}

/** Whether credentials are present for a given provider (or test override is installed). */
export function isRailConfigured(id: RailProviderId): boolean {
  if (overrides.has(id)) return true;
  const e = env();
  switch (id) {
    case "simulated":
      return true;
    case "plaid":
      return Boolean(e.PLAID_CLIENT_ID && e.PLAID_SECRET);
    case "argyle":
      return Boolean(e.ARGYLE_API_KEY && e.ARGYLE_API_SECRET);
    case "pinwheel":
      return Boolean(e.PINWHEEL_API_SECRET);
    case "truv":
      return Boolean(e.TRUV_CLIENT_ID && e.TRUV_SECRET);
  }
}

/** The provider for an id, as configured. Throws `not_available` if it is not configured here. */
export function getRailProvider(id: RailProviderId): RailProvider {
  const override = overrides.get(id);
  if (override) return override;
  const e = env();
  switch (id) {
    case "simulated":
      return simulatedRail;
    case "plaid": {
      const key = `${e.PLAID_CLIENT_ID ?? ""}|${e.PLAID_ENV}`;
      if (!plaidInstance || plaidInstance.key !== key) plaidInstance = { key, rail: plaidRailFromEnv() };
      return plaidInstance.rail;
    }
    case "argyle": {
      const key = `${e.ARGYLE_API_KEY ?? ""}|${e.ARGYLE_ENV}`;
      if (!argyleInstance || argyleInstance.key !== key) argyleInstance = { key, rail: argyleRailFromEnv() };
      return argyleInstance.rail;
    }
    case "pinwheel": {
      const key = `${e.PINWHEEL_API_SECRET ? "set" : ""}|${e.PINWHEEL_ENV}`;
      if (!pinwheelInstance || pinwheelInstance.key !== key) pinwheelInstance = { key, rail: pinwheelRailFromEnv() };
      return pinwheelInstance.rail;
    }
    case "truv": {
      const key = `${e.TRUV_CLIENT_ID ?? ""}|${e.TRUV_ENV}`;
      if (!truvInstance || truvInstance.key !== key) truvInstance = { key, rail: truvRailFromEnv() };
      return truvInstance.rail;
    }
  }
}

/** All configured rails compatible with `mode` (ordered by failover priority). */
export function listAvailableRails(mode: Mode): RailProvider[] {
  const out: RailProvider[] = [];
  for (const id of AUTO_RAIL_PRIORITY) {
    if (!isRailConfigured(id)) continue;
    try {
      const p = getRailProvider(id);
      if (railModeMismatch(p, mode) === null) out.push(p);
    } catch {
      // Skip unconfigured providers.
    }
  }
  return out;
}

/** RAIL_PROVIDER resolved to a concrete provider id (when set to "auto", picks the highest-priority configured rail). */
export function configuredRailProviderId(mode: Mode = "test"): RailProviderId {
  const raw = env().RAIL_PROVIDER;
  if (raw !== "auto") return raw;
  const available = listAvailableRails(mode);
  return available[0]?.id ?? "simulated";
}

/** Why a provider cannot serve a verification of this mode, or null when it can. */
export function railModeMismatch(provider: Pick<RailProvider, "id" | "sandbox">, mode: Mode): string | null {
  if (mode === "live" && provider.sandbox) return "A sandbox data connection cannot be used for a live verification.";
  if (mode === "test" && !provider.sandbox) return "A production data connection cannot be used for a test verification.";
  return null;
}

/** The configured provider for a verification of `mode` (or a caller-requested preferred rail if configured & valid). Throws `not_available` when none fits. */
export function railProviderForMode(mode: Mode, preferred?: RailProviderId | null): RailProvider {
  if (preferred) {
    const provider = getRailProvider(preferred);
    const mismatch = railModeMismatch(provider, mode);
    if (mismatch) throw new AppError("not_available", `Connecting an account is not available for this verification. Please upload documents instead. (${mismatch})`, { reason: "rail_unavailable_for_mode" });
    return provider;
  }
  const raw = env().RAIL_PROVIDER;
  if (raw === "auto") {
    const available = listAvailableRails(mode);
    if (available.length > 0) return available[0];
    throw new AppError("not_available", "No payroll or bank data connection is configured for this mode. Please upload documents instead.", { reason: "rail_unavailable_for_mode" });
  }
  const provider = getRailProvider(raw);
  const mismatch = railModeMismatch(provider, mode);
  if (mismatch) throw new AppError("not_available", `Connecting an account is not available for this verification. Please upload documents instead. (${mismatch})`, { reason: "rail_unavailable_for_mode" });
  return provider;
}
