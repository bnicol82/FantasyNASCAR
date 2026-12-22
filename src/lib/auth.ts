import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import * as schema from "@/lib/db/schema";
import { db } from "@/lib/db";

const { VERCEL_ENV, VERCEL_URL, VERCEL_BRANCH_URL, VERCEL_PROJECT_PRODUCTION_URL } = process.env;
const vercelHost = VERCEL_ENV === "production" ? VERCEL_PROJECT_PRODUCTION_URL : (VERCEL_BRANCH_URL ?? VERCEL_URL);

const google =
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }
    : null;
export const googleEnabled = google !== null;

const createAuth = () =>
  betterAuth({
    appName: "Fantasy NASCAR",
    baseURL: process.env.BETTER_AUTH_URL ?? (vercelHost ? `https://${vercelHost}` : "http://localhost:3000"),
    // Every address Vercel gives this deployment, so sign-in works on preview links too.
    trustedOrigins: [VERCEL_URL, VERCEL_BRANCH_URL, VERCEL_PROJECT_PRODUCTION_URL].filter(Boolean).map((h) => `https://${h}`),
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    socialProviders: google ? { google } : {},
    session: { expiresIn: 60 * 60 * 24 * 30, cookieCache: { enabled: true, maxAge: 300 } },
    // Functions don't share memory, so attempts are counted in the database.
    rateLimit: { storage: "database", modelName: "rateLimit" },
    plugins: [nextCookies()],
  });

let instance: ReturnType<typeof createAuth> | undefined;
/** Built on first use so `next build` doesn't need the secret or a database. */
export const getAuth = () => (instance ??= createAuth());

export const isConfigured = () => Boolean(process.env.DATABASE_URL && process.env.BETTER_AUTH_SECRET);

export const getUser = cache(async () => {
  if (!isConfigured()) return null;
  const session = await getAuth().api.getSession({ headers: await headers() });
  return session?.user ?? null;
});

export async function requireUser(next?: string) {
  const user = await getUser();
  if (!user) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  return user;
}
