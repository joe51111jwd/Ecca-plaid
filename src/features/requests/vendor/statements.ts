/**
 * The vendor's statements, as the disbursements service rendered them (vendor_payment_terms): the numbered paragraphs
 * "1. …", "2. …", "3. …" become the three checkboxes, in the exact words shown; every other paragraph is shown as
 * text. Pure.
 */
export type StatementKey = "notRelated" | "amountIsStudentCost" | "returnsExcess";
export const STATEMENT_KEYS: readonly StatementKey[] = ["notRelated", "amountIsStudentCost", "returnsExcess"];

export interface SplitStatements {
  /** Paragraphs before the numbered statements. */
  intro: string[];
  /** The three statements, in order, each with its exact text (number removed). */
  statements: Array<{ key: StatementKey; text: string }>;
  /** Paragraphs after them. */
  outro: string[];
}

/** Null when the words do not have exactly the three numbered statements (the page then refuses to render a form). */
export function splitStatements(paragraphs: readonly string[]): SplitStatements | null {
  const intro: string[] = [];
  const outro: string[] = [];
  const statements: SplitStatements["statements"] = [];
  for (const p of paragraphs) {
    const m = /^([1-3])\.\s+(.+)$/s.exec(p);
    if (m && Number(m[1]) === statements.length + 1) statements.push({ key: STATEMENT_KEYS[statements.length]!, text: m[2]! });
    else if (statements.length === 0) intro.push(p);
    else outro.push(p);
  }
  return statements.length === 3 ? { intro, statements, outro } : null;
}
