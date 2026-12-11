import type { Metadata } from "next";
import { Badge, Button, Card, CardHeader, Checkbox, Field, Input, KeyValue, KeyValueList, LegalNote, Money, PageHeader, Select, Switch, Textarea } from "@/components/ui";
import { RequestPolicyCard } from "@/features/requests/components/RequestPolicyCard";
import { roleAtLeast } from "@/server/auth";
import { syncStripeConnectStatus } from "@/server/payments";
import { getAutoApprovalPolicy } from "@/server/routing";
import { listSgoConnectors } from "@/server/sgo-connectors";
import { getSgoPolicy, getSgoRequestPolicy, SGO_POLICY_LIMITS, STATUTORY_MAX_INCOME_CAP_PCT, US_STATES } from "@/server/sgos";
import { getSgoNotificationSettings } from "@/server/verifications";
import { SgoActionForm } from "@/features/sgo/components/SgoActionForm";
import { SGO_PATHS } from "@/features/sgo/nav";
import { MANAGE_ROLE } from "@/features/sgo/policy";
import { requireSgoPage } from "@/features/sgo/server/context";
import { setDashboardOnlyAction, setPortalRegisteredAction, updateNotificationsAction, updatePolicyAction, updateProfileAction } from "../_actions";
import { requestPolicyAction } from "../requests/_actions";
import { createSgoConnectorAction, saveAutoApprovalPolicyAction, startSgoConnectAction, toggleSgoConnectorAction } from "./_actions";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await requireSgoPage(SGO_PATHS.settings);
  const canManage = roleAtLeast(ctx.role, MANAGE_ROLE);
  const p = ctx.profile;
  const [policy, notifications, requestPolicy, autoPolicy, connectors, connectStatus] = await Promise.all([
    getSgoPolicy(ctx.org.id),
    getSgoNotificationSettings(ctx.org.id),
    getSgoRequestPolicy(ctx.org.id),
    getAutoApprovalPolicy(ctx.org.id, ctx.mode),
    listSgoConnectors(ctx.org.id, ctx.mode),
    syncStripeConnectStatus({ orgId: ctx.org.id, orgKind: "sgo" }),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Settings" description={canManage ? "Your organization's profile, verification policy, instant approval rules, SGO bridges and notifications." : "Only admins and owners can change these settings."} />

      <Card>
        <CardHeader title="Profile" level={2} description="Shown to donors on your giving page and printed on acknowledgments." />
        {canManage ? (
          <SgoActionForm action={updateProfileAction} orgId={ctx.org.id} mode={ctx.mode} submitLabel="Save profile" className="mt-4" fieldLabels={{ displayName: "Name", ein: "EIN", website: "Website", supportEmail: "Support email" }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <Input name="displayName" defaultValue={p.displayName} maxLength={200} />
              </Field>
              <Field label="Legal name" optional>
                <Input name="legalName" defaultValue={p.legalName ?? ""} maxLength={200} />
              </Field>
              <Field label="EIN" optional hint="NN-NNNNNNN. Required on every acknowledgment.">
                <Input name="ein" defaultValue={p.ein ?? ""} placeholder="12-3456789" maxLength={10} />
              </Field>
              <Field label="Website" optional>
                <Input name="website" defaultValue={p.website ?? ""} />
              </Field>
              <Field label="City" optional>
                <Input name="city" defaultValue={p.city ?? ""} maxLength={100} />
              </Field>
              <Field label="State">
                <Select name="state" defaultValue={p.state}>
                  {Object.entries(US_STATES).map(([code, s]) => (
                    <option key={code} value={code}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Support email" optional>
                <Input name="supportEmail" type="email" defaultValue={p.supportEmail ?? ""} />
              </Field>
            </div>
            <Field label="Description" optional>
              <Textarea name="description" rows={3} defaultValue={p.description ?? ""} maxLength={2000} />
            </Field>
            <Checkbox name="acceptsDonations" label="Accept gifts through the giving page" defaultChecked={p.acceptsDonations} />
            <Checkbox name="acceptsHandoffs" label="Accept families handed over from camp and school bookings" defaultChecked={p.acceptsHandoffs} />
          </SgoActionForm>
        ) : (
          <KeyValueList dense className="mt-4">
            <KeyValue label="Name">{p.displayName}</KeyValue>
            <KeyValue label="EIN">{p.ein ?? "Not on file"}</KeyValue>
            <KeyValue label="State">{p.state}</KeyValue>
          </KeyValueList>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Instant standing auto-approval policy"
          level={2}
          description="Opt-in standing scholarship approval rules authorized by your board/admins. When enabled, verified eligible families matching your budget pool and caps receive an instant award at checkout."
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge tone={autoPolicy.enabled ? "success" : "neutral"} size="sm">
            {autoPolicy.enabled ? `Active (v${autoPolicy.policyVersion})` : "Disabled (manual review)"}
          </Badge>
          {autoPolicy.budgetCapCents > 0 ? (
            <span className="text-xs text-fg-muted">
              Reserved <Money cents={autoPolicy.budgetReservedCents} /> of <Money cents={autoPolicy.budgetCapCents} /> (<Money cents={autoPolicy.budgetRemainingCents} /> remaining)
            </span>
          ) : null}
        </div>
        {canManage ? (
          <form action={saveAutoApprovalPolicyAction} className="mt-4 space-y-4">
            <Checkbox name="enabled" label="Enable instant standing auto-approval for eligible families within budget caps" defaultChecked={autoPolicy.enabled} />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Standing pool cap (USD)">
                <Input name="budgetCapDollars" type="number" min="0" step="1" defaultValue={String(Math.round(autoPolicy.budgetCapCents / 100))} />
              </Field>
              <Field label="Max single award (USD)">
                <Input name="maxAwardDollars" type="number" min="0" step="1" defaultValue={String(Math.round(autoPolicy.maxAwardCents / 100))} />
              </Field>
              <Field label="Max per student / yr (USD)">
                <Input name="maxPerStudentDollars" type="number" min="0" step="1" defaultValue={String(Math.round(autoPolicy.maxPerStudentYearCents / 100))} />
              </Field>
            </div>
            <Field label="Board / authorization note" optional>
              <Input name="authorizationNote" defaultValue={autoPolicy.authorizationNote ?? ""} placeholder="Board standing approval resolution 2026-12" maxLength={500} />
            </Field>
            <Checkbox name="autoIssueDisbursement" label="Automatically trigger disbursement when a card/payout provider is configured" defaultChecked={autoPolicy.autoIssueDisbursement} />
            <Button type="submit" variant="primary" size="sm">
              Save standing policy
            </Button>
          </form>
        ) : (
          <KeyValueList dense className="mt-4">
            <KeyValue label="Status">{autoPolicy.enabled ? "Enabled" : "Disabled"}</KeyValue>
            <KeyValue label="Budget remaining">
              <Money cents={autoPolicy.budgetRemainingCents} />
            </KeyValue>
          </KeyValueList>
        )}
      </Card>

      <Card>
        <CardHeader
          title="External SGO platform connectors (SFT, ClassWallet, Webhook)"
          level={2}
          description="Connect an external SGO platform so verified eligibility packets are pushed automatically for real-time or async award decisions."
        />
        {connectors.length > 0 ? (
          <ul className="mt-4 divide-y divide-line">
            {connectors.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-fg">{c.name}</span>
                    <Badge tone={c.status === "active" ? "success" : "neutral"} size="sm">
                      {c.kind} · {c.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-fg-muted">Callback: {c.callbackUrl}</p>
                </div>
                {canManage ? (
                  <form action={toggleSgoConnectorAction}>
                    <input type="hidden" name="connectorId" value={c.id} />
                    <input type="hidden" name="nextStatus" value={c.status === "active" ? "disabled" : "active"} />
                    <Button type="submit" variant="secondary" size="sm">
                      {c.status === "active" ? "Disable" : "Enable"}
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-fg-muted">No external SGO bridges configured in {ctx.mode} mode.</p>
        )}
        {canManage ? (
          <form action={createSgoConnectorAction} className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
            <Field label="Connector type">
              <Select name="kind" defaultValue={ctx.mode === "test" ? "sandbox_instant" : "sft_bridge"}>
                {ctx.mode === "test" ? <option value="sandbox_instant">Sandbox Instant SGO Bridge</option> : null}
                <option value="sft_bridge">Students First Technologies (SFT)</option>
                <option value="classwallet_bridge">ClassWallet Bridge</option>
                <option value="webhook_bridge">Custom Signed Webhook Bridge</option>
              </Select>
            </Field>
            <Field label="Display name">
              <Input name="name" required placeholder="Students First Technologies" maxLength={120} />
            </Field>
            <Field label="Endpoint URL" optional hint="Not needed for Sandbox Instant.">
              <Input name="endpointUrl" type="url" placeholder="https://api.sft.example.org" />
            </Field>
            <Field label="API key" optional>
              <Input name="apiKey" type="password" placeholder="Stored encrypted at rest" />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" variant="secondary" size="sm">
                Add external SGO connector
              </Button>
            </div>
          </form>
        ) : null}
      </Card>

      <Card>
        <CardHeader title="Stripe Connect settlement account" level={2} description="Connect your SGO bank account so donor contributions settle directly into your segregated §25F account." />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 text-sm">
            <div className="flex items-center gap-2">
              <Badge tone={connectStatus.connected ? "success" : "caution"} size="sm">
                {connectStatus.connected ? "Connected" : "Not connected"}
              </Badge>
              {connectStatus.accountId ? <span className="font-mono text-xs text-fg-muted">{connectStatus.accountId}</span> : null}
            </div>
            <p className="text-xs text-fg-muted">
              {connectStatus.simulated ? "Sandbox Connect mode (no real money moves)." : "Live Stripe Connect Express account."}
            </p>
          </div>
          {canManage ? (
            <form action={startSgoConnectAction}>
              <Button type="submit" variant="secondary" size="sm">
                {connectStatus.connected ? "Refresh Connect status" : "Connect Stripe account"}
              </Button>
            </form>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader title="Verification policy" level={2} description="Used by every new decision. Decisions already made keep the policy they were made with." />
        {canManage ? (
          <SgoActionForm action={updatePolicyAction} orgId={ctx.org.id} mode={ctx.mode} submitLabel="Save policy" className="mt-4" fieldLabels={{ incomeCapPct: "Income cap", reviewBandBps: "Review band", rawRetentionDays: "Retention" }}>
            <Field
              label="Income cap (% of area median income)"
              hint={`The statute caps eligibility at ${STATUTORY_MAX_INCOME_CAP_PCT} percent of area median gross income. Your organization may focus below that with a lower cap, never a higher one.`}
            >
              <Input name="incomeCapPct" inputMode="numeric" defaultValue={String(policy.incomeCapPct)} min={SGO_POLICY_LIMITS.incomeCapPct.min} max={SGO_POLICY_LIMITS.incomeCapPct.max} />
            </Field>
            <Field
              label="Review band (basis points)"
              hint={`While the income limits are provisional (HUD-derived), incomes within this distance of the limit go to a reviewer instead of being decided automatically. 100 basis points is 1 percent; 0 turns the band off. At most ${SGO_POLICY_LIMITS.reviewBandBps.max}.`}
            >
              <Input name="reviewBandBps" inputMode="numeric" defaultValue={String(policy.reviewBandBps)} />
            </Field>
            <Field
              label="Keep raw uploads for (days after a decision)"
              hint={`After this many days the uploaded files themselves are deleted. Each file's fingerprint (SHA-256) and the fields read from it are kept for the evidence pack. ${SGO_POLICY_LIMITS.rawRetentionDays.min} to ${SGO_POLICY_LIMITS.rawRetentionDays.max} days.`}
            >
              <Input name="rawRetentionDays" inputMode="numeric" defaultValue={String(policy.rawRetentionDays)} />
            </Field>
          </SgoActionForm>
        ) : (
          <KeyValueList dense className="mt-4">
            <KeyValue label="Income cap">{policy.incomeCapPct}% of area median income</KeyValue>
            <KeyValue label="Review band">{policy.reviewBandBps} basis points</KeyValue>
            <KeyValue label="Raw uploads kept">{policy.rawRetentionDays} days after a decision</KeyValue>
          </KeyValueList>
        )}
      </Card>

      <RequestPolicyCard policy={requestPolicy} orgId={ctx.org.id} mode={ctx.mode} canManage={canManage} action={requestPolicyAction} />

      <Card>
        <CardHeader title="IRS SGO portal and integration" level={2} />
        {canManage ? (
          <div className="mt-4 space-y-4">
            <SgoActionForm action={setPortalRegisteredAction} orgId={ctx.org.id} mode={ctx.mode} submitLabel="Save" submitVariant="secondary" submitSize="sm">
              <Switch name="registered" label="Our organization is registered in the IRS SGO portal" description="Your own statement. Real unique donor numbers exist only after you register there." defaultChecked={p.irsPortalRegistered} />
            </SgoActionForm>
            <SgoActionForm action={setDashboardOnlyAction} orgId={ctx.org.id} mode={ctx.mode} submitLabel="Save" submitVariant="secondary" submitSize="sm">
              <Switch name="dashboardOnly" label="We work in this dashboard only" description="No webhook endpoint is needed. You can add one later in Developers." defaultChecked={p.dashboardOnly} />
            </SgoActionForm>
          </div>
        ) : (
          <KeyValueList dense className="mt-4">
            <KeyValue label="IRS SGO portal">{p.irsPortalRegistered ? "Registered" : "Not registered"}</KeyValue>
            <KeyValue label="Integration">{p.dashboardOnly ? "Dashboard only" : "API or webhooks"}</KeyValue>
          </KeyValueList>
        )}
      </Card>

      <Card>
        <CardHeader title="Notifications" level={2} description="Emails to your reviewers, owners and admins." />
        {canManage ? (
          <SgoActionForm action={updateNotificationsAction} orgId={ctx.org.id} mode={ctx.mode} submitLabel="Save notifications" submitVariant="secondary" className="mt-4">
            <Switch name="needsReview" label="A verification needs review" defaultChecked={notifications.needsReview} />
            <Switch name="decided" label="A verification was decided" defaultChecked={notifications.decided} />
          </SgoActionForm>
        ) : (
          <KeyValueList dense className="mt-4">
            <KeyValue label="Needs review">{notifications.needsReview ? "On" : "Off"}</KeyValue>
            <KeyValue label="Decided">{notifications.decided ? "On" : "Off"}</KeyValue>
          </KeyValueList>
        )}
      </Card>

      <LegalNote>Changes here are recorded in your organization&apos;s audit log with who made them.</LegalNote>
    </div>
  );
}
