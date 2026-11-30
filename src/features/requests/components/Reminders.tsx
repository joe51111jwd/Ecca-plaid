import { TriangleAlert } from "lucide-react";
import { Badge, Disclosure } from "@/components/ui";
import type { ComplianceReminder } from "@/server/awards";

/**
 * The service's compliance reminders where the decision is made: one line with the count and the cautions, the text
 * behind the disclosure. Cautions first.
 */
export function Reminders({ reminders, defaultOpen = false }: { reminders: readonly ComplianceReminder[]; defaultOpen?: boolean }) {
  if (reminders.length === 0) return null;
  const sorted = [...reminders].sort((a, b) => Number(a.severity === "info") - Number(b.severity === "info"));
  const cautions = reminders.filter((r) => r.severity !== "info").length;
  return (
    <Disclosure
      variant="card"
      defaultOpen={defaultOpen}
      className="border-warning-line bg-warning-surface"
      summary={
        <span className="inline-flex flex-wrap items-center gap-2 text-sm">
          <TriangleAlert aria-hidden="true" className="size-4 text-warning-fg" />
          Compliance reminders ({reminders.length})
          {cautions > 0 ? (
            <Badge size="sm" tone="warning">
              {cautions === 1 ? "1 caution" : `${cautions} cautions`}
            </Badge>
          ) : null}
        </span>
      }
    >
      <ul className="list-disc space-y-2 pl-5 text-sm text-fg">
        {sorted.map((r) => (
          <li key={r.code}>
            {r.text}
            {r.severity === "info" ? null : (
              <Badge size="sm" tone="warning" className="ml-2">
                Caution
              </Badge>
            )}
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
