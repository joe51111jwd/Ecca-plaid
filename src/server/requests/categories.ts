import type { RequestCategory, VendorKind } from "@/db/schema";
import type { ComplianceReminder } from "@/server/awards";

/**
 * Expense categories, each tied to the words of 26 U.S.C. 530(b)(3)(A) that name it
 * (docs/reference/sgo-verification-rules.md F74, F75). Nothing here says an expense qualifies: the SGO decides, and
 * guidance on qualified expenses is still to come (docs/reference/money-movement/01-rules.md F18). `other` is
 * anything the statute's words do not name; it always carries the "not settled" caution.
 */

export type StatuteClause = "530(b)(3)(A)(i)" | "530(b)(3)(A)(ii)" | "530(b)(3)(A)(iii)" | null;

export interface CategoryInfo {
  key: RequestCategory;
  label: { en: string; es: string };
  clause: StatuteClause;
  /** The condition the statute attaches to this kind of expense, quoted for the SGO reviewer. */
  ruleNote: string;
  /** False for `other`: the statute's words do not name it. */
  namedInStatute: boolean;
}

const CLAUSE_I =
  'Section 530(b)(3)(A)(i): expenses "incurred in connection with the enrollment or attendance" of the student "as an elementary or secondary school student at a public, private, or religious school".';
const CLAUSE_II =
  'Section 530(b)(3)(A)(ii): expenses "required or provided by a public, private, or religious school in connection with such enrollment or attendance".';
const CLAUSE_III =
  'Section 530(b)(3)(A)(iii): "computer technology or equipment or Internet access and related services", if "to be used by the beneficiary and the beneficiary\'s family during any of the years the beneficiary is in school".';

function info(key: RequestCategory, en: string, es: string, clause: StatuteClause, ruleNote: string): CategoryInfo {
  return Object.freeze({ key, label: Object.freeze({ en, es }), clause, ruleNote, namedInStatute: clause !== null });
}

export const CATEGORY_INFO: Readonly<Record<RequestCategory, CategoryInfo>> = Object.freeze({
  tuition: info("tuition", "Tuition", "Colegiatura", "530(b)(3)(A)(i)", CLAUSE_I),
  fees: info("fees", "Fees", "Cuotas", "530(b)(3)(A)(i)", CLAUSE_I),
  academic_tutoring: info("academic_tutoring", "Academic tutoring", "Tutoría académica", "530(b)(3)(A)(i)", CLAUSE_I),
  special_needs_services: info(
    "special_needs_services",
    "Special needs services",
    "Servicios para necesidades especiales",
    "530(b)(3)(A)(i)",
    `${CLAUSE_I} The statute names special needs services "in the case of a special needs beneficiary".`,
  ),
  books: info("books", "Books", "Libros", "530(b)(3)(A)(i)", CLAUSE_I),
  supplies: info("supplies", "Supplies", "Útiles", "530(b)(3)(A)(i)", CLAUSE_I),
  other_equipment: info("other_equipment", "Other equipment", "Otro equipo", "530(b)(3)(A)(i)", CLAUSE_I),
  room_and_board: info("room_and_board", "Room and board", "Alojamiento y comidas", "530(b)(3)(A)(ii)", CLAUSE_II),
  uniforms: info("uniforms", "Uniforms", "Uniformes", "530(b)(3)(A)(ii)", CLAUSE_II),
  transportation: info("transportation", "Transportation", "Transporte", "530(b)(3)(A)(ii)", CLAUSE_II),
  supplementary_items_services: info(
    "supplementary_items_services",
    "Supplementary items and services (including extended day programs)",
    "Artículos y servicios complementarios (incluidos programas de horario extendido)",
    "530(b)(3)(A)(ii)",
    CLAUSE_II,
  ),
  computer_technology: info("computer_technology", "Computer technology, equipment or Internet access", "Tecnología, equipo de computación o acceso a Internet", "530(b)(3)(A)(iii)", CLAUSE_III),
  other: info("other", "Other: the organization decides", "Otro: la organización decide", null, "Not named in the words of section 530(b)(3)(A). Your organization decides whether to fund it."),
});

/** The caution shown wherever qualification is unsettled (the `other` category, and out-of-school programs). */
export const EXPENSE_NOT_SETTLED: ComplianceReminder = Object.freeze({
  code: "expense_not_settled",
  severity: "caution",
  text: "Whether this expense is a qualified expense is not settled in the proposed rules. Qualified expenses are those described in section 530(b)(3)(A); guidance on them is still to come, and the proposed rules do not address camps or other out-of-school programs. Your organization decides; confirm with counsel before approving.",
  source: "docs/reference/sgo-verification-rules.md F74, F75, F77; docs/reference/money-movement/01-rules.md F18",
});

export const REASONABLY_NECESSARY: ComplianceReminder = Object.freeze({
  code: "reasonably_necessary",
  severity: "info",
  text: "Even inside the qualified-expense definition, an SGO must award scholarships only for expenses that are reasonably necessary to further its charitable purposes (proposed rules, preamble).",
  source: "docs/reference/sgo-verification-rules.md F72",
});

/** The "not settled" caution applies: the category is not named in the statute's words, or the vendor is an out-of-school program. */
export function needsNotSettledCaution(category: RequestCategory, vendorKind: VendorKind): boolean {
  return !CATEGORY_INFO[category].namedInStatute || vendorKind === "program";
}

export function categoryLabel(category: RequestCategory, locale: "en" | "es"): string {
  return CATEGORY_INFO[category].label[locale];
}
