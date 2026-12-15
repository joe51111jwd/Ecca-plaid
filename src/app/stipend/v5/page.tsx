import type { Metadata } from "next";
import Link from "next/link";
import { MAIN_CONTENT_ID, WAITLIST_HREF } from "@/components/stipend/chrome";
import { FreeMoneyHero } from "./_hero/FreeMoneyHero";
import { Film } from "./_film/Film";
import { LAPTOP } from "./_film/film-spec";
import { PhoneFilm } from "./_phone/PhoneFilm";
import { PUSH } from "./_phone/timeline";
import { BEATS } from "./_phone/track";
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
 * Stipend v5: one thing on screen at a time. The type spins and lands on blue, bends into the promise, then the page
 * goes black and two Blender films carry the story: the family's checkout on an iPhone, its screen live on the glass
 * (the page bursts green when they confirm), and the business's side on a MacBook.
 */
export default function StipendV5Page() {
  return (
    <main className="v5" id={MAIN_CONTENT_ID}>
      <div className="v5-wash" aria-hidden="true" />
      <div className="v5-shock" aria-hidden="true" />
      <Ground />

      <FreeMoneyHero pin={200} />

      <PhoneFilm
        pin={900}
        front={
          <p className="v5-cap v5-cap--top" data-from={BEATS.atButton + 9} data-to={BEATS.atButton + 33} data-fade="5">
            Stipend finds the family’s scholarship.
          </p>
        }
      >
        {/* Beats sit in the band above the phone; frame numbers follow the film (see _film/phone-track.json). */}
        <p className="v5-big" data-from="-8" data-to={BEATS.tiltEnd + 6}>
          One button at checkout.
        </p>
        <p className="v5-big v5-big--xl" data-from={BEATS.backFull - 12} data-to={BEATS.backFull + 30}>
          No card.
        </p>
        <p className="v5-big v5-big--xl" data-from={BEATS.faceAgain - 10} data-to={PUSH.in[0] + 1} data-fade="6">
          One tap.
        </p>
        <p className="v5-big" data-from={PUSH.out[1] - 4} data-to={PUSH.out[1] + 12} data-fade="5">
          They pay $0.00.
        </p>
        <p className="v5-big" data-from={PUSH.out[1] + 12} data-to="400" data-fade="5">
          You’re paid in full.
        </p>
      </PhoneFilm>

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
        <p className="v5-big v5-big--top" data-from="-8" data-to="20" data-fade="5">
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
