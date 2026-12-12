import type { StipendFamiliesBand, StipendOffering } from "@/features/stipend/options";

/** What the signup action hands back to the form. `attempt` remounts the fields so they keep what was typed. */
export type StipendSignupState =
  | { status: "idle"; attempt: number; values?: Record<string, string | string[]> }
  | { status: "error"; attempt: number; fieldErrors: Record<string, string>; values: Record<string, string | string[]> }
  | {
      status: "done";
      attempt: number;
      position: number;
      summary: { fullName: string; email: string; company: string; website?: string; offerings: StipendOffering[]; families: StipendFamiliesBand; state: string };
    };
