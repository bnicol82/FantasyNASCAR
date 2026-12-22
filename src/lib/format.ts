export const points = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
export const signed = (n: number) => (n > 0 ? `+${points(n)}` : points(n));
export const ordinal = (n: number) => {
  const r = n % 100;
  return `${n}${r >= 11 && r <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const duration = (seconds: number) =>
  seconds >= 3600 && seconds % 3600 === 0 ? plural(seconds / 3600, "hour") : seconds >= 60 && seconds % 60 === 0 ? plural(seconds / 60, "minute") : plural(seconds, "second");
