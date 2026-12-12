import type { Metadata } from "next";
import { Bloom } from "@/components/stipend/bloom";
import { MAIN_CONTENT_ID } from "@/components/stipend/chrome";
import { StipendLogoLink } from "@/components/stipend/logo";
import { StipendSignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Join the waitlist" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** The Stipend waitlist: a centered two-step form over the bloom. `?email=` comes from the home page. */
export default async function StipendWaitlistPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const email = first(params.email).slice(0, 254);
  const source = first(params.utm_source).slice(0, 200);

  return (
    <div className="stp-join">
      <div className="stp-join__art">
        <Bloom seed={3} seat={[0.5, 0.02]} size={0.55} time={30} speed={2} follow={0.05} />
      </div>
      <div className="stp-join__veil" aria-hidden="true" />
      <header className="stp-join__top">
        <StipendLogoLink height={34} className="stp-header__logo" />
      </header>
      <main id={MAIN_CONTENT_ID} style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div className="stp-join__intro">
          <p className="stp-kicker stp-label">Waitlist open · ECCA begins 2027</p>
          <h1 className="stp-display">
            Free <em>money.</em>
          </h1>
          <p>Put your business on the list. We bring schools, tutors and learning companies on in the order they join, ready for the first ECCA scholarships.</p>
        </div>
        <div className="stp-formcard">
          <StipendSignupForm initialEmail={email} source={source} />
        </div>
        <p className="stp-join__foot stp-label">For schools, tutors and learning companies</p>
      </main>
    </div>
  );
}
