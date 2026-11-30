import type { NextRequest } from "next/server";
import { handleReceiptUpload } from "@/features/requests/family/server/routes";

export const dynamic = "force-dynamic";

/** POST /family/requests/{id}/receipt — the family's receipt (file and the amount it shows). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleReceiptUpload(request, (await params).id);
}
