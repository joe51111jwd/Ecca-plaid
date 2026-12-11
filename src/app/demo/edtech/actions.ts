"use server";

import { refresh } from "next/cache";
import { ensureDemoEdtech } from "@/features/demo-edtech/server";
import type { PortalActionState } from "@/features/handoff/types";
import { actionError } from "@/lib/errors";

/**
 * Sets up (or repairs) the synthetic NovaMath EdTech instant checkout demo outside production.
 */
export async function setupEdtechDemoAction(): Promise<PortalActionState> {
  try {
    await ensureDemoEdtech();
  } catch (e) {
    return actionError(e);
  }
  refresh();
  return { ok: true, data: { message: "The EdTech instant checkout demo is ready." } };
}
