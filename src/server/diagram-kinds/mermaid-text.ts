/**
 * Text for a double-quoted Mermaid label, where brackets and parentheses are plain text. This app draws labels as
 * SVG text, which never decodes entity codes, so the characters that could end the quote or start an entity become
 * "_". Line breaks become spaces; a label is one Mermaid line. A run of "%" becomes one, since "%%{" starts a
 * directive even inside a quoted label, and "%%" a comment inside an ER entity's name.
 */
export function plainLabel(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/["`#;&<>\\|]/g, "_")
    .replace(/%+/g, "%");
}

/**
 * Mermaid reads `_id_` as italics and `__init__` as bold, and drops the underscores. Inside a word it does not, so
 * an invisible word joiner makes each run of them part of one. Apply it last, to text that is already safe and cut.
 */
export const keepUnderscores = (text: string) =>
  text
    .replace(/(?<![\p{L}\p{N}_])_/gu, "\u2060_")
    .replace(/_(?![\p{L}\p{N}_])/gu, "_\u2060");

/**
 * Whether a saved diagram has a label from before `plainLabel` reduced "%" runs, which Mermaid reads as a directive
 * or, in an ER diagram, a comment. No diagram type writes either on purpose.
 */
export function hasUnsafePercent(mermaid: string): boolean {
  return (
    mermaid.includes("%%{") ||
    (mermaid.startsWith("erDiagram") && mermaid.includes("%%"))
  );
}
