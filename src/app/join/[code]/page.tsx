import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { chopRules, FORMAT_INFO, isHeadToHead, STANDINGS_INFO } from "@/lib/game/settings";
import { SERIES } from "@/lib/nascar/series";
import { getInvite } from "@/lib/services/leagues";
import { JoinForm } from "./form";

export const metadata: Metadata = { title: "Join a league" };

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const [user, invite] = await Promise.all([getUser(), getInvite(code)]);
  if (!invite) {
    return (
      <div className="mx-auto max-w-md px-4 py-12">
        <h1 className="display text-4xl uppercase">No league with that code</h1>
        <p className="mt-2 text-muted">Check the code with whoever sent it. Codes are 8 letters and numbers.</p>
        <Link href="/" className="btn btn-quiet mt-5">Back to my leagues</Link>
      </div>
    );
  }
  const { league, teams } = invite;
  if (user && teams.some((t) => t.userId === user.id)) redirect(`/leagues/${league.id}`);
  const next = encodeURIComponent(`/join/${league.inviteCode}`);
  return (
    <div className="px-4 py-12">
      <div className="panel mx-auto max-w-md p-6">
        <p className="text-muted">You&apos;re invited to join</p>
        <h1 className="display text-4xl uppercase">{league.name}</h1>
        <p className="mt-2">{FORMAT_INFO[league.format].name}, {isHeadToHead(league.settings) ? "head to head" : chopRules(league.settings) ? "chopped" : "total points"}, {SERIES[league.seriesId]?.name} {league.season}. {teams.length} of {league.maxTeams} teams are in.</p>
        <p className="mt-2 text-muted">{FORMAT_INFO[league.format].summary}{chopRules(league.settings) && ` ${STANDINGS_INFO.chopped.summary}`}</p>
        {user ? <JoinForm code={league.inviteCode} suggested={`${user.name.split(" ")[0]} Racing`} /> : (
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href={`/login?new=1&next=${next}`} className="btn btn-primary">Create an account to join</Link>
            <Link href={`/login?next=${next}`} className="btn btn-quiet">Sign in</Link>
          </div>
        )}
      </div>
    </div>
  );
}
