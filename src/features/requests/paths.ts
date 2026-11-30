/** Every purchase-request page on the SGO and admin dashboards, so links are written once. */
export const REQUEST_PATHS = {
  queue: (tab?: string | null, cursor?: string | null): string => {
    const sp = new URLSearchParams();
    if (tab && tab !== "to_review") sp.set("tab", tab);
    if (cursor) sp.set("cursor", cursor);
    const s = sp.toString();
    return `/sgo/requests${s ? `?${s}` : ""}`;
  },
  request: (id: string): string => `/sgo/requests/${encodeURIComponent(id)}`,
  document: (requestId: string, documentId: string): string => `/sgo/requests/${encodeURIComponent(requestId)}/documents/${encodeURIComponent(documentId)}`,
  payments: "/sgo/requests/payments",
  /** GET with ?from=YYYY-MM-DD&to=YYYY-MM-DD. */
  paymentsExport: "/sgo/requests/payments/export",
  vendors: (filter?: string | null): string => (filter && filter !== "all" ? `/sgo/vendors?filter=${encodeURIComponent(filter)}` : "/sgo/vendors"),
  vendor: (id: string): string => `/sgo/vendors/${encodeURIComponent(id)}`,
  adminVendors: "/admin/vendors",
} as const;
