"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { joinLeagueAction } from "@/app/actions";
import { useAction } from "@/components/use-action";

export function JoinForm({ code, suggested }: { code: string; suggested: string }) {
  const router = useRouter();
  const [teamName, setTeamName] = useState("");
  const { pending, error, run } = useAction();
  return (
    <form className="mt-5 space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => joinLeagueAction(code, teamName || suggested), (id) => router.push(`/leagues/${id}`)); }}>
      <label className="block font-semibold">Team name<input className="input mt-1 font-normal" value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder={suggested} maxLength={40} /></label>
      {error && <p role="alert" className="text-stop">{error}</p>}
      <button className="btn btn-primary w-full" disabled={pending}>{pending ? "Joining…" : "Join league"}</button>
    </form>
  );
}
