/** Plate colors by team, so cars are recognizable at a glance. [background, number] */
const TEAMS: [RegExp, string, string][] = [
  [/hendrick/i, "#14408c", "#ffffff"],
  [/gibbs/i, "#1c7a45", "#ffffff"],
  [/penske/i, "#f4d11f", "#0a0e12"],
  [/23xi/i, "#b3123a", "#ffffff"],
  [/trackhouse/i, "#1a9ed4", "#06131f"],
  [/rfk|roush/i, "#1d2f6f", "#ffffff"],
  [/childress/i, "#2b2f36", "#ffffff"],
  [/spire/i, "#e85d1a", "#0a0e12"],
  [/wood/i, "#d7272f", "#ffffff"],
  [/legacy/i, "#3aa6b9", "#06131f"],
  [/front row/i, "#f0a81e", "#0a0e12"],
  [/kaulig/i, "#58b947", "#06131f"],
  [/hyak|jtg/i, "#8a4fc7", "#ffffff"],
  [/haas|stewart/i, "#c9ced6", "#0a0e12"],
  [/ware/i, "#5a6472", "#ffffff"],
  [/jr ?motorsports/i, "#0f6e84", "#ffffff"],
  [/thorsport/i, "#a31f34", "#ffffff"],
  [/tricon/i, "#c43d2b", "#ffffff"],
  [/mcanally/i, "#2c5fa8", "#ffffff"],
];
const FALLBACK: [string, string][] = [["#34506e", "#ffffff"], ["#6b3f5b", "#ffffff"], ["#7a6326", "#ffffff"], ["#2f6a5e", "#ffffff"], ["#7d3b2c", "#ffffff"]];

export function plateColors(team: string | null, car: string): [string, string] {
  const match = team ? TEAMS.find(([re]) => re.test(team)) : undefined;
  if (match) return [match[1], match[2]];
  const n = [...(team || car)].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return FALLBACK[n % FALLBACK.length]!;
}
