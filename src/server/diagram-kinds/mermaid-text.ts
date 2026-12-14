/**
 * Text for a double-quoted Mermaid label, where brackets and parentheses are plain text. This app draws labels as
 * SVG text, which never decodes entity codes, so the characters that could end the quote or start an entity become
 * "_". Line breaks become spaces; a label is one Mermaid line. A run of "%" becomes one, since "%%" starts a comment
 * even inside a quoted edge label.
 */
export function plainLabel(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/["`#;&<>\\|]/g, "_")
    .replace(/%+/g, "%");
}
