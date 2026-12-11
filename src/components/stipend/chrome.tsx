import Link from "next/link";
import { MAIN_CONTENT_ID } from "@/components/layout/skip-link";
import { StipendLogoLink, StipendWordmark } from "./logo";

export const WAITLIST_HREF = "/stipend/signup";

/** Stripe-style chevron that grows a shaft on hover. */
export function Arrow() {
  return (
    <span className="stp-arrow" aria-hidden="true">
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path className="stp-arrow__shaft" d="M0 5h7" />
        <path className="stp-arrow__head" d="M1 1l4 4-4 4" />
      </svg>
    </span>
  );
}

export const STIPEND_NAV = [
  { href: "/stipend#allowances", label: "Allowances" },
  { href: "/stipend#ledger", label: "Ledger" },
  { href: "/stipend#how", label: "How it works" },
  { href: "/stipend#monogram", label: "The mark" },
];

export function StipendHeader() {
  return (
    <header className="stp-header">
      <div className="stp-wrap stp-header__bar">
        <StipendLogoLink height={30} className="stp-header__logo" />
        <nav aria-label="Main">
          <ul className="stp-nav">
            {STIPEND_NAV.map((item) => (
              <li key={item.href}>
                <a href={item.href}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="stp-header__actions">
          <Link href={WAITLIST_HREF} className="stp-btn stp-btn--light stp-btn--sm">
            Join the waitlist <Arrow />
          </Link>
        </div>
      </div>
    </header>
  );
}

export function StipendFooter() {
  return (
    <footer className="stp-footer">
      <div className="stp-wrap">
        <StipendWordmark height={40} title="Stipend" />
        <ul className="stp-footer__links">
          {STIPEND_NAV.map((l) => (
            <li key={l.href}>
              <a href={l.href}>{l.label}</a>
            </li>
          ))}
          <li>
            <Link href={WAITLIST_HREF}>Join the waitlist</Link>
          </li>
        </ul>
        <div className="stp-footer__legal">
          <span>© Stipend</span>
          <span className="stp-label">Paid in full · on the day it was promised</span>
        </div>
      </div>
    </footer>
  );
}

export { MAIN_CONTENT_ID };
