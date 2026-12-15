import type { Metadata } from "next";
import Link from "next/link";
import { MAIN_CONTENT_ID, WAITLIST_HREF } from "@/components/stipend/chrome";
import { FreeMoneyHero } from "./_hero/FreeMoneyHero";
import { Film } from "./_film/Film";
import { LAPTOP, PHONE } from "./_film/film-spec";
import { ColorTuner } from "./_theme/ColorTuner";
import { Ground } from "./_theme/Ground";
import "./v5.css";

export const metadata: Metadata = {
  title: { absolute: "Stipend — Free money. For everyone." },
  description:
    "Families pay with their ECCA scholarship at your checkout. They pay $0.00. You’re paid in full. Scholarships start January 1, 2027.",
  robots: { index: false, follow: false },
};

/**
 * When the page turns green: the phone's own green wash grows out of the Paid button from frame 240 and has nearly
 * filled the screen by 244, so the page wash starts there, from the same button (its place on the frame), and reads
 * as the green spilling out of the phone.
 */
const PAID = { frame: 244, point: [0.5, 0.8] as [number, number] };

/**
 * Stipend v5: one thing on screen at a time. The type spins and lands on blue, bends into the promise, then the page
 * goes black and two Blender films carry the story: the family's checkout on an iPhone (the page turns green when
 * they tap), and the business's side on a MacBook.
 */
export default function StipendV5Page() {
  return (
    <main className="v5" id={MAIN_CONTENT_ID}>
      <div className="v5-wash" aria-hidden="true" />
      <Ground />

      <FreeMoneyHero pin={200} />

      <Film
        film={PHONE}
        pin={760}
        paid={PAID}
        portraitFit={0.8}
        ground="dark"
        label="A family pays at checkout with their scholarship"
        front={
          <p className="v5-cap" data-from="62" data-to="124">
            Stipend finds the family’s scholarship.
          </p>
        }
      >
        <p className="v5-big" data-from="-8" data-to="42">
          One button
          <br />
          at checkout.
        </p>
        <p className="v5-big" data-from="140" data-to="196">
          No card.
        </p>
        <p className="v5-big" data-from="198" data-to="232" data-fade="6">
          One tap.
        </p>
        <p className="v5-big" data-from="244" data-to="258" data-fade="5">
          They pay $0.00.
        </p>
        <p className="v5-big" data-from="258" data-to="400">
          You’re paid
          <br />
          in full.
        </p>
      </Film>

      <Film
        film={LAPTOP}
        pin={620}
        portraitZoom={1.75}
        label="The Stipend dashboard for your business"
        front={
          <>
            <p className="v5-cap" data-from="70" data-to="126">
              Every payment matched to its invoice.
            </p>
            <p className="v5-cap" data-from="134" data-to="184">
              Paid out to your bank.
            </p>
          </>
        }
      >
        <p className="v5-big" data-from="-8" data-to="46">
          Where it lands.
        </p>
      </Film>

      {/* Tall section with a sticky inner screen, so the date holds instead of scrolling straight past. */}
      <section className="v5-say v5-say--hold" aria-labelledby="v5-date">
        <div className="v5-say-pin">
          <h2 id="v5-date" className="v5-say-big" data-reveal>
            January 1, 2027.
          </h2>
          <p className="v5-say-small" data-reveal>
            ECCA scholarships begin. Take them at checkout from day one.
          </p>
        </div>
      </section>

      <section className="v5-say v5-say--end" aria-labelledby="v5-join">
        <h2 id="v5-join" className="v5-say-big" data-reveal>
          Be ready.
        </h2>
        <Link className="v5-join" href={WAITLIST_HREF} data-reveal>
          Join the waitlist
        </Link>
      </section>

      <footer className="v5-foot">
        <span>Stipend</span>
        <span>© 2026</span>
      </footer>

      <ColorTuner />
    </main>
  );
}
