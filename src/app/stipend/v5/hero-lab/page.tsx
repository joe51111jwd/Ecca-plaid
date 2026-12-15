import type { Metadata } from "next";
import { FreeMoneyHero } from "../_hero/FreeMoneyHero";

export const metadata: Metadata = {
  title: { absolute: "Stipend v5 hero lab" },
  robots: { index: false, follow: false },
};

/** Sections 1 and 2 alone, so the cycle and the morph can be judged without the rest of the page. */
export default function HeroLabPage() {
  return (
    <main style={{ background: "#3a7bff" }}>
      <FreeMoneyHero />
      {/* Room to scroll past the pin and see the stage release. */}
      <div style={{ height: "100svh", background: "#3a7bff" }} />
    </main>
  );
}
