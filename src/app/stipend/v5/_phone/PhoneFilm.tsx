"use client";

import type { ReactNode } from "react";
import { Film } from "../_film/Film";
import { PHONE } from "../_film/film-spec";
import { PhoneScreen } from "./PhoneScreen";
import { PAID_FRAME, PUSH } from "./timeline";
import { BEATS, closeness, displayPoint, SCREEN } from "./track";

/** The page turns green the moment the burst leaves Confirm, from where Confirm is on the frame at that moment. */
const PAID = {
  frame: PAID_FRAME,
  point: displayPoint(PAID_FRAME, SCREEN.confirm.cx, SCREEN.confirm.cy) ?? ([0.5, 0.8] as const),
};

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const CONFIRM_AT = displayPoint(BEATS.confirm, SCREEN.confirm.cx, SCREEN.confirm.cy) ?? ([0.5, 0.85] as const);
function push(frame: number) {
  const u =
    ease(clamp((frame - PUSH.in[0]) / (PUSH.in[1] - PUSH.in[0]))) *
    (1 - ease(clamp((frame - PUSH.out[0]) / (PUSH.out[1] - PUSH.out[0]))));
  if (u <= 0) return null;
  return { scale: 1 + (PUSH.scale - 1) * u, at: CONFIRM_AT, to: [0.5, 0.64] as const, mix: u };
}

/** Where the phone's top sits in the wide shots (fraction of the frame height): the big words go above it. */
const BAND = 0.3;

/**
 * The iPhone film: the rendered phone with its live screen on the glass, the green burst on Confirm, and the copy
 * beats (children behind the phone, `front` over it).
 */
export function PhoneFilm({ children, front, pin }: { children?: ReactNode; front?: ReactNode; pin: number }) {
  return (
    <Film
      film={PHONE}
      pin={pin}
      paid={PAID}
      portraitFit={0.8}
      portraitClose={closeness}
      portraitCloseWidth={1.05}
      push={push}
      band={BAND}
      ground="dark"
      className="v5-film--phone"
      label="A family pays at checkout with their scholarship"
      screen={<PhoneScreen />}
      front={front}
    >
      {children}
    </Film>
  );
}
