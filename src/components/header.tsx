"use client";

import { LogOut, Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { turnOffPush } from "@/lib/push-client";
import logo from "../../public/logo.png";
import { ThemeToggle } from "./theme";

const LINKS = [
  { href: "/", label: "My leagues", match: (p: string) => p === "/" || p.startsWith("/leagues") },
  { href: "/schedule", label: "Schedule", match: (p: string) => p.startsWith("/schedule") || p.startsWith("/races") },
  { href: "/drivers", label: "Drivers", match: (p: string) => p.startsWith("/drivers") },
];

export function Header({ user }: { user: { name: string; email: string } | null }) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const signOut = async () => {
    // While we can still say whose reminders these are. A device that won't answer shouldn't keep anyone signed in.
    await Promise.race([turnOffPush().catch(() => null), new Promise((done) => setTimeout(done, 4000))]);
    await authClient.signOut();
    router.push("/");
    router.refresh();
  };
  const links = LINKS.filter((l) => user || l.href !== "/").map((l) => (
    <Link
      key={l.href}
      href={l.href}
      onClick={() => setOpen(false)}
      aria-current={l.match(path) ? "page" : undefined}
      className="flex h-11 items-center rounded-md px-3 font-semibold text-pit-muted hover:text-white aria-[current=page]:text-white sm:h-14 sm:rounded-none sm:border-b-3 sm:border-transparent sm:aria-[current=page]:border-flag-yellow"
    >
      {l.label}
    </Link>
  ));

  return (
    <header className="on-pit sticky top-0 z-40 bg-pit text-white">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
        <Link href="/" className="shrink-0"><Image src={logo} alt="Fantasy NASCAR" className="h-10 w-auto" preload unoptimized /></Link>
        <nav aria-label="Main" className="hidden sm:flex">{links}</nav>
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          {user ? (
            <button type="button" onClick={signOut} className="hidden h-10 items-center gap-2 rounded-md px-2 text-sm text-pit-muted hover:bg-pit-2 hover:text-white sm:flex" title={`Signed in as ${user.email}`}>
              <LogOut className="size-4" aria-hidden /> Sign out
            </button>
          ) : (
            <Link href="/login" className="btn btn-sm hidden border-pit-line text-white hover:bg-pit-2 sm:inline-flex">Sign in</Link>
          )}
          <button type="button" className="grid size-10 place-items-center rounded-md text-pit-muted hover:text-white sm:hidden" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}>
            {open ? <X className="size-6" aria-hidden /> : <Menu className="size-6" aria-hidden />}
          </button>
        </div>
      </div>
      {open && (
        <nav aria-label="Main" className="border-t border-pit-line px-2 py-2 sm:hidden">
          {links}
          {user ? (
            <button type="button" onClick={signOut} className="flex h-11 w-full items-center px-3 font-semibold text-pit-muted">Sign out</button>
          ) : (
            <Link href="/login" onClick={() => setOpen(false)} className="flex h-11 items-center px-3 font-semibold text-white">Sign in</Link>
          )}
        </nav>
      )}
    </header>
  );
}
