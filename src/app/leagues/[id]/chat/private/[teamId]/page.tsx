import { ChevronLeft } from "lucide-react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Chat } from "@/components/chat/chat";
import { TeamBadge } from "@/components/team-badge";
import { getChat, privateRoom } from "@/lib/services/chat";
import { hasKlipy } from "@/lib/services/klipy";
import { requireMember } from "@/lib/services/leagues";
import { pushKey } from "@/lib/services/push";
import { teamNames } from "@/lib/services/view";

type Props = { params: Promise<{ id: string; teamId: string }> };

export const metadata: Metadata = { title: "Private messages" };
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default async function ConversationPage({ params }: Props) {
  const { id, teamId } = await params;
  const { league, team, teams } = await requireMember(id);
  const other = teams.find((t) => t.id === teamId);
  if (!other || other.id === team.id) notFound();
  const [initial, publicKey] = await Promise.all([privateRoom(league, team.id, other.id).then((room) => getChat(room, 50)), pushKey()]);
  return (
    <>
      <div className="flex items-center gap-3 max-sm:border-b max-sm:border-line max-sm:bg-panel max-sm:p-2 sm:mb-3">
        <Link href={`/leagues/${league.id}/chat/private`} className="btn btn-quiet btn-sm px-2 lg:hidden" aria-label="All private messages"><ChevronLeft className="size-5" aria-hidden /></Link>
        <TeamBadge team={other} />
        <h3 className="min-w-0 leading-tight"><strong className="block truncate">{other.name}</strong><span className="block truncate text-sm font-normal text-muted">{other.managerName}, private</span></h3>
      </div>
      <Chat key={other.id} to={other.id} leagueId={league.id} myTeamId={team.id} isCommissioner={false} teams={teamNames([team, other])} initial={initial} seenBefore={initial.seen[team.id] ?? 0} gifs={hasKlipy()} alerts={team.chatAlerts} publicKey={publicKey} />
    </>
  );
}
