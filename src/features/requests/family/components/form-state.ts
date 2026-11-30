import type { FormState } from "@/components/ui";

/**
 * When a failure lists field problems, the summary shows only that list (each a link to its field), not the same
 * sentence again above it. Returns "" to hide the summary's own line, undefined to keep it.
 */
export function fieldsOnly(state: FormState): string | undefined {
  return state && !state.ok && state.error.fields && Object.keys(state.error.fields).length > 0 ? "" : undefined;
}
