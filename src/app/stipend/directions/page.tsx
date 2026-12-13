import type { Metadata } from "next";
import Link from "next/link";
import { Bloom, type BloomProps } from "@/components/stipend/bloom";
import { BANKNOTE_FRAGMENT, GLASS_FRAGMENT, RIBBON_FRAGMENT } from "@/components/stipend/directions";
import { StipendLogoLink } from "@/components/stipend/logo";

export const metadata: Metadata = {
  title: "New directions",
  robots: { index: false, follow: false },
};

const DIRECTIONS: { n: string; name: string; note: string; props: BloomProps }[] = [
  {
    n: "A",
    name: "Banknote",
    note: "The engraved line-work of money and certificates, woven into a seal around the headline, with wave bands along the foot. Says money without a dollar sign.",
    props: { fragment: BANKNOTE_FRAGMENT, seat: [0.5, 0.52], speed: 1.4, resolution: 1 },
  },
  {
    n: "B",
    name: "Ribbon",
    note: "Satin ribbons flowing across the page and twisting as they go: money moving from the fund to you. Magenta into orange, with blue catching the edges.",
    props: { fragment: RIBBON_FRAGMENT, speed: 1.3, resolution: 1 },
  },
  {
    n: "C",
    name: "Reeded glass",
    note: "The flower kept, but seen through fluted glass. Each reed flips and stretches it, so it reads as a material, quieter and more expensive.",
    props: { seed: 3, seat: [0.5, 0.4], size: 0.95, speed: 2, fragment: GLASS_FRAGMENT, resolution: 0.8 },
  },
];

/** Three new hero directions, shown as full heroes. Not linked from the site. */
export default function DirectionsPage() {
  return (
    <main className="stp-lab">
      <header className="stp-lab__head">
        <StipendLogoLink height={26} />
        <p className="stp-label">New directions · three heroes</p>
        <h1 className="stp-display stp-lab__title">
          A new <em>direction.</em>
        </h1>
        <p className="stp-lab__lede">
          Away from the abstract flower, toward art about what Stipend does: money, and it moving. Each one is a full hero and each one moves.
        </p>
      </header>
      {DIRECTIONS.map((s) => (
        <section key={s.n} className="stp-lab__study" aria-labelledby={`stp-dir-${s.n}`}>
          <div className="stp-lab__art">
            <Bloom time={14} {...s.props} />
          </div>
          <div className="stp-lab__veil" aria-hidden="true" />
          <div className="stp-lab__inner">
            <p className="stp-label">
              {s.n} · {s.name}
            </p>
            <h2 id={`stp-dir-${s.n}`} className="stp-display stp-lab__word">
              Free <em>money.</em>
            </h2>
            <p className="stp-lab__note">{s.note}</p>
          </div>
        </section>
      ))}
      <footer className="stp-lab__foot">
        <Link href="/stipend" className="stp-label">
          Back to the site
        </Link>
      </footer>
    </main>
  );
}
