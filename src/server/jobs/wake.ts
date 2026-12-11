/**
 * Lightweight wake signal between `enqueue()` (`./index.ts`) and the in-process inline runner (`./runner.ts`).
 * Kept in its own module to avoid circular imports between `./index` and `./runner`.
 */

const g = globalThis as unknown as { __eccaInlineJobWake?: () => void };

export function registerInlineWake(fn: (() => void) | null): void {
  g.__eccaInlineJobWake = fn ?? undefined;
}

/** Coalesces an immediate wake of the inline job runner if one is active in this process. Safe to call anywhere. */
export function wakeInlineRunner(): void {
  try {
    g.__eccaInlineJobWake?.();
  } catch {
    // Never interrupt an enqueue caller.
  }
}
