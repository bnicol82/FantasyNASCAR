import { existsSync } from "node:fs";

// Next.js reads these on its own; scripts have to ask. Values already in the environment win.
for (const file of [".env.local", ".env"]) if (existsSync(file)) process.loadEnvFile(file);
