import type { StipendFamiliesBand, StipendOffering } from "@/db/schema/stipend";

/** Choices on the Stipend waitlist form. Safe to import from client components (no server code). */

export type { StipendFamiliesBand, StipendOffering };

export const STIPEND_OFFERINGS: { value: StipendOffering; label: string; hint: string }[] = [
  { value: "tuition", label: "Tuition", hint: "Schools, microschools" },
  { value: "tutoring", label: "Tutoring", hint: "One-on-one, small groups" },
  { value: "online", label: "Online learning", hint: "Apps, courses, programs" },
  { value: "curriculum", label: "Curriculum & books", hint: "Materials, supplies" },
  { value: "therapy", label: "Educational therapies", hint: "Speech, learning support" },
  { value: "testing", label: "Testing", hint: "Exam fees, test prep" },
];

export const STIPEND_FAMILIES: StipendFamiliesBand[] = ["1-50", "51-250", "251-1000", "1001-5000", "5000+"];

export const STIPEND_STATES = [
  "Nationwide",
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "District of Columbia",
  "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine",
  "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada",
  "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon",
  "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia",
  "Washington", "West Virginia", "Wisconsin", "Wyoming",
] as const;

/** Fields on the first step of the form; an error on any of them sends the person back to that step. */
export const STEP_ONE_FIELDS = ["email", "fullName", "company", "website"] as const;
