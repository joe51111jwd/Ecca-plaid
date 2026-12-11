import Link from "next/link";
import { STIPEND_MARK_PATHS, STIPEND_MARK_VIEWBOX, STIPEND_WORD_PATHS, STIPEND_WORD_VIEWBOX } from "./logo-paths";

export const STIPEND_NAME = "Stipend";

interface LogoProps {
  /** Rendered height in px; the width follows. */
  height?: number;
  className?: string;
  /** Accessible name. Leave empty when nearby text already names the product. */
  title?: string;
}

/** The st ligature on its own: the monogram. Paints in currentColor. */
export function StipendMark({ height = 32, className, title }: LogoProps) {
  return (
    <svg viewBox={STIPEND_MARK_VIEWBOX} height={height} fill="currentColor" className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {STIPEND_MARK_PATHS.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

/** The wordmark "stipend" with the st ligature. Paints in currentColor. */
export function StipendWordmark({ height = 28, className, title = STIPEND_NAME }: LogoProps) {
  return (
    <svg viewBox={STIPEND_WORD_VIEWBOX} height={height} fill="currentColor" className={className} role={title ? "img" : undefined} aria-label={title || undefined} aria-hidden={title ? undefined : true}>
      {STIPEND_WORD_PATHS.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

/** Wordmark linked to the Stipend home page. */
export function StipendLogoLink({ height = 28, className }: { height?: number; className?: string }) {
  return (
    <Link href="/stipend" className={className} aria-label={`${STIPEND_NAME} home`}>
      <StipendWordmark height={height} title="" />
    </Link>
  );
}
