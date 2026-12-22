import { attachDatabasePool } from "@vercel/functions";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
/** Either the pool or an open transaction. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Conn = Db | Tx;

const globalForDb = globalThis as unknown as { __fantasyDb?: Db };

function connect(): Db {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set. Connect a Neon database to this project.");
  const pool = new Pool({ connectionString, max: 10, idleTimeoutMillis: 5_000 });
  // Lets Vercel close idle connections before it suspends a function.
  attachDatabasePool(pool);
  return drizzle(pool, { schema });
}

/** Connects on first use, so a build without DATABASE_URL still succeeds. */
export const db: Db = new Proxy({} as Db, {
  get(_, key) {
    const real = (globalForDb.__fantasyDb ??= connect());
    const value = Reflect.get(real, key, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export * from "./schema";
