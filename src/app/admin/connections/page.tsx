import type { Metadata } from "next";
import { Alert, Badge, Button, Card, CardBody, CardHeader, PageHeader, Section, Stat, StatGrid } from "@/components/ui";
import { requireAdminPage } from "@/features/admin/server/guard";
import { getConnectionsReport, type ConnectionCategory, type ConnectionStatus } from "@/server/connections";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connections" };

const CATEGORY_META: Record<ConnectionCategory, { title: string; description: string }> = {
  core: {
    title: "Core infrastructure & instant runtime",
    description: "Database, event-driven job wake, real-time SSE streams, encrypted storage, and email.",
  },
  income_rails: {
    title: "Multi-rail income verification",
    description: "Payroll and bank connectors (Plaid, Argyle, Pinwheel, Truv, and sandbox) with automatic failover.",
  },
  payments_disbursements: {
    title: "Payments, Stripe Connect & disbursements",
    description: "Donor checkout, SGO/vendor Connect onboarding, Stripe Issuing virtual cards, and embedded AP payouts.",
  },
  sgo_automation: {
    title: "SGO instant approval & external platform bridges",
    description: "Opt-in standing auto-approval budget pools and Step Up / ClassWallet / webhook connectors.",
  },
  compliance_data: {
    title: "Compliance datasets, signing & webhooks",
    description: "Nationwide HUD FY26 county limits, IRS 2027 participating states, Ed25519 JWKS signing, and outbound webhooks.",
  },
};

const CATEGORY_ORDER: ConnectionCategory[] = [
  "core",
  "income_rails",
  "payments_disbursements",
  "sgo_automation",
  "compliance_data",
];

function statusTone(status: ConnectionStatus): "success" | "caution" | "neutral" | "danger" {
  switch (status) {
    case "ready":
      return "success";
    case "sandbox":
      return "caution";
    case "not_configured":
      return "neutral";
    case "degraded":
      return "danger";
  }
}

function statusLabel(status: ConnectionStatus): string {
  switch (status) {
    case "ready":
      return "Ready";
    case "sandbox":
      return "Sandbox";
    case "not_configured":
      return "Not configured";
    case "degraded":
      return "Degraded";
  }
}

export default async function AdminConnectionsPage() {
  await requireAdminPage("/admin/connections");
  const report = await getConnectionsReport();

  return (
    <div className="space-y-8">
      <PageHeader
        title="Connections & instant diagnostics"
        description="Live probe of every internal and external connection powering instant verification, SGO auto-approval, external SGO bridges, disbursements, and EdTech checkout."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button href="/demo/edtech" variant="secondary" size="sm">
              EdTech demo
            </Button>
            <Button href="/api/health?detail=1" variant="secondary" size="sm">
              JSON report
            </Button>
          </div>
        }
      />

      {!report.ok ? (
        <Alert tone="danger" title="One or more required connections are degraded">
          Check the highlighted items below before routing live scholarship traffic.
        </Alert>
      ) : null}

      <StatGrid columns={4} tiles>
        <Stat label="Connections probed" value={String(report.summary.total)} hint={`Environment: ${report.environment}`} />
        <Stat label="Ready" value={String(report.summary.ready)} hint="Live or local runtime healthy" />
        <Stat label="Sandbox / unconfigured" value={String(report.summary.sandbox + report.summary.notConfigured)} hint={`${report.summary.sandbox} sandbox · ${report.summary.notConfigured} unconfigured`} />
        <Stat label="Degraded" value={String(report.summary.degraded)} hint={report.summary.degraded === 0 ? "All checks clean" : "Needs operator attention"} />
      </StatGrid>

      {CATEGORY_ORDER.map((category) => {
        const meta = CATEGORY_META[category];
        const items = report.connections.filter((c) => c.category === category);
        return (
          <Section key={category} title={meta.title} description={meta.description}>
            <div className="grid gap-4 md:grid-cols-2">
              {items.map((conn) => (
                <Card key={conn.id} padding="none">
                  <CardHeader
                    title={conn.name}
                    description={conn.provider}
                    divided
                    actions={
                      <div className="flex items-center gap-2">
                        {conn.latencyMs !== null ? (
                          <span className="font-mono text-xs text-fg-muted">{conn.latencyMs}ms</span>
                        ) : null}
                        <Badge tone={statusTone(conn.status)} size="sm">
                          {statusLabel(conn.status)}
                        </Badge>
                      </div>
                    }
                  />
                  <CardBody className="space-y-3">
                    <p className="text-sm text-fg">{conn.summary}</p>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-line pt-3 text-xs">
                      {Object.entries(conn.details)
                        .filter(([, value]) => value !== null)
                        .map(([key, value]) => (
                          <div key={key} className="min-w-0">
                            <dt className="truncate font-mono text-fg-muted">{key}</dt>
                            <dd className="truncate font-medium text-fg">{String(value)}</dd>
                          </div>
                        ))}
                    </dl>
                  </CardBody>
                </Card>
              ))}
            </div>
          </Section>
        );
      })}

      <Section title="Quick links">
        <div className="flex flex-wrap gap-2">
          <Button href="/edtech" variant="secondary" size="sm">
            EdTech founder page
          </Button>
          <Button href="/demo/edtech" variant="secondary" size="sm">
            NovaMath instant checkout demo
          </Button>
          <Button href="/circles" variant="secondary" size="sm">
            Giving Circles
          </Button>
          <Button href="/sgo/settings" variant="secondary" size="sm">
            SGO automation & bridges
          </Button>
          <Button href="/.well-known/jwks.json" variant="secondary" size="sm">
            JWKS public key
          </Button>
        </div>
      </Section>
    </div>
  );
}
