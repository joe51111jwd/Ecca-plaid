/**
 * SGO administrative fee invoicing: bundles accrued `request_sgo_fee` and `sgo_platform_fee` rows
 * into `sgo_fee_invoices` payable strictly from the SGO's operating/administrative funds
 * (NEVER deducted from §25F segregated donations or scholarship awards).
 */
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { Mode } from "@/db/schema";
import { addMs, centralDateString, MS, now } from "@/lib/clock";
import { conflict, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit, SYSTEM_ACTOR, type AuditActor } from "@/server/audit";

export type SgoFeeInvoiceRow = typeof schema.sgoFeeInvoices.$inferSelect;
export type SgoFeeInvoiceLineRow = typeof schema.sgoFeeInvoiceLines.$inferSelect;

export interface SgoFeeInvoiceSummary {
  invoice: SgoFeeInvoiceRow;
  lines: SgoFeeInvoiceLineRow[];
}

export interface GenerateSgoInvoicesResult {
  created: Array<{ invoiceId: string; number: string; sgoOrgId: string; mode: Mode; totalCents: number; lineCount: number }>;
}

const SGO_BILLABLE_FEE_KINDS = ["request_sgo_fee", "sgo_platform_fee"] as const;

function nextInvoiceNumber(year: number, seq: number): string {
  return `SINV-${year}-${String(seq).padStart(6, "0")}`;
}

/**
 * Generates open invoices for all accrued SGO administrative fee ledger entries (`request_sgo_fee` and `sgo_platform_fee`),
 * grouped by `(sgoOrgId, mode)`. Marks the bundled `fee_ledger` rows as `invoiced` atomically.
 */
export async function generateSgoFeeInvoices(opts: { includeCurrentMonth?: boolean } = {}): Promise<GenerateSgoInvoicesResult> {
  const db = await getDb();
  const fl = schema.feeLedger;
  const today = centralDateString(now());
  const currentMonth = `${today.slice(0, 7)}-01`;

  const accrued = await db
    .select()
    .from(fl)
    .where(and(inArray(fl.kind, [...SGO_BILLABLE_FEE_KINDS]), eq(fl.status, "accrued"), isNotNull(fl.payerOrgId)))
    .orderBy(asc(fl.createdAt), asc(fl.id));

  const groups = new Map<string, { sgoOrgId: string; mode: Mode; ids: string[] }>();
  for (const r of accrued) {
    if (!r.payerOrgId || r.amountCents <= 0) continue;
    if (!opts.includeCurrentMonth && centralDateString(r.createdAt) >= currentMonth) continue;
    const key = `${r.payerOrgId}:${r.mode}`;
    const g = groups.get(key) ?? { sgoOrgId: r.payerOrgId, mode: r.mode, ids: [] };
    g.ids.push(r.id);
    groups.set(key, g);
  }

  const created: GenerateSgoInvoicesResult["created"] = [];
  for (const g of groups.values()) {
    const out = await db.transaction(async (tx) => {
      const [org] = await tx.select({ type: schema.organizations.type }).from(schema.organizations).where(eq(schema.organizations.id, g.sgoOrgId)).limit(1);
      if (!org || org.type !== "sgo") return null;

      const rows = await tx
        .select()
        .from(fl)
        .where(and(inArray(fl.id, g.ids), eq(fl.status, "accrued")))
        .orderBy(asc(fl.createdAt), asc(fl.id))
        .for("update");
      if (rows.length === 0) return null;

      const existingCount = (await tx.select({ id: schema.sgoFeeInvoices.id }).from(schema.sgoFeeInvoices)).length;
      const at = now();
      const year = at.getUTCFullYear();
      const invoiceId = newId("sgoInvoice");
      const number = nextInvoiceNumber(year, existingCount + 1);
      const totalCents = rows.reduce((sum, r) => sum + r.amountCents, 0);

      const [inv] = await tx
        .insert(schema.sgoFeeInvoices)
        .values({
          id: invoiceId,
          sgoOrgId: g.sgoOrgId,
          mode: g.mode,
          number,
          status: "open",
          periodStart: centralDateString(rows[0].createdAt),
          periodEnd: today,
          totalCents,
          processor: "sandbox",
          dueAt: addMs(at, 30 * MS.day),
          issuedAt: at,
          createdAt: at,
        })
        .returning();

      await tx.insert(schema.sgoFeeInvoiceLines).values(
        rows.map((r) => ({
          id: newId("sgoInvoiceLine"),
          invoiceId: inv.id,
          feeLedgerId: r.id,
          description: r.description ?? (r.kind === "request_sgo_fee" ? "Purchase request administrative fee (operating funds)" : "Platform administrative fee (operating funds)"),
          amountCents: r.amountCents,
          createdAt: at,
        })),
      );

      await tx
        .update(fl)
        .set({ status: "invoiced", invoiceId: inv.id })
        .where(inArray(fl.id, rows.map((r) => r.id)));

      await audit(
        {
          actor: SYSTEM_ACTOR,
          orgId: g.sgoOrgId,
          action: "sgo.fee_invoice_issued",
          target: { type: "sgo_fee_invoice", id: inv.id },
          metadata: { number, totalCents, lineCount: rows.length, mode: g.mode, fundingSource: "sgo_administrative_funds_only" },
        },
        tx,
      );

      return { invoiceId: inv.id, number, sgoOrgId: g.sgoOrgId, mode: g.mode, totalCents, lineCount: rows.length };
    });
    if (out) created.push(out);
  }

  return { created };
}

/** Lists an SGO's administrative fee invoices, newest first. */
export async function listSgoFeeInvoices(sgoOrgId: string, mode: Mode): Promise<SgoFeeInvoiceSummary[]> {
  const db = await getDb();
  const invoices = await db
    .select()
    .from(schema.sgoFeeInvoices)
    .where(and(eq(schema.sgoFeeInvoices.sgoOrgId, sgoOrgId), eq(schema.sgoFeeInvoices.mode, mode)))
    .orderBy(desc(schema.sgoFeeInvoices.createdAt));

  if (invoices.length === 0) return [];
  const lines = await db
    .select()
    .from(schema.sgoFeeInvoiceLines)
    .where(inArray(schema.sgoFeeInvoiceLines.invoiceId, invoices.map((i) => i.id)))
    .orderBy(asc(schema.sgoFeeInvoiceLines.createdAt));

  const linesByInv = new Map<string, SgoFeeInvoiceLineRow[]>();
  for (const line of lines) {
    const arr = linesByInv.get(line.invoiceId) ?? [];
    arr.push(line);
    linesByInv.set(line.invoiceId, arr);
  }
  return invoices.map((invoice) => ({ invoice, lines: linesByInv.get(invoice.id) ?? [] }));
}

/** Records payment of an SGO administrative fee invoice (paid from SGO operating funds) and marks ledger rows paid. */
export async function markSgoFeeInvoicePaid(invoiceId: string, actor: AuditActor): Promise<SgoFeeInvoiceRow> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [inv] = await tx.select().from(schema.sgoFeeInvoices).where(eq(schema.sgoFeeInvoices.id, invoiceId)).limit(1).for("update");
    if (!inv) throw notFound("SGO fee invoice");
    if (inv.status === "paid") return inv;
    if (inv.status !== "open" && inv.status !== "draft") throw conflict(`Cannot mark a ${inv.status} invoice paid.`);
    const at = now();
    const [updated] = await tx.update(schema.sgoFeeInvoices).set({ status: "paid", paidAt: at }).where(eq(schema.sgoFeeInvoices.id, inv.id)).returning();
    await tx.update(schema.feeLedger).set({ status: "paid" }).where(eq(schema.feeLedger.invoiceId, inv.id));
    await audit(
      {
        actor,
        orgId: inv.sgoOrgId,
        action: "sgo.fee_invoice_paid",
        target: { type: "sgo_fee_invoice", id: inv.id },
        metadata: { number: inv.number, totalCents: inv.totalCents, mode: inv.mode },
      },
      tx,
    );
    return updated;
  });
}
