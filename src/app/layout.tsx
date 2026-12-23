import type { Metadata, Viewport } from "next";
import { Sofia_Sans, Sofia_Sans_Extra_Condensed } from "next/font/google";
import { after } from "next/server";
import type { ReactNode } from "react";
import { Header } from "@/components/header";
import { SetupSteps } from "@/components/setup-steps";
import { ThemeProvider } from "@/components/theme";
import { getUser, isConfigured } from "@/lib/auth";
import { ensureBootstrapped, refreshAll, syncHealth } from "@/lib/nascar/sync";
import { sendReminders } from "@/lib/services/reminders";
import { claim } from "@/lib/sync-state";
import { LocalTime } from "@/components/time";
import "./globals.css";

const body = Sofia_Sans({ subsets: ["latin"], variable: "--font-sofia" });
const display = Sofia_Sans_Extra_Condensed({ subsets: ["latin"], variable: "--font-sofia-xc", style: ["normal", "italic"], weight: ["700", "800", "900"] });

export const metadata: Metadata = {
  title: { default: "Fantasy NASCAR", template: "%s | Fantasy NASCAR" },
  description: "Season drafts, weekly starts and weekly drafts for NASCAR leagues, with live scoring and garage swaps.",
  appleWebApp: { title: "Fantasy NASCAR", statusBarStyle: "black" },
};
export const viewport: Viewport = { themeColor: "#0a0e12" };

/** Every page depends on who's asking, and a build without a database must not bake in the setup screen. */
export const dynamic = "force-dynamic";
/** Room for the background refresh that follows a page view. */
export const maxDuration = 60;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const configured = isConfigured();
  if (configured) {
    await ensureBootstrapped();
    after(async () => {
      await refreshAll().catch((e) => console.error("[sync]", e));
      // The hourly job does this too. Here it covers a site without one.
      if (await claim("reminders", 20 * 60_000)) await sendReminders();
    });
  }
  const [user, health] = configured ? await Promise.all([getUser(), syncHealth()]) : [null, null];
  return (
    <html lang="en" suppressHydrationWarning className={`${body.variable} ${display.variable}`}>
      <body className="flex min-h-dvh flex-col antialiased">
        <ThemeProvider>
          <a href="#main" className="btn btn-primary absolute left-2 top-2 z-50 -translate-y-20 focus:translate-y-0">Skip to content</a>
          <Header user={user && { name: user.name, email: user.email }} />
          <main id="main" className="flex-1">{configured ? children : <SetupSteps />}</main>
          <footer className="[body:has([data-fills-screen])_&]:max-sm:hidden mx-auto w-full max-w-6xl px-4 py-8 text-sm text-muted">
            <p>
              {health?.updatedAt ? <>Race data from NASCAR, checked <LocalTime at={health.updatedAt.toISOString()} />. </> : null}
              {health?.error ? <span className="text-stop">The NASCAR feed isn&apos;t responding right now, so some data may be out of date. </span> : null}
              An independent project, not affiliated with NASCAR.
            </p>
          </footer>
        </ThemeProvider>
      </body>
    </html>
  );
}
