/** Plain lowercase words with single spaces, so "Suárez's" and "A.J." compare the way people type them. */
export function toWords(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/'s\b/g, "")
    .replace(/[.']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * A driver's name as regular expressions, one per word. Writers drop "Jr." and spell out middle initials, so
 * "John H. Nemechek" also has to match "John Hunter Nemechek".
 */
export function nameParts(fullName: string): string[] {
  const words = toWords(fullName).split(" ").filter((w) => !["jr", "sr", "ii", "iii", "iv"].includes(w));
  return words.map((w, i) => (i > 0 && i < words.length - 1 && w.length === 1 ? `${w}[a-z]*` : w));
}

/** Finds a driver in toWords() text. Null for a lone surname: "Bell" would match far too much. */
export function namePattern(fullName: string): string | null {
  const parts = nameParts(fullName);
  return parts.length < 2 ? null : `(^| )${parts.join(" ")}( |$)`;
}
