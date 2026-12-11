/**
 * CLI connection diagnostics: probes all 12 Passport integrations and prints a concise table.
 * Exits non-zero if any required connection is degraded.
 *
 *   npm run connections:check
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadEnvFiles(): void {
  for (const name of [".env.local", ".env"]) {
    const path = resolve(process.cwd(), name);
    if (!existsSync(path)) continue;
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq < 1) continue;
      const key = line.slice(0, eq).trim();
      if (process.env[key] !== undefined) continue;
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  }
}

const STATUS_BADGE: Record<string, string> = {
  ready: "\x1b[32mREADY\x1b[0m         ",
  sandbox: "\x1b[33mSANDBOX\x1b[0m       ",
  not_configured: "\x1b[90mUNCONFIGURED\x1b[0m  ",
  degraded: "\x1b[31mDEGRADED\x1b[0m      ",
};

async function main(): Promise<void> {
  loadEnvFiles();
  const { closeDb } = await import("@/db/client");
  const { getConnectionsReport } = await import("@/server/connections");

  try {
    const report = await getConnectionsReport();
    console.log(`\nPassport Connections Check (${report.environment}) — ${report.checkedAt}\n`);
    for (const c of report.connections) {
      const badge = STATUS_BADGE[c.status] ?? c.status.padEnd(14);
      const lat = c.latencyMs !== null ? ` (${c.latencyMs}ms)` : "";
      console.log(`  ${badge} ${c.name.padEnd(36)} ${c.provider}${lat}`);
      console.log(`                 \x1b[90m${c.summary}\x1b[0m`);
    }
    console.log(
      `\nSummary: ${report.summary.total} checked · ${report.summary.ready} ready · ${report.summary.sandbox} sandbox · ${report.summary.notConfigured} unconfigured · ${report.summary.degraded} degraded\n`,
    );
    if (!report.ok) {
      console.error("One or more required connections are degraded.");
      process.exitCode = 1;
    }
  } finally {
    await closeDb();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
