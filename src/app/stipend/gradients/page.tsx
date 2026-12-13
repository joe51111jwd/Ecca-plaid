import type { Metadata } from "next";
import Link from "next/link";
import { Bloom, type BloomProps } from "@/components/stipend/bloom";
import {
  HALFTONE_FRAGMENT,
  INK_FRAGMENT,
  PETAL_FRAGMENT,
  PIXEL_FRAGMENT,
  QUILT_FRAGMENT,
  SILK_FRAGMENT,
  SMEAR_FRAGMENT,
} from "@/components/stipend/gradients";
import { StipendLogoLink } from "@/components/stipend/logo";

export const metadata: Metadata = {
  title: "Gradient studies",
  robots: { index: false, follow: false },
};

const STUDIES: { n: string; name: string; note: string; paper?: boolean; props: BloomProps }[] = [
  {
    n: "00",
    name: "Bloom",
    note: "What the site uses now: the flower drawn as one warped field. Magenta body, orange lips, blue tips. Every study below starts from it.",
    props: { seed: 3, seat: [0.5, 0.2], size: 0.62, speed: 2.6 },
  },
  {
    n: "01",
    name: "Pixel",
    note: "The bloom cut into chunky cells and ordered-dithered to seven colours. The dither is the texture, so there is no grain on top.",
    props: { fragment: PIXEL_FRAGMENT, seed: 3, seat: [0.5, 0.24], size: 0.62, speed: 2, resolution: 1 },
  },
  {
    n: "02",
    name: "Ink",
    note: "The bloom as wet pigment on our paper colour. Pigment pools at the edges and the paper shows through. For the light sections.",
    paper: true,
    props: { fragment: INK_FRAGMENT, seed: 7, seat: [0.5, 0.36], size: 0.6, speed: 1.2 },
  },
  {
    n: "03",
    name: "Quilt",
    note: "The bloom blurred, then pressed into quilted cells with leather grain. Feels like a material you could touch.",
    props: { fragment: QUILT_FRAGMENT, seed: 3, seat: [0.5, 0.3], size: 0.7, speed: 1.2 },
  },
  {
    n: "04",
    name: "Smear",
    note: "The bloom pulled sideways along scanlines, with clusters of pixel blocks in a few bands. Editorial, a little glitchy.",
    props: { fragment: SMEAR_FRAGMENT, seed: 5, seat: [0.5, 0.3], size: 0.62, speed: 1.6, resolution: 1 },
  },
  {
    n: "05",
    name: "Silk",
    note: "A sheet of satin with real light on its folds. Magenta and orange where it is lit, blue in the shadows.",
    props: { fragment: SILK_FRAGMENT, seed: 3, speed: 1.2 },
  },
  {
    n: "06",
    name: "Halftone",
    note: "The bloom printed as a dot screen. Dot size carries the light, so it reads graphic and editorial rather than photographic.",
    props: { fragment: HALFTONE_FRAGMENT, seed: 6, seat: [0.5, 0.3], size: 0.62, speed: 1.6, resolution: 1 },
  },
  {
    n: "07",
    name: "Unfurl",
    note: "The petal idea with a job: the flower rises from below the fold, so only its petals show, reaching up around the headline instead of sitting in the middle as an object.",
    props: { fragment: PETAL_FRAGMENT, seed: 1, seat: [0.5, -0.42], size: 1.25, speed: 1 },
  },
];

/** A page of gradient studies to compare against the current bloom. Not linked from the site. */
export default function GradientStudiesPage() {
  return (
    <main className="stp-lab">
      <header className="stp-lab__head">
        <StipendLogoLink height={26} />
        <p className="stp-label">Gradient studies · round two</p>
        <h1 className="stp-display stp-lab__title">
          Pick a <em>gradient.</em>
        </h1>
        <p className="stp-lab__lede">
          The first is what the site uses now. The rest take that same flower and render it a different way. Each one moves.
        </p>
      </header>
      {STUDIES.map((s) => (
        <section key={s.n} className={s.paper ? "stp-lab__study stp-lab__study--paper" : "stp-lab__study"} aria-labelledby={`stp-lab-${s.n}`}>
          <div className="stp-lab__art">
            <Bloom time={14} {...s.props} />
          </div>
          <div className="stp-lab__veil" aria-hidden="true" />
          <div className="stp-lab__inner">
            <p className="stp-label">
              {s.n} · {s.name}
            </p>
            <h2 id={`stp-lab-${s.n}`} className="stp-display stp-lab__word">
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
