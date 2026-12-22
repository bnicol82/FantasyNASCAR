import "./env";
import { refreshAll, syncHealth } from "@/lib/nascar/sync";

/** Load every race this season (and what the off-season needs from the last one) in one go. */
let total = 0;
for (;;) {
  const { racesRefreshed, remaining } = await refreshAll({ budgetMs: 60_000, force: total === 0 });
  total += racesRefreshed;
  console.log(`${total} races refreshed, ${remaining} waiting`);
  if (!racesRefreshed || !remaining) break;
}
const { error } = await syncHealth();
if (error) console.error(error);
process.exit(error ? 1 : 0);
