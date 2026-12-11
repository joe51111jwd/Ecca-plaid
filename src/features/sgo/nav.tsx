import { Code2, Eye, FileCheck, HandCoins, Handshake, Inbox, Landmark, LayoutDashboard, ReceiptText, Settings, Store, UsersRound, WalletCards } from "lucide-react";
import type { DashboardNavSection } from "@/components/layout";

/** Every page of the SGO dashboard, so links are written once. */
export const SGO_PATHS = {
  home: "/sgo",
  verifications: "/sgo/verifications",
  newVerification: "/sgo/verifications/new",
  verification: (id: string) => `/sgo/verifications/${encodeURIComponent(id)}`,
  review: "/sgo/review",
  donations: "/sgo/donations",
  acknowledgments: "/sgo/acknowledgments",
  irsReport: "/sgo/irs-report",
  developers: "/sgo/developers",
  settings: "/sgo/settings",
  team: "/sgo/settings/team",
  partners: "/sgo/settings/partners",
  signup: "/sgo/signup",
  requests: "/sgo/requests",
  requestPayments: "/sgo/requests/payments",
  vendors: "/sgo/vendors",
  circles: "/sgo/circles",
} as const;

/**
 * The sidebar. `reviewCount` is the number of open review tasks and `requestCount` the purchase requests waiting for a
 * decision, both in the mode on screen.
 */
export function sgoNav(counts: { reviewCount: number; partnerRequests: number; requestCount?: number }): DashboardNavSection[] {
  return [
    {
      items: [
        { href: SGO_PATHS.home, label: "Home", icon: <LayoutDashboard />, match: "exact" },
        { href: SGO_PATHS.verifications, label: "Verifications", icon: <Inbox /> },
        { href: SGO_PATHS.review, label: "Review queue", icon: <Eye />, count: counts.reviewCount },
      ],
    },
    {
      title: "Purchase requests",
      items: [
        { href: SGO_PATHS.requests, label: "Requests", icon: <ReceiptText />, count: counts.requestCount ?? 0 },
        { href: SGO_PATHS.requestPayments, label: "Payments", icon: <WalletCards /> },
        { href: SGO_PATHS.vendors, label: "Vendors", icon: <Store /> },
      ],
    },
    {
      title: "Giving",
      items: [
        { href: SGO_PATHS.donations, label: "Donations", icon: <HandCoins /> },
        { href: SGO_PATHS.circles, label: "Giving circles", icon: <UsersRound /> },
        { href: SGO_PATHS.acknowledgments, label: "Acknowledgments", icon: <FileCheck /> },
        { href: SGO_PATHS.irsReport, label: "IRS report", icon: <Landmark /> },
      ],
    },
    {
      title: "Organization",
      items: [
        { href: SGO_PATHS.developers, label: "Developers", icon: <Code2 /> },
        { href: SGO_PATHS.settings, label: "Settings", icon: <Settings />, match: "exact" },
        { href: SGO_PATHS.team, label: "Team", icon: <UsersRound /> },
        { href: SGO_PATHS.partners, label: "Camps and schools", icon: <Handshake />, count: counts.partnerRequests },
      ],
    },
  ];
}
