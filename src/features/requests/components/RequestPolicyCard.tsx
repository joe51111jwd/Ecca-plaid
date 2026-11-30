import { Card, CardHeader, Checkbox, CheckboxGroup, Disclosure, Field, Fieldset, Input, KeyValue, KeyValueList, RadioGroup, Switch, Textarea } from "@/components/ui";
import { REQUEST_CATEGORIES, type Mode } from "@/db/schema";
import { CATEGORY_INFO } from "@/server/requests";
import { DEFAULT_RECEIPT_WINDOW_DAYS, MAX_REQUEST_NOTE_LENGTH, RECEIPT_WINDOW_LIMITS, type SgoRequestPolicy } from "@/server/sgos";
import { SgoActionForm } from "@/features/sgo/components/SgoActionForm";
import type { SgoFormAction } from "@/features/sgo/types";

export interface RequestPolicyCardProps {
  policy: SgoRequestPolicy;
  orgId: string;
  mode: Mode;
  canManage: boolean;
  action: SgoFormAction;
}

/**
 * The organization's purchase-request settings on /sgo/settings: on or off, the public note families see, the receipt
 * window (what "timely" means is the organization's policy; the proposed rules do not define it) and the kinds of
 * expense it takes (only the words of section 530(b)(3)(A), plus "other").
 */
export function RequestPolicyCard({ policy, orgId, mode, canManage, action }: RequestPolicyCardProps) {
  const categories = policy.allowedCategories;
  return (
    <Card id="requests">
      <CardHeader title="Purchase requests" level={2} description="Families can ask you to pay a school, tutor or provider directly, even one that has never heard of this service." />
      {canManage ? (
        <SgoActionForm
          action={action}
          orgId={orgId}
          mode={mode}
          submitLabel="Save request settings"
          className="mt-4"
          fieldLabels={{ acceptsRequests: "Accept requests", requestNote: "Note to families", receiptWindowDays: "Receipt window", categoryScope: "Kinds of expense", categories: "Kinds of expense" }}
        >
          <Switch name="acceptsRequests" label="Accept purchase requests from families" description="Off: families cannot send you new requests. Requests already sent stay in your queue." defaultChecked={policy.acceptsRequests} />
          <Field label="Note families see" optional hint={`Shown next to your name when a family chooses where to send a request. At most ${MAX_REQUEST_NOTE_LENGTH} characters.`}>
            <Textarea name="requestNote" rows={2} maxLength={MAX_REQUEST_NOTE_LENGTH} defaultValue={policy.requestNote ?? ""} />
          </Field>
          <Field
            label="Receipt window (days)"
            optional
            hint={`How long a family or vendor has to send a receipt. Blank uses the platform default of ${DEFAULT_RECEIPT_WINDOW_DAYS} days. The proposed rules require timely receipts but do not define timely.`}
          >
            <Input name="receiptWindowDays" inputMode="numeric" min={RECEIPT_WINDOW_LIMITS.min} max={RECEIPT_WINDOW_LIMITS.max} defaultValue={policy.receiptWindowDays === null ? "" : String(policy.receiptWindowDays)} className="max-w-32" />
          </Field>
          <Field label="Kinds of expense you take" as="group">
            <RadioGroup
              name="categoryScope"
              defaultValue={categories === null ? "all" : "some"}
              options={[
                { value: "all", label: "Every kind" },
                { value: "some", label: "Only the kinds ticked below" },
              ]}
            />
          </Field>
          <Disclosure variant="plain" className="text-sm" summary="Kinds of expense" defaultOpen={categories !== null}>
            <Fieldset label="Kinds of expense" hideLabel>
              <CheckboxGroup className="mt-2 grid gap-1 sm:grid-cols-2">
                {REQUEST_CATEGORIES.map((c) => (
                  <Checkbox key={c} name="categories" value={c} label={CATEGORY_INFO[c].label.en} defaultChecked={categories === null || categories.includes(c)} />
                ))}
              </CheckboxGroup>
            </Fieldset>
            <p className="mt-2 text-xs text-fg-muted">The kinds come only from the words of section 530(b)(3)(A). Whether &quot;Other&quot;, camps and out-of-school programs qualify is not settled in the proposed rules.</p>
          </Disclosure>
        </SgoActionForm>
      ) : (
        <KeyValueList dense className="mt-4">
          <KeyValue label="Accept requests">{policy.acceptsRequests ? "On" : "Off"}</KeyValue>
          <KeyValue label="Note families see">{policy.requestNote ?? "None"}</KeyValue>
          <KeyValue label="Receipt window">{policy.effectiveReceiptWindowDays} days</KeyValue>
          <KeyValue label="Kinds of expense">{categories === null ? "Every kind" : categories.map((c) => CATEGORY_INFO[c].label.en).join(", ")}</KeyValue>
        </KeyValueList>
      )}
    </Card>
  );
}
