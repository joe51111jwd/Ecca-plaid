import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CodeBlock } from "@/components/ui";
import { apiExamples, EVENT_CATALOGUE, HTTP_SAMPLES } from "@/server/api";
import type { ApiPurchaseRequest } from "@/server/requests";
import { C, DocsHeader, DocsSection, Endpoint, FieldTable, RefTable, Sample, type FieldRow } from "../_components";

export const metadata: Metadata = { title: "Purchase requests" };

/** One row per field of ApiPurchaseRequest: a missing or extra field does not compile. */
const FIELDS: Record<keyof ApiPurchaseRequest, { type: string; description: ReactNode }> = {
  id: { type: "string", description: <>Unique id, <C>req_…</C>.</> },
  object: { type: '"purchase_request"', description: "Always purchase_request." },
  livemode: { type: "boolean", description: "False for test-mode (sandbox) requests." },
  status: {
    type: "enum",
    description: (
      <>
        <C>submitted</C> (waiting for the household&apos;s income check), <C>in_review</C> (your decision), <C>more_info</C>, <C>approved</C>, <C>paid</C>, <C>closed</C>, <C>declined</C>, <C>canceled</C>, <C>expired</C>.
      </>
    ),
  },
  category: { type: "enum", description: <>From the words of 26 U.S.C. 530(b)(3)(A). <C>other</C> is anything the statute does not name: your organization decides, and whether it qualifies is not settled in the proposed rules.</> },
  amount_usd: { type: "string", description: "The vendor's price for this student, as the family entered it." },
  approved_amount_usd: { type: "string | null", description: "What your organization approved. Null until approved." },
  paid_amount_usd: { type: "string | null", description: "What was paid (recorded by your organization, or a sandbox card or payout)." },
  route: { type: "enum | null", description: <><C>family_reimbursement</C>, <C>school_direct</C>, <C>vendor_direct</C> or <C>wallet_card</C>: the payment route your organization approved.</> },
  vendor: { type: "object", description: <><C>{"{ id, name, website_host }"}</C> as the family named the vendor. The website is never fetched.</> },
  student_member_id: { type: "string", description: "The student's id in the household (no name)." },
  verification_id: { type: "string | null", description: <>The household&apos;s income check with your organization; read it at <C>{"GET /verifications/{id}"}</C>.</> },
  award_id: { type: "string | null", description: "The award your organization offered when it approved." },
  vendor_reference: { type: "string | null", description: "The vendor's invoice or quote number." },
  service_period: { type: "object", description: <><C>{"{ start, end }"}</C> dates, when given.</> },
  receipt: { type: "object", description: <><C>{"{ required, due_at, accepted_usd, overdue }"}</C>. The due date comes from your receipt window (the proposed rules do not define &quot;timely&quot;).</> },
  refund_due_usd: { type: "string", description: "Paid above the receipts accepted: due back to your organization from the vendor or school. Never from the family." },
  refunded_usd: { type: "string", description: "Returned excess your organization recorded." },
  decline_code: { type: "enum | null", description: <><C>not_eligible</C> (the household did not meet the income requirement) or <C>sgo_declined</C> (your organization declined the expense).</> },
  created_at: { type: "timestamp", description: "When the family started the draft." },
  submitted_at: { type: "timestamp | null", description: "When the family sent it." },
  decided_at: { type: "timestamp | null", description: "When it was approved or declined." },
  paid_at: { type: "timestamp | null", description: "When the payment settled." },
  closed_at: { type: "timestamp | null", description: "When it closed." },
};

const ROWS: FieldRow[] = (Object.keys(FIELDS) as Array<keyof ApiPurchaseRequest>).map((name) => ({ name, ...FIELDS[name] }));
const REQUEST_EVENTS = ["request.submitted", "request.approved", "request.declined", "request.paid", "request.receipt_submitted", "request.closed"] as const;

const event = (type: string, id: string, at: string, data: unknown) => JSON.stringify({ id, object: "event", type, mode: "test", created_at: at, data }, null, 2);

export default function PurchaseRequestsDocsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Reference"
        title="Purchase requests"
        lead={
          <>
            Families can ask your organization to pay a school, tutor or program that has never heard of us: they name the vendor and the expense, attach the invoice or quote, check
            their income once and send the request. You decide in the dashboard; a request is never an award. The product is designed to the proposed definition of a qualified digital
            wallet (REG-117199-25, not final).
          </>
        }
      />

      <DocsSection id="endpoints" title="Endpoints">
        <p>Read-only, with your SGO secret key. Your organization&apos;s requests in the key&apos;s mode; drafts are never listed.</p>
        <Endpoint method="GET" path="/api/v1/requests" />
        <RefTable
          caption="Query"
          head={["parameter", "meaning"]}
          rows={[
            ["status", "One status (not draft)."],
            ["vendor_id", "Only requests to this vendor."],
            ["limit", "1 to 100, default 25."],
            ["starting_after", <>The <C>next_cursor</C> of the previous page.</>],
          ]}
        />
        <Endpoint method="GET" path="/api/v1/requests/{id}" />
        <p>Every read by id is audited. Unknown ids, drafts, other organizations&apos; requests and the other mode all answer 404.</p>
        <Sample sample={HTTP_SAMPLES.listRequests} />
        <Sample sample={HTTP_SAMPLES.getRequest} />
      </DocsSection>

      <DocsSection id="object" title="The PurchaseRequest object">
        <p>Ids, amounts, status and route only: no names, descriptions, documents or income. Staff read those in the dashboard, where every read is audited.</p>
        <FieldTable caption="PurchaseRequest fields" rows={ROWS} />
        <CodeBlock title="GET /api/v1/requests/{id}" language="json" code={JSON.stringify(apiExamples.EXAMPLE_PURCHASE_REQUEST, null, 2)} />
      </DocsSection>

      <DocsSection id="events" title="request.* webhook events">
        <p>
          Signed and retried like every other event (<a href="/docs/webhooks">Webhooks</a>). The <C>data</C> is a compact <C>PurchaseRequestEventData</C>: the request&apos;s ids,
          amounts, status and route. Fetch the full request with <C>{"GET /api/v1/requests/{id}"}</C>.
        </p>
        <RefTable caption="Request events" head={["type", "when"]} rows={REQUEST_EVENTS.map((type) => [type, EVENT_CATALOGUE[type].when])} />
        <CodeBlock title="request.submitted" language="json" code={event("request.submitted", "evt_SYNTHETIC0000000000000R", "2026-11-30T16:00:01.000Z", apiExamples.EXAMPLE_REQUEST_SUBMITTED_DATA)} />
        <CodeBlock title="request.paid" language="json" code={event("request.paid", "evt_SYNTHETIC0000000000000P", "2026-12-02T18:30:01.000Z", apiExamples.EXAMPLE_REQUEST_PAID_DATA)} />
      </DocsSection>

      <DocsSection id="money" title="Money">
        <ul className="list-disc space-y-1 pl-5">
          <li>We hold no money. Your organization pays from its own bank and records it, or (test mode only) a simulated card or payout.</li>
          <li>Families never pay a fee. Any platform fee is disclosed to your organization and never reduces what a vendor is owed unless the vendor chooses it.</li>
          <li>No markup: the amount is the vendor&apos;s price for the student. Anything paid above it is due back to your organization.</li>
        </ul>
      </DocsSection>
    </>
  );
}
