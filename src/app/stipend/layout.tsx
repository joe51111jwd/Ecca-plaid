import "@fontsource/eb-garamond/400.css";
import "@fontsource/eb-garamond/400-italic.css";
import "@fontsource/eb-garamond/500.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./stipend.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { StipendMotion } from "@/components/stipend/motion";

export const metadata: Metadata = {
  title: {
    default: "Stipend — Free money for education, at your checkout",
    template: "%s · Stipend",
  },
  description:
    "Stipend lets education businesses take federal ECCA scholarship dollars at checkout: families pay with the scholarship, and the scholarship organization pays you.",
  applicationName: "Stipend",
};

export const viewport: Viewport = {
  themeColor: "#0b0b0b",
};

/** The Stipend site: its own fonts, colours and chrome, separate from the Passport app. */
export default function StipendLayout({ children }: { children: ReactNode }) {
  return (
    <div className="stp">
      {children}
      <StipendMotion />
    </div>
  );
}
