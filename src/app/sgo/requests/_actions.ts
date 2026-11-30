"use server";

import * as ops from "@/features/requests/server/operations";
import { runSgoAction } from "@/features/sgo/server/run-action";
import type { SgoActionState } from "@/features/sgo/types";

/**
 * Server actions of the purchase-request screens. Each one is the same steps (runSgoAction): resolve the signed-in
 * staff member and their organization from the session, refuse a form posted for another organization or mode, run
 * the operation (which re-checks the role it needs), refresh the page. The work is in
 * src/features/requests/server/operations.
 */

type Action = (previous: SgoActionState, formData: FormData) => Promise<SgoActionState>;

export const approveRequestAction: Action = async (_p, fd) => runSgoAction(ops.approveOp, fd);
export const askMoreInfoAction: Action = async (_p, fd) => runSgoAction(ops.moreInfoOp, fd);
export const declineRequestAction: Action = async (_p, fd) => runSgoAction(ops.declineOp, fd);

export const sendPayLinkAction: Action = async (_p, fd) => runSgoAction(ops.sendPayLinkOp, fd);
export const issueCardAction: Action = async (_p, fd) => runSgoAction(ops.issueCardOp, fd);
export const revealCardAction: Action = async (_p, fd) => runSgoAction(ops.revealCardOp, fd);
export const simulateChargeAction: Action = async (_p, fd) => runSgoAction(ops.simulateChargeOp, fd);
export const simulatePayoutSettleAction: Action = async (_p, fd) => runSgoAction(ops.simulatePayoutSettleOp, fd);
export const cancelPaymentAction: Action = async (_p, fd) => runSgoAction(ops.cancelPaymentOp, fd);
export const withdrawApprovalAction: Action = async (_p, fd) => runSgoAction(ops.withdrawApprovalOp, fd);
export const recordPaymentAction: Action = async (_p, fd) => runSgoAction(ops.recordPaymentOp, fd);

export const acceptReceiptAction: Action = async (_p, fd) => runSgoAction(ops.acceptReceiptOp, fd);
export const rejectReceiptAction: Action = async (_p, fd) => runSgoAction(ops.rejectReceiptOp, fd);
export const requireReceiptAction: Action = async (_p, fd) => runSgoAction(ops.requireReceiptOp, fd);
export const addReceiptAction: Action = async (_p, fd) => runSgoAction(ops.addReceiptOp, fd);
export const recordRefundAction: Action = async (_p, fd) => runSgoAction(ops.recordRefundOp, fd);

export const vendorApprovalAction: Action = async (_p, fd) => runSgoAction(ops.vendorApprovalOp, fd);
export const requestPolicyAction: Action = async (_p, fd) => runSgoAction(ops.requestPolicyOp, fd);
