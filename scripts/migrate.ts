import "./env";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

// Migrations take a session-level lock, which a pooled connection can't hold, so prefer Neon's direct URL.
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;

if (!url) {
  // Lets the very first Vercel deploy succeed before a database is connected. The site shows setup steps until then.
  console.warn("\n  DATABASE_URL is not set, so no migrations were run.\n  Connect a Neon database, then redeploy.\n");
} else {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    // Two deploys can build at once. The lock makes the second wait instead of racing.
    await client.query("select pg_advisory_lock(727274)");
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
    console.log("Database is up to date.");
  } finally {
    await client.end();
  }
}
