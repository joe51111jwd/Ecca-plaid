import { NextResponse } from "next/server";
import { z } from "zod";
import { invalid, toErrorBody } from "@/lib/errors";
import { requestInfoFromHeaders } from "@/server/audit";
import { consumeCode, createSession, emailAddressSchema, requestSignIn, setSessionCookie } from "@/server/auth";
import { isWellFormedHandoffToken } from "@/server/handoffs";

export const dynamic = "force-dynamic";

const sendSchema = z.object({ action: z.literal("send"), email: emailAddressSchema });
const verifySchema = z.object({ action: z.literal("verify"), email: emailAddressSchema, code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code.") });

/**
 * In-modal passwordless 6-digit email authentication so families in live mode never leave the checkout modal
 * to click a magic link in another tab.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  try {
    const { token } = await params;
    if (!isWellFormedHandoffToken(token)) {
      return NextResponse.json({ error: { code: "not_found", message: "Handoff not found" } }, { status: 404 });
    }
    const raw = await request.json().catch(() => null);
    const reqInfo = requestInfoFromHeaders(request.headers);

    if (raw && typeof raw === "object" && (raw as Record<string, unknown>).action === "send") {
      const parsed = sendSchema.safeParse(raw);
      if (!parsed.success) throw invalid("Enter a valid email address.");
      await requestSignIn({ email: parsed.data.email, redirectTo: `/embed/checkout/${token}`, request: reqInfo });
      return NextResponse.json({ ok: true, sent: true }, { headers: { "Cache-Control": "no-store" } });
    }

    const parsed = verifySchema.safeParse(raw);
    if (!parsed.success) throw invalid("Enter the 6-digit code emailed to you.");
    const signedIn = await consumeCode({ email: parsed.data.email, code: parsed.data.code }, reqInfo);
    const session = await createSession(signedIn.user.id, { ip: reqInfo.ip, userAgent: reqInfo.userAgent });
    await setSessionCookie(session.token);
    return NextResponse.json({ ok: true, authenticated: true, email: signedIn.user.email }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const { status, body } = toErrorBody(e);
    return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  }
}
