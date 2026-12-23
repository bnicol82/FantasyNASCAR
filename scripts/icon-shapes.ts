/** Writes the lines each team icon is drawn with to src/lib/icon-shapes.json, for pictures made on the server. Run it after changing TEAM_ICONS or updating lucide-react. */
import { writeFileSync } from "node:fs";
import { TEAM_ICONS } from "../src/lib/team-logo";

const shapes: Record<string, [string, Record<string, string>][]> = {};
for (const icon of TEAM_ICONS) {
  const { __iconData } = await import(`../node_modules/lucide-react/dist/esm/icons/${icon === "car" ? "car-front" : icon}.mjs`);
  shapes[icon] = __iconData.node.map(([tag, attributes]: [string, Record<string, string>]) => [tag, Object.fromEntries(Object.entries(attributes).filter(([name]) => name !== "key"))]);
}
writeFileSync(new URL("../src/lib/icon-shapes.json", import.meta.url), `${JSON.stringify(shapes)}\n`);
