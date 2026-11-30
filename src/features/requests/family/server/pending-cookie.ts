/**
 * Reads and writes the sealed pending-request cookies (see ../pending.ts). Writing works in server actions and route
 * handlers only (Next refuses cookie writes while a page renders).
 */
import { cookies } from "next/headers";
import { env, isProd } from "@/lib/env";
import { openPending, PENDING_COOKIE, PENDING_MAX_AGE_SECONDS, PENDING_MAX_CHUNKS, sealPending, type PendingRequest } from "../pending";

function cookieOptions(maxAge: number) {
  return { httpOnly: true, secure: isProd() || env().APP_URL.startsWith("https://"), sameSite: "lax" as const, path: "/apply", maxAge };
}

const chunkName = (i: number) => `${PENDING_COOKIE}.${i}`;

export async function readPending(owner: { userId: string; householdId: string }): Promise<PendingRequest | null> {
  const jar = await cookies();
  const chunks = Array.from({ length: PENDING_MAX_CHUNKS }, (_, i) => jar.get(chunkName(i))?.value);
  return openPending(chunks, owner);
}

export async function writePending(p: PendingRequest): Promise<void> {
  const jar = await cookies();
  const chunks = sealPending(p);
  for (let i = 0; i < PENDING_MAX_CHUNKS; i++) {
    const chunk = chunks[i];
    if (chunk) jar.set(chunkName(i), chunk, cookieOptions(PENDING_MAX_AGE_SECONDS));
    else if (jar.get(chunkName(i))) jar.set(chunkName(i), "", cookieOptions(0));
  }
}

export async function clearPending(): Promise<void> {
  const jar = await cookies();
  for (let i = 0; i < PENDING_MAX_CHUNKS; i++) if (jar.get(chunkName(i))) jar.set(chunkName(i), "", cookieOptions(0));
}
