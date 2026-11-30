import type { PaymentRoute, PurchaseRequestStatus, RequestCloseReason, RequestDeclineCode } from "@/db/schema";
import { centralDateString } from "@/lib/clock";
import { formatUsd } from "@/lib/money";
import { formatConsentDate } from "@/server/consents";

/**
 * Family-facing words for purchase requests, English and Spanish. Copy rules (docs/architecture.md): a submitted
 * request never promises a scholarship or a payment, results are provisional, families never pay. Approval says what
 * the organization decided and that the organization arranges payment; it never says money will arrive.
 */

export interface Bilingual {
  en: string;
  es: string;
}

export interface StatusTextContext {
  orgName: string;
  declineCode: RequestDeclineCode | null;
  approvedAmountCents: number | null;
  /** The linked income check does not list the student. */
  studentNotCovered: boolean;
  /** The linked income check can no longer be used (expired or canceled), or none is linked. */
  needsIncomeCheck: boolean;
  /** Why a closed request closed. */
  closeReason?: RequestCloseReason | null;
}

/** Exactly what the family is told when the household did not meet the income requirement. */
export const NOT_ELIGIBLE_TEXT: Bilingual = Object.freeze({
  en: "Not approved: your household did not meet the income requirement. This is not the organization declining the expense.",
  es: "No aprobada: su hogar no cumplió con el requisito de ingresos. Esto no significa que la organización rechazó el gasto.",
});

export function familyStatusText(status: PurchaseRequestStatus, ctx: StatusTextContext): Bilingual {
  const org = ctx.orgName;
  switch (status) {
    case "draft":
      return { en: "Draft. You have not sent this request yet.", es: "Borrador. Todavía no envió esta solicitud." };
    case "submitted":
      if (ctx.studentNotCovered) {
        return {
          en: `Sent, but your income check does not list this student. Start a new income check that includes the student so ${org} can review your request.`,
          es: `Enviada, pero su revisión de ingresos no incluye a este estudiante. Comience una nueva revisión de ingresos que lo incluya para que ${org} pueda revisar su solicitud.`,
        };
      }
      if (ctx.needsIncomeCheck) {
        return {
          en: `Sent, but your income check can no longer be used. Start a new income check so ${org} can review your request.`,
          es: `Enviada, pero su revisión de ingresos ya no se puede usar. Comience una nueva revisión de ingresos para que ${org} pueda revisar su solicitud.`,
        };
      }
      return {
        en: `Sent. ${org} can review it after your income check is finished. Sending a request does not promise a scholarship.`,
        es: `Enviada. ${org} puede revisarla cuando termine su revisión de ingresos. Enviar una solicitud no promete una beca.`,
      };
    case "in_review":
      return { en: `${org} is reviewing your request. This is not an approval yet.`, es: `${org} está revisando su solicitud. Esto todavía no es una aprobación.` };
    case "more_info":
      return { en: `${org} asked you for more information. Answer it to continue.`, es: `${org} le pidió más información. Responda para continuar.` };
    case "approved": {
      const amount = ctx.approvedAmountCents !== null ? formatUsd(ctx.approvedAmountCents, { cents: true }) : null;
      return amount
        ? {
            en: `${org} approved this request for up to ${amount}. ${org} arranges any payment under its own procedures. You never pay a fee for this.`,
            es: `${org} aprobó esta solicitud por hasta ${amount}. ${org} organiza cualquier pago según sus propios procedimientos. Usted nunca paga una tarifa por esto.`,
          }
        : { en: `${org} approved this request. ${org} arranges any payment under its own procedures.`, es: `${org} aprobó esta solicitud. ${org} organiza cualquier pago según sus propios procedimientos.` };
    }
    case "declined":
      return ctx.declineCode === "not_eligible" ? { ...NOT_ELIGIBLE_TEXT } : { en: `${org} declined this request.`, es: `${org} rechazó esta solicitud.` };
    case "canceled":
      return { en: "Canceled.", es: "Cancelada." };
    case "expired":
      return { en: "Closed because it was not finished in time. You can start a new request.", es: "Cerrada porque no se terminó a tiempo. Puede comenzar una nueva solicitud." };
    case "paid":
      return { en: `${org} recorded a payment for this request.`, es: `${org} registró un pago para esta solicitud.` };
    case "closed":
      return ctx.closeReason === "approval_withdrawn"
        ? { en: `Closed: ${org} withdrew its approval before any payment.`, es: `Cerrada: ${org} retiró su aprobación antes de cualquier pago.` }
        : // The only other way to close is after payment (closeIfComplete), so a completed request was paid.
          { en: `Paid. ${org} recorded the payment, and nothing more is needed from you.`, es: `Pagada. ${org} registró el pago y no se necesita nada más de usted.` };
  }
}

/* ------------------------------------------------------------------------------------------ email */

export interface FamilyEmailCopy {
  subject: string;
  heading: string;
  paragraphs: string[];
  cta: string;
}

export type FamilyEmailKind = "more_info" | "approved" | "declined" | "not_eligible" | "paid" | "receipt_reminder" | "receipt_overdue" | "receipt_rejected" | "approval_withdrawn";

/** "December 30, 2026" / "30 de diciembre de 2026", the US Central calendar day of `at`. */
export function familyDate(at: Date, locale: "en" | "es"): string {
  return formatConsentDate(centralDateString(at), locale);
}

export interface FamilyEmailContext {
  orgName: string;
  vendorName: string;
  approvedAmountCents?: number | null;
  message?: string | null;
  paidAmountCents?: number | null;
  route?: PaymentRoute | null;
  receiptDueAt?: Date | null;
  /** The request is sandbox data: say plainly that no money moved. */
  sandbox?: boolean;
}

const SANDBOX_NOTE: Bilingual = { en: "This is a sandbox (test) request: no money moved.", es: "Esta es una solicitud de prueba (sandbox): no se movió dinero." };

/** Email to the family when the organization acts on a request. Never includes the SGO's internal notes. */
export function familyEmailCopy(kind: FamilyEmailKind, locale: "en" | "es", ctx: FamilyEmailContext): FamilyEmailCopy {
  const org = ctx.orgName;
  const vendor = ctx.vendorName;
  const es = locale === "es";
  const due = ctx.receiptDueAt ? familyDate(ctx.receiptDueAt, locale) : null;
  const sandbox = ctx.sandbox ? [SANDBOX_NOTE[locale]] : [];
  switch (kind) {
    case "paid": {
      const amount = ctx.paidAmountCents !== null && ctx.paidAmountCents !== undefined ? formatUsd(ctx.paidAmountCents, { cents: true }) : "";
      const toFamily = ctx.route === "family_reimbursement";
      const receipt = due ? (es ? [`Suba el recibo de este gasto a más tardar el ${due}.`] : [`Please upload the receipt for this expense by ${due}.`]) : [];
      return es
        ? {
            subject: `${org} registró un pago`,
            heading: "Pago registrado",
            paragraphs: [toFamily ? `${org} registró un reembolso de ${amount} para usted por su solicitud para ${vendor}.` : `${org} registró un pago de ${amount} a ${vendor} por su solicitud.`, ...receipt, "Usted nunca paga una tarifa por esto.", ...sandbox],
            cta: "Ver la solicitud",
          }
        : {
            subject: `${org} recorded a payment`,
            heading: "Payment recorded",
            paragraphs: [toFamily ? `${org} recorded a reimbursement of ${amount} to you for your request for ${vendor}.` : `${org} recorded a payment of ${amount} to ${vendor} for your request.`, ...receipt, "You never pay a fee for this.", ...sandbox],
            cta: "View the request",
          };
    }
    case "receipt_reminder":
      return es
        ? { subject: `Recibo pendiente para ${org}`, heading: "Suba su recibo", paragraphs: [`${org} necesita el recibo de su solicitud para ${vendor}${due ? ` a más tardar el ${due}` : ""}.`, "El recibo debe mostrar el pago y para qué fue.", ...sandbox], cta: "Subir el recibo" }
        : { subject: `Receipt needed by ${org}`, heading: "Upload your receipt", paragraphs: [`${org} needs the receipt for your request for ${vendor}${due ? ` by ${due}` : ""}.`, "The receipt must show the payment and what it was for.", ...sandbox], cta: "Upload the receipt" };
    case "receipt_overdue":
      return es
        ? { subject: `Recibo atrasado para ${org}`, heading: "Su recibo está atrasado", paragraphs: [`El plazo para subir el recibo de su solicitud para ${vendor} terminó${due ? ` el ${due}` : ""}. Súbalo lo antes posible y ${org} decidirá qué sigue.`, ...sandbox], cta: "Subir el recibo" }
        : { subject: `Receipt overdue for ${org}`, heading: "Your receipt is overdue", paragraphs: [`The time to upload the receipt for your request for ${vendor} ended${due ? ` on ${due}` : ""}. Upload it as soon as you can; ${org} decides what happens next.`, ...sandbox], cta: "Upload the receipt" };
    case "approval_withdrawn":
      return es
        ? { subject: `Su solicitud a ${org}`, heading: "Aprobación retirada", paragraphs: [`${org} retiró su aprobación de su solicitud para ${vendor} antes de hacer cualquier pago.`, ctx.message ? `Motivo: ${ctx.message}` : ""], cta: "Ver la solicitud" }
        : { subject: `Your request to ${org}`, heading: "Approval withdrawn", paragraphs: [`${org} withdrew its approval of your request for ${vendor} before making any payment.`, ctx.message ? `Reason: ${ctx.message}` : ""], cta: "View the request" };
    case "receipt_rejected":
      return es
        ? { subject: `${org} no aceptó un recibo`, heading: "Recibo no aceptado", paragraphs: [`${org} no aceptó un recibo de su solicitud para ${vendor}.`, ctx.message ? `Motivo: ${ctx.message}` : "", "Puede subir otro recibo."], cta: "Ver la solicitud" }
        : { subject: `${org} did not accept a receipt`, heading: "Receipt not accepted", paragraphs: [`${org} did not accept a receipt for your request for ${vendor}.`, ctx.message ? `Reason: ${ctx.message}` : "", "You can upload another receipt."], cta: "View the request" };
    case "more_info":
      return es
        ? { subject: `${org} necesita más información`, heading: "Se necesita más información", paragraphs: [`${org} tiene una pregunta sobre su solicitud para ${vendor}:`, ctx.message ?? ""], cta: "Responder" }
        : { subject: `${org} needs more information`, heading: "More information needed", paragraphs: [`${org} has a question about your request for ${vendor}:`, ctx.message ?? ""], cta: "Answer" };
    case "approved": {
      const amount = ctx.approvedAmountCents !== null && ctx.approvedAmountCents !== undefined ? formatUsd(ctx.approvedAmountCents, { cents: true }) : "";
      return es
        ? {
            subject: `${org} aprobó su solicitud`,
            heading: "Solicitud aprobada",
            paragraphs: [`${org} aprobó su solicitud para ${vendor} por hasta ${amount}.`, `${org} organiza cualquier pago según sus propios procedimientos. Usted nunca paga una tarifa por esto.`],
            cta: "Ver la solicitud",
          }
        : {
            subject: `${org} approved your request`,
            heading: "Request approved",
            paragraphs: [`${org} approved your request for ${vendor} for up to ${amount}.`, `${org} arranges any payment under its own procedures. You never pay a fee for this.`],
            cta: "View the request",
          };
    }
    case "declined":
      return es
        ? { subject: `Su solicitud a ${org}`, heading: "Solicitud rechazada", paragraphs: [`${org} rechazó su solicitud para ${vendor}.`, ctx.message ? `Motivo: ${ctx.message}` : ""], cta: "Ver la solicitud" }
        : { subject: `Your request to ${org}`, heading: "Request declined", paragraphs: [`${org} declined your request for ${vendor}.`, ctx.message ? `Reason: ${ctx.message}` : ""], cta: "View the request" };
    case "not_eligible":
      return es
        ? { subject: `Su solicitud a ${org}`, heading: "Solicitud no aprobada", paragraphs: [NOT_ELIGIBLE_TEXT.es], cta: "Ver la solicitud" }
        : { subject: `Your request to ${org}`, heading: "Request not approved", paragraphs: [NOT_ELIGIBLE_TEXT.en], cta: "View the request" };
  }
}

/** Email to SGO reviewers when a request reaches the queue. No names: the dashboard shows them to signed-in staff. */
export function sgoQueueEmailCopy(ctx: { requestId: string; amountCents: number; mode: "test" | "live" }): { subject: string; heading: string; paragraphs: string[]; cta: string } {
  const sandbox = ctx.mode === "test" ? " (sandbox)" : "";
  return {
    subject: `New purchase request to review${sandbox}`,
    heading: "A family's purchase request is ready for review",
    paragraphs: [
      `Request ${ctx.requestId} for ${formatUsd(ctx.amountCents, { cents: true })} is in your queue. The household's income check is eligible; whether to approve the expense is your decision.`,
      "The income check is provisional while the income limits come from the HUD-derived table.",
    ],
    cta: "Open the request",
  };
}

/* ---------------------------------------------------------------------------------- what is needed next */

export type FamilyNextStepCode =
  | "finish_and_send"
  | "finish_income_check"
  | "wait_for_review"
  | "answer_question"
  | "upload_receipt"
  | "receipt_overdue"
  | "receipt_under_review"
  | "nothing_needed";

export interface FamilyNextStep {
  code: FamilyNextStepCode;
  text: Bilingual;
  /** When the step must be done by (a receipt), else null. */
  dueAt: Date | null;
}

export interface NextStepFacts {
  status: PurchaseRequestStatus;
  orgName: string;
  /** The linked income check is missing, still waiting on the family, can no longer be used, or does not list the student. */
  needsIncomeCheck: boolean;
  receiptNeeded: boolean;
  receiptUnderReview: boolean;
  receiptDueAt: Date | null;
  at: Date;
}

/**
 * The one thing the family should do next, in English and Spanish. Never asks the family to pay anything: money above
 * the student's cost is returned by the vendor or school, not by the family. Pure.
 */
export function familyNextStep(f: NextStepFacts): FamilyNextStep {
  const org = f.orgName;
  const none = (en: string, es: string): FamilyNextStep => ({ code: "nothing_needed", text: { en, es }, dueAt: null });
  switch (f.status) {
    case "draft":
      return { code: "finish_and_send", text: { en: "Attach the invoice or quote, finish your income check and send the request.", es: "Adjunte la factura o el presupuesto, termine su revisión de ingresos y envíe la solicitud." }, dueAt: null };
    case "submitted":
      return f.needsIncomeCheck
        ? { code: "finish_income_check", text: { en: `Finish your income check so ${org} can review the request.`, es: `Termine su revisión de ingresos para que ${org} pueda revisar la solicitud.` }, dueAt: null }
        : { code: "wait_for_review", text: { en: "Nothing is needed from you now. A person is checking your income documents.", es: "No necesita hacer nada por ahora. Una persona está revisando sus documentos de ingresos." }, dueAt: null };
    case "in_review":
      return { code: "wait_for_review", text: { en: `Nothing is needed from you now. ${org} is reviewing the request.`, es: `No necesita hacer nada por ahora. ${org} está revisando la solicitud.` }, dueAt: null };
    case "more_info":
      return { code: "answer_question", text: { en: `Answer ${org}'s question.`, es: `Responda la pregunta de ${org}.` }, dueAt: null };
    case "approved":
    case "paid": {
      if (f.receiptUnderReview) return { code: "receipt_under_review", text: { en: `${org} is checking your receipt. Nothing is needed from you now.`, es: `${org} está revisando su recibo. No necesita hacer nada por ahora.` }, dueAt: null };
      if (f.receiptNeeded) {
        const overdue = f.receiptDueAt !== null && f.receiptDueAt.getTime() <= f.at.getTime();
        if (overdue) return { code: "receipt_overdue", text: { en: "Your receipt is overdue. Upload it as soon as you can.", es: "Su recibo está atrasado. Súbalo lo antes posible." }, dueAt: f.receiptDueAt };
        const by = f.receiptDueAt ? { en: ` by ${familyDate(f.receiptDueAt, "en")}`, es: ` a más tardar el ${familyDate(f.receiptDueAt, "es")}` } : { en: "", es: "" };
        return { code: "upload_receipt", text: { en: `Upload the receipt that shows the payment and what it was for${by.en}.`, es: `Suba el recibo que muestra el pago y para qué fue${by.es}.` }, dueAt: f.receiptDueAt };
      }
      return f.status === "approved"
        ? none(`Nothing is needed from you now. ${org} arranges any payment under its own procedures.`, `No necesita hacer nada por ahora. ${org} organiza cualquier pago según sus propios procedimientos.`)
        : none("Nothing is needed from you now.", "No necesita hacer nada por ahora.");
    }
    case "declined":
    case "canceled":
    case "expired":
    case "closed":
      return none("Nothing is needed from you.", "No necesita hacer nada.");
  }
}
