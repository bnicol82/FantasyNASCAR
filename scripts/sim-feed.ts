import { parseArgs } from "node:util";
import { createSim } from "./sim/feed";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "4010" },
    completed: { type: "string", default: "8" },
    "starts-in": { type: "string", default: "300" },
    "lap-ms": { type: "string", default: "3000" },
  },
});

const sim = createSim({
  season: new Date().getUTCFullYear(),
  completed: Number(values.completed),
  startsIn: Number(values["starts-in"]),
  lapMs: Number(values["lap-ms"]),
});
const port = await sim.listen(Number(values.port));
const next = sim.races[Number(values.completed)]!;
console.log(`Simulated NASCAR feed on http://localhost:${port} (all results are made up)
  ${values.completed} races finished. Next: ${next.name}, green flag ${next.at.toLocaleTimeString()}, ${next.laps} laps at ${values["lap-ms"]} ms each.
  Run the app with NASCAR_FEED_BASE=http://localhost:${port}
  Hold the race on a lap:  curl "http://localhost:${port}/sim?lap=120"   (lap=auto to resume)`);
