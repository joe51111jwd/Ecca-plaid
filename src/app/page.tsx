import { PublicShell } from "@/components/layout/public-shell";
import { SiteHome } from "@/components/site/home";
import { centralDateString, now } from "@/lib/clock";

/** Rendered per request: the key-dates ticker depends on today's date. */
export const dynamic = "force-dynamic";

/** Public home page: an ASCII field hero, the scroll-melt centerpiece, and very little text. */
export default function HomePage() {
  return (
    <PublicShell>
      <SiteHome today={centralDateString(now())} />
    </PublicShell>
  );
}
