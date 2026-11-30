"use server";

import { runAdminAction } from "@/features/admin/server/run-action";
import type { AdminActionState } from "@/features/admin/types";
import * as ops from "@/features/requests/server/admin-operations";

/**
 * Server actions of the platform vendor directory and the request-fee gate. Each one requires a platform admin, runs
 * the operation and refreshes the page (runAdminAction). The work is in src/features/requests/server/admin-operations.
 */

type Action = (previous: AdminActionState, formData: FormData) => Promise<AdminActionState>;

export const setVendorStatusAction: Action = async (_previous, formData) => runAdminAction(ops.setVendorStatusOp, formData);
export const mergeVendorsAction: Action = async (_previous, formData) => runAdminAction(ops.mergeVendorsOp, formData);
export const saveRequestFeesAction: Action = async (_previous, formData) => runAdminAction(ops.saveRequestFeesOp, formData);
