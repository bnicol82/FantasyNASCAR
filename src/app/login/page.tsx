import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getUser, googleEnabled } from "@/lib/auth";
import { LoginForm } from "./form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; new?: string }> }) {
  const { next, new: isNew } = await searchParams;
  // Only same-site paths, so a crafted link can't send someone elsewhere after signing in.
  const target = next && /^\/(?![/\\])/.test(next) ? next : "/";
  if (await getUser()) redirect(target);
  return (
    <div className="px-4 py-12">
      <LoginForm next={target} google={googleEnabled} initial={isNew ? "up" : "in"} />
    </div>
  );
}
