import "@fontsource/eb-garamond/400.css";
import "@fontsource/eb-garamond/400-italic.css";
import "@fontsource/eb-garamond/500.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./stipend.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: {
    default: "Stipend — Allowances for teams who care",
    template: "%s · Stipend",
  },
  description:
    "Stipend runs home office, learning, wellness and travel allowances on one card, with every amount scheduled, checked against policy and settled on the day it is due.",
  applicationName: "Stipend",
};

export const viewport: Viewport = {
  themeColor: "#0b0b0b",
};

/** The Stipend site: its own fonts, colours and chrome, separate from the Passport app. */
export default function StipendLayout({ children }: { children: ReactNode }) {
  return <div className="stp">{children}</div>;
}
