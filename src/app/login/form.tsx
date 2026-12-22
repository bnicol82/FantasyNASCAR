"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function LoginForm({ next, google, initial }: { next: string; google: boolean; initial: "in" | "up" }) {
  const router = useRouter();
  const [mode, setMode] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const joining = mode === "up";

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    setBusy(true);
    setError(null);
    const { error } = joining
      ? await authClient.signUp.email({ email, password, name: String(f.get("name")).trim() })
      : await authClient.signIn.email({ email, password });
    if (error) {
      setBusy(false);
      setError(error.status === 429 ? "Too many attempts. Wait a minute and try again." : (error.message ?? "That didn't work. Try again."));
      return;
    }
    router.push(next);
    router.refresh();
  }

  return (
    <div className="panel mx-auto w-full max-w-md p-6">
      <h1 className="display text-4xl uppercase">{joining ? "Create an account" : "Sign in"}</h1>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {joining && (
          <label className="block font-semibold">Your name
            <input name="name" className="input mt-1" autoComplete="name" required minLength={2} maxLength={40} />
          </label>
        )}
        <label className="block font-semibold">Email
          <input name="email" type="email" className="input mt-1" autoComplete="email" required />
        </label>
        <label className="block font-semibold">Password
          <input name="password" type="password" className="input mt-1" autoComplete={joining ? "new-password" : "current-password"} required minLength={8} />
          {joining && <span className="mt-1 block text-sm font-normal text-muted">At least 8 characters.</span>}
        </label>
        {error && <p role="alert" className="text-stop">{error}</p>}
        <button className="btn btn-primary w-full" disabled={busy}>{busy ? "One moment…" : joining ? "Create account" : "Sign in"}</button>
      </form>
      {google && (
        <button type="button" className="btn btn-quiet mt-3 w-full" onClick={() => authClient.signIn.social({ provider: "google", callbackURL: next })}>Continue with Google</button>
      )}
      <p className="mt-5 text-muted">
        {joining ? "Already have an account?" : "New here?"}{" "}
        <button type="button" className="font-semibold text-action underline underline-offset-2" onClick={() => { setMode(joining ? "in" : "up"); setError(null); }}>
          {joining ? "Sign in" : "Create an account"}
        </button>
      </p>
    </div>
  );
}
