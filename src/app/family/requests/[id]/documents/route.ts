import type { NextRequest } from "next/server";
import { handleRequestDocumentUpload } from "@/features/requests/family/server/routes";

export const dynamic = "force-dynamic";

/** POST /family/requests/{id}/documents — one invoice, quote, receipt or other file for a draft (or while answering). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleRequestDocumentUpload(request, (await params).id);
}
