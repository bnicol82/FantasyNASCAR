import { nameParts } from "@/lib/names";

/** Odds are kept the American way: +450 wins $450 on a $100 bet, -110 needs $110 to win $100. */
export const formatOdds = (american: number) => (american > 0 ? `+${american}` : `−${-american}`);

/** The chance of winning that the odds stand for, from 0 to 1. Bigger favorites score higher. */
export const oddsChance = (american: number) => (american > 0 ? 100 / (american + 100) : -american / (-american + 100));

const simplify = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/'s\b|'/g, "")
    .replace(/[‐-―−]/g, "-")
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    // Drops the dots in "A.J." and "Jr." but keeps the one in "4.5/1".
    .replace(/\.(?!\d)|(?<!\d)\./g, "");

/** How far past a name its odds can be. Long enough for a car number and team in between. */
const REACH = 60;

function readOdds(text: string): number | null {
  const american = /(?<![\w./-])[+-]\d{3,6}(?!\d)/.exec(text);
  const fraction = /(?<![\w.$+-])(\d{1,4}(?:\.\d+)?)(?:\s?[/-]\s?|\s+to\s+)(\d{1,3})(?![\w.])/.exec(text);
  const even = /(?<![a-z])(?:even|evs)(?![a-z]|[^\S\n]+[a-z])/.exec(text);
  const first = [american, fraction, even].filter((m) => m != null).sort((a, b) => a.index - b.index)[0];
  if (!first) return null;
  if (first === even) return 100;
  if (first === american) return Number(first[0]);
  const [win, stake] = [Number(first[1]), Number(first[2])];
  if (!win || !stake) return null;
  return Math.round(win >= stake ? (100 * win) / stake : (-100 * stake) / win);
}

/**
 * Reads race winner odds out of text copied from a sportsbook or an article: each driver's name, then their odds,
 * on the same line or the next. Understands +450, 9/2, 9-2 and "9 to 2".
 */
export function parseOdds(text: string, drivers: { id: number; name: string }[]): Map<number, number> {
  const page = simplify(text);
  const field = drivers.map((d) => ({ id: d.id, parts: nameParts(d.name) })).filter((d) => d.parts.length > 1);
  const find = (pattern: string) => [...page.matchAll(new RegExp(`(?<![a-z0-9])${pattern}(?![a-z0-9])`, "g"))].map((m) => ({ at: m.index, end: m.index + m[0].length }));

  const names = field.flatMap((d) => find(d.parts.join("[^a-z0-9]+")).map((m) => ({ id: d.id, ...m })));
  const full = [...names];
  for (const d of field) {
    // "Larson" or "K. Larson" is enough when nobody else in the field shares the surname.
    const last = d.parts.at(-1)!;
    if (field.some((o) => o !== d && o.parts.at(-1) === last)) continue;
    for (const m of find(last)) {
      if (full.some((f) => m.at < f.end && f.at < m.end)) continue;
      const before = /([a-z]+)[^\S\n]*$/.exec(page.slice(Math.max(0, m.at - 30), m.at))?.[1] ?? "";
      const first = d.parts[0]!;
      // Any other first name means a different person: Kurt Busch isn't Kyle.
      if (before.length > 2 && !first.startsWith(before) && !before.startsWith(first)) continue;
      names.push({ id: d.id, ...m });
    }
  }

  names.sort((a, b) => a.at - b.at);
  const listed = new Map<number, number>();
  const mentioned = new Map<number, number>();
  for (const [i, name] of names.entries()) {
    const value = readOdds(page.slice(name.end, Math.min(name.end + REACH, names[i + 1]?.at ?? Infinity)));
    if (value == null) continue;
    // A name that starts its line is a list entry, which beats odds quoted in passing.
    const into = /(?:^|\n)[^a-z\n]*$/.test(page.slice(Math.max(0, name.at - 20), name.at)) ? listed : mentioned;
    if (!into.has(name.id)) into.set(name.id, value);
  }
  return new Map([...mentioned, ...listed]);
}
