import { NextResponse } from "next/server";
import { safeEqual, sha256Hex } from "@/lib/crypto";
import { env } from "@/lib/env";
import { getCurrentUser, isPlatformAdmin } from "@/server/auth";
import { getConnectionsReport } from "@/server/connections";

export const dynamic = "force-dynamic";

async function isAuthorizedForDetail(request: Request): Promise<boolean> {
  const secret = env().CRON_SECRET;
  const authHeader = request.headers.get("authorization") ?? "";
  if (secret && safeEqual(sha256Hex(authHeader), sha256Hex(`Bearer ${secret}`))) {
    return true;
  }
  try {
    const user = await getCurrentUser();
    if (user && (await isPlatformAdmin(user.id))) return true;
  } catch {
    // Unauthenticated or cookie unavailable
  }
  return false;
}

export async function GET(request: Request) {
  const detail = new URL(request.url).searchParams.get("detail");
  if (detail !== "1" && detail !== "true") {
    return NextResponse.json({ ok: true });
  }
  if (!(await isAuthorizedForDetail(request))) {
    return NextResponse.json(
      { error: { code: "unauthenticated", message: "Platform admin session or CRON_SECRET bearer token is required for detailed health diagnostics." } },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const report = await getConnectionsReport();
  return NextResponse.json(report, {
    status: report.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
