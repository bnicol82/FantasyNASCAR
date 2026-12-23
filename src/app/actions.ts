"use server";

import { and, eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { after } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db, draftQueues, drafts, leagues, teams } from "@/lib/db";
import { CHAT_ALERTS, MAX_PICTURES, MESSAGE_LIMIT, POLL, REACTIONS, type ChatAlerts } from "@/lib/chat";
import { isKlipyUrl, MEDIA_KINDS } from "@/lib/klipy";
import { REPLACE_REASONS, type ReplaceReason } from "@/lib/game/full-time";
import { scoringSchema } from "@/lib/game/scoring";
import { FORMATS, fitSettings, isOpenPool, rosterSize, settingsSchema, type LeagueFormat } from "@/lib/game/settings";
import { commissionerDraftAction, makePick } from "@/lib/services/drafts";
import { addFullTime, dropFullTime, fitFullTimeSlots, replaceFullTime } from "@/lib/services/full-time";
import { createLeague, GameError, joinLeague, requireMember, rulesLocked } from "@/lib/services/leagues";
import { alertChat, deleteMessage, editMessage, react, sendMessage, setChatAlerts, vote } from "@/lib/services/chat";
import { adjustScore, fixLineup, undoAdjustment } from "@/lib/services/commissioner";
import { shareKlipy } from "@/lib/services/klipy";
import { saveLineup, swapDuringRace } from "@/lib/services/lineups";
import { addDrop, answerTrade, cancelBid, cancelTrade, offerTrade, placeBid, reviewTrade } from "@/lib/services/moves";
import { saveOdds } from "@/lib/services/odds";
import { notify, subscribe, unsubscribe } from "@/lib/services/push";
import { updateTeam } from "@/lib/services/teams";
import { TEAM_COLORS, TEAM_ICONS } from "@/lib/team-logo";

export type Result<T = void> = { ok: true; data: T } | { ok: false; error: string };

/** Does the work and shows the page as it is now. */
const run = <T>(work: () => Promise<T>) => quietly(async () => { const data = await work(); refresh(); return data; });

/** Does the work without reloading what's on screen, for things the page keeps up to date by itself. */
async function quietly<T>(work: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof GameError) return { ok: false, error: e.message };
    if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Check the form and try again." };
    console.error(e);
    return { ok: false, error: "Something went wrong on our side. Try again." };
  }
}

const name = (what: string) => z.string().trim().min(2, `${what} needs at least 2 characters.`).max(40, `${what} can be up to 40 characters.`);
const uuid = z.uuid();
const driverId = z.number().int().positive();

const newLeague = z
  .object({
    name: name("League name"),
    teamName: name("Team name"),
    seriesId: z.number().int().min(1).max(3),
    season: z.number().int().min(2020).max(2100),
    format: z.enum(FORMATS),
    settings: settingsSchema,
    scoring: scoringSchema,
    maxTeams: z.number().int().min(2, "A league needs room for at least 2 teams.").max(100),
    draftAt: z.iso.datetime().nullable(),
  })
  .superRefine((v, ctx) => {
    const problem = draftSizeProblem(v.format, v.maxTeams, rosterSize(v.format, v.settings));
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });

function draftSizeProblem(format: LeagueFormat, maxTeams: number, roster: number) {
  if (isOpenPool(format) || maxTeams * roster <= 36) return null;
  return `${maxTeams} teams with ${roster} drivers each needs ${maxTeams * roster} drivers, and a field has about 36. Lower the team limit or the roster size.`;
}

export async function createLeagueAction(input: z.input<typeof newLeague>): Promise<Result<string>> {
  const user = await requireUser();
  return run(async () => {
    const v = newLeague.parse(input);
    return createLeague(user.id, { ...v, settings: fitSettings(v.format, v.settings), draftAt: v.draftAt ? new Date(v.draftAt) : null });
  });
}

export async function joinLeagueAction(code: string, teamName: string): Promise<Result<string>> {
  const user = await requireUser();
  return run(() => joinLeague(user.id, z.string().max(40).parse(code), name("Team name").parse(teamName)));
}

const lineupInput = z.object({ starters: z.array(driverId).max(10), garage: z.array(driverId).max(3) });

export async function saveLineupAction(leagueId: string, raceId: number, lineup: z.input<typeof lineupInput>): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => void (await saveLineup(league, team.id, z.number().int().parse(raceId), lineupInput.parse(lineup))));
}

/** Returns how many drivers the pasted text had odds for. */
export async function saveOddsAction(leagueId: string, raceId: number, text: string): Promise<Result<number>> {
  const { league, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can add odds.");
    return saveOdds(league, z.number().int().parse(raceId), z.string().max(20_000, "That's a lot of text. Paste just the list of odds.").parse(text));
  });
}

export async function swapGarageAction(leagueId: string, raceId: number, starterId: number, garageId: number): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => void (await swapDuringRace(league, team.id, z.number().int().parse(raceId), driverId.parse(starterId), driverId.parse(garageId))));
}

export async function addDropAction(leagueId: string, add: number | null, drop: number | null): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(() => addDrop(league, team.id, driverId.nullable().parse(add), driverId.nullable().parse(drop)));
}

const bidInput = z.object({
  driverId, dropId: driverId.nullable(),
  amount: z.number({ error: "Enter how much you want to bid." }).int("Bids are in whole dollars.").min(0, "Bids can't be negative.").max(10_000),
});

export async function placeBidAction(leagueId: string, bid: z.input<typeof bidInput>): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => placeBid(league, team.id, bidInput.parse(bid)));
}

export async function cancelBidAction(leagueId: string, bidId: string): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => cancelBid(league, team.id, uuid.parse(bidId)));
}

const oneLine = (s: string) => s.replace(/\s+/g, " ");
const tradeInput = z.object({
  toTeamId: uuid, gives: z.array(driverId).max(20), gets: z.array(driverId).max(20),
  note: z.string().trim().max(200, "Notes can be up to 200 characters.").transform((s) => oneLine(s) || null),
});

export async function offerTradeAction(leagueId: string, input: z.input<typeof tradeInput>): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => offerTrade(league, team.id, tradeInput.parse(input)));
}

export async function tradeAction(leagueId: string, tradeId: string, action: "accept" | "decline" | "cancel" | "approve" | "veto"): Promise<Result> {
  const { league, team, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    const id = uuid.parse(tradeId);
    switch (z.enum(["accept", "decline", "cancel", "approve", "veto"]).parse(action)) {
      case "accept": return void (await answerTrade(league, team.id, id, true));
      case "decline": return void (await answerTrade(league, team.id, id, false));
      case "cancel": return cancelTrade(league, team.id, id);
      default:
        if (!isCommissioner) throw new GameError("Only the commissioner can do that.");
        return reviewTrade(league, id, action === "approve");
    }
  });
}

/* ---------- drafts ---------- */

export async function pickAction(leagueId: string, draftId: string, driver: number): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => void (await makePick(league, uuid.parse(draftId), team.id, driverId.parse(driver))));
}

export async function queueAction(leagueId: string, draftId: string, driverIds: number[]): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    const ids = [...new Set(z.array(driverId).max(60).parse(driverIds))];
    const draft = await db.query.drafts.findFirst({ where: and(eq(drafts.id, uuid.parse(draftId)), eq(drafts.leagueId, league.id)) });
    if (!draft) throw new GameError("That draft doesn't exist.");
    await db
      .insert(draftQueues)
      .values({ draftId: draft.id, teamId: team.id, driverIds: ids })
      .onConflictDoUpdate({ target: [draftQueues.draftId, draftQueues.teamId], set: { driverIds: ids } });
  });
}

export async function draftControlAction(leagueId: string, draftId: string, action: "start" | "pause" | "resume" | "autopick" | "shuffle"): Promise<Result> {
  const { league, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can do that.");
    await commissionerDraftAction(league, uuid.parse(draftId), z.enum(["start", "pause", "resume", "autopick", "shuffle"]).parse(action));
  });
}

/* ---------- league management ---------- */

const teamInput = z.object({
  name: name("Team name"),
  catchphrase: z.string().trim().max(80, "Your catchphrase can be up to 80 characters.").transform((s) => s.replace(/\s+/g, " ") || null),
  /** Left out when it hasn't changed. */
  logo: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("initials") }),
      z.object({ kind: z.literal("icon"), icon: z.enum(TEAM_ICONS), color: z.number().int().min(0).max(TEAM_COLORS.length - 1) }),
      z.object({ kind: z.literal("picture"), upload: z.base64().max(700_000, "That picture is too big.").transform((s) => Buffer.from(s, "base64")) }),
    ])
    .optional(),
});
export type TeamInput = z.input<typeof teamInput>;

/** Everyone edits their own team, and only theirs. */
export async function updateTeamAction(leagueId: string, input: TeamInput): Promise<Result> {
  const { team } = await requireMember(uuid.parse(leagueId));
  return run(async () => updateTeam(team.id, teamInput.parse(input)));
}

export async function addFullTimeAction(leagueId: string, driver: number): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(() => addFullTime(league, team.id, driverId.parse(driver)));
}

export async function dropFullTimeAction(leagueId: string, driver: number): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return run(() => dropFullTime(league, team.id, driverId.parse(driver)));
}

export async function replaceFullTimeAction(leagueId: string, teamId: string, outgoing: number, incoming: number | null, reason: ReplaceReason): Promise<Result> {
  const { league, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can replace a full-time driver.");
    await replaceFullTime(league, uuid.parse(teamId), driverId.parse(outgoing), driverId.nullable().parse(incoming), z.enum(REPLACE_REASONS).parse(reason));
  });
}

const rulesInput = z.object({
  name: name("League name"),
  maxTeams: z.number().int().min(2, "A league needs room for at least 2 teams.").max(100),
  settings: settingsSchema,
  scoring: scoringSchema,
  draftAt: z.iso.datetime().nullable(),
});

export async function updateRulesAction(leagueId: string, input: z.input<typeof rulesInput>): Promise<Result> {
  const { league, isCommissioner, teams: members } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can change the rules.");
    const parsed = rulesInput.parse(input);
    const v = { ...parsed, settings: fitSettings(league.format, parsed.settings) };
    if (v.maxTeams < members.length) throw new GameError(`You already have ${members.length} teams.`);
    const roster = rosterSize(league.format, v.settings);
    const problem = draftSizeProblem(league.format, v.maxTeams, roster);
    if (problem) throw new GameError(problem);
    await db.transaction(async (tx) => {
      await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.id, league.id)).for("update");
      const locked = await rulesLocked(league, tx);
      if (locked) throw new GameError(locked);
      await tx.update(leagues).set({ name: v.name, maxTeams: v.maxTeams, settings: v.settings, scoring: v.scoring }).where(eq(leagues.id, league.id));
      await tx
        .update(drafts)
        .set({ rounds: roster, ...(league.format === "season_draft" && { scheduledAt: v.draftAt ? new Date(v.draftAt) : null }) })
        .where(and(eq(drafts.leagueId, league.id), eq(drafts.status, "scheduled")));
      await fitFullTimeSlots(tx, { ...league, settings: v.settings });
    });
  });
}

export async function removeTeamAction(leagueId: string, teamId: string): Promise<Result> {
  const { league, isCommissioner, team } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    const target = uuid.parse(teamId);
    if (!isCommissioner && target !== team.id) throw new GameError("Only the commissioner can remove another team.");
    if (isCommissioner && target === team.id) throw new GameError("You run this league, so your team can't leave it.");
    await db.transaction(async (tx) => {
      await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.id, league.id)).for("update");
      const [active] = await tx.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.leagueId, league.id), sql`${drafts.status} in ('live', 'paused')`)).limit(1);
      if (active) throw new GameError("Teams can't leave while a draft is running.");
      await tx.delete(teams).where(and(eq(teams.id, target), eq(teams.leagueId, league.id)));
    });
  });
}

export async function deleteLeagueAction(leagueId: string, confirmName: string): Promise<Result> {
  const { league, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can delete the league.");
    if (confirmName.trim() !== league.name) throw new GameError("Type the league name exactly to delete it.");
    await db.delete(leagues).where(eq(leagues.id, league.id));
  });
}

/* ---------- commissioner fixes ---------- */

const reason = z.string().trim().min(3, "Say why, so the league knows.").max(200, "Reasons can be up to 200 characters.").transform(oneLine);

export async function fixLineupAction(leagueId: string, teamId: string, raceId: number, lineup: z.input<typeof lineupInput>, why: string): Promise<Result> {
  const { league, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can fix a lineup.");
    await fixLineup(league, uuid.parse(teamId), z.number().int().parse(raceId), lineupInput.parse(lineup), reason.parse(why));
  });
}

const adjustment = z
  .number({ error: "Enter how many points to add or take away." })
  .min(-1000, "That's more than 1,000 points.")
  .max(1000, "That's more than 1,000 points.")
  .refine((n) => n !== 0, "Enter a number other than zero.")
  .transform((n) => Math.round(n * 1000) / 1000);

export async function adjustScoreAction(leagueId: string, teamId: string, raceId: number, points: number, why: string): Promise<Result> {
  const { league, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can change a score.");
    await adjustScore(league, uuid.parse(teamId), z.number().int().parse(raceId), adjustment.parse(points), reason.parse(why));
  });
}

export async function undoAdjustmentAction(leagueId: string, id: string): Promise<Result> {
  const { league, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return run(async () => {
    if (!isCommissioner) throw new GameError("Only the commissioner can change a score.");
    await undoAdjustment(league, uuid.parse(id));
  });
}

/* ---------- chat ---------- */

const messageId = z.number().int().positive();
const words = z.string().trim().max(MESSAGE_LIMIT, `Messages can be up to ${MESSAGE_LIMIT.toLocaleString("en-US")} characters.`);
const klipyUrl = z.string().max(500).refine(isKlipyUrl, "GIFs come from KLIPY.");
const side = z.number().int().min(1).max(2000);
const media = z.object({ kind: z.enum(MEDIA_KINDS), id: z.string().min(1).max(200), url: klipyUrl, preview: klipyUrl, width: side, height: side, title: z.string().max(120) });
const choice = z.string().trim().min(1, "Fill in every choice.").max(POLL.length, `Choices can be up to ${POLL.length} characters.`);
const draft = z
  .object({
    /** Made up by the browser, so trying again never posts twice. */
    key: uuid,
    body: words,
    replyTo: messageId.nullable(),
    pictures: z.array(uuid).max(MAX_PICTURES, `A message can have up to ${MAX_PICTURES} pictures.`),
    media: media.nullable(),
    /** What was searched for to find it. */
    search: z.string().max(60).optional(),
    poll: z.array(choice).min(POLL.min, `A poll needs at least ${POLL.min} choices.`).max(POLL.max, `A poll can have up to ${POLL.max} choices.`).nullable(),
  })
  .refine((d) => !d.poll || d.body, "Ask a question for your poll.")
  .refine((d) => !d.poll || new Set(d.poll.map((c) => c.toLowerCase())).size === d.poll.length, "Two of those choices are the same.")
  .refine((d) => [d.pictures.length > 0, d.media, d.poll].filter(Boolean).length <= 1, "Send those as separate messages.");
export type MessageInput = z.input<typeof draft>;

export async function sendMessageAction(leagueId: string, input: MessageInput): Promise<Result<number>> {
  const { user, league, team } = await requireMember(uuid.parse(leagueId));
  return quietly(async () => {
    const { search, ...message } = draft.parse(input);
    const id = await sendMessage(league, team.id, message);
    after(() => Promise.all([alertChat(league, id), message.media && shareKlipy(user.id, message.media, search)]));
    return id;
  });
}

export async function editMessageAction(leagueId: string, id: number, body: string): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return quietly(async () => editMessage(league, team.id, messageId.parse(id), words.parse(body)));
}

export async function deleteMessageAction(leagueId: string, id: number): Promise<Result> {
  const { league, team, isCommissioner } = await requireMember(uuid.parse(leagueId));
  return quietly(async () => deleteMessage(league, team.id, isCommissioner, messageId.parse(id)));
}

export async function reactAction(leagueId: string, id: number, emoji: string, on: boolean): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return quietly(async () => react(league, team.id, messageId.parse(id), z.enum(REACTIONS).parse(emoji), z.boolean().parse(on)));
}

export async function voteAction(leagueId: string, id: number, choice: number | null): Promise<Result> {
  const { league, team } = await requireMember(uuid.parse(leagueId));
  return quietly(async () => vote(league, team.id, messageId.parse(id), z.number().int().min(0).nullable().parse(choice)));
}

export async function chatAlertsAction(leagueId: string, alerts: ChatAlerts): Promise<Result> {
  const { team } = await requireMember(uuid.parse(leagueId));
  return quietly(async () => void (await setChatAlerts(team.id, z.enum(CHAT_ALERTS).parse(alerts))));
}

/* ---------- reminders on this device ---------- */

const subscription = z.object({ endpoint: z.url().max(1000), keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }) });

export async function savePushAction(input: z.input<typeof subscription>): Promise<Result> {
  const user = await requireUser();
  return quietly(async () => subscribe(user.id, subscription.parse(input)));
}

export async function removePushAction(endpoint: string): Promise<Result> {
  const user = await requireUser();
  return quietly(async () => void (await unsubscribe(user.id, z.string().max(1000).parse(endpoint))));
}

export async function testPushAction(): Promise<Result> {
  const user = await requireUser();
  return quietly(async () => {
    const { sent } = await notify([user.id], { title: "Reminders are working", body: "You'll hear from us if your lineup isn't ready before it locks.", url: "/", tag: "test" });
    if (!sent) throw new GameError("The test didn't go through. Turn reminders off and on again, then retry.");
  });
}
