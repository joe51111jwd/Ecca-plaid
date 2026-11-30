import { Badge } from "@/components/ui";
import type { QueueFlag } from "../labels";

/**
 * Short flags; the longer explanation is the badge's title. A flag longer than its cell wraps instead of being cut, so
 * its meaning is never lost. Renders nothing when there are none.
 */
export function Flags({ flags, max }: { flags: readonly QueueFlag[]; max?: number }) {
  if (flags.length === 0) return null;
  const shown = max === undefined ? flags : flags.slice(0, max);
  const hidden = flags.length - shown.length;
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((f) => (
        <Badge key={f.key} tone={f.tone} size="sm" title={f.detail} className="rounded-lg text-left [&>span]:whitespace-normal">
          {f.label}
        </Badge>
      ))}
      {hidden > 0 ? (
        <Badge tone="neutral" size="sm" title={flags.slice(shown.length).map((f) => f.label).join(" · ")}>
          +{hidden} more
        </Badge>
      ) : null}
    </span>
  );
}
