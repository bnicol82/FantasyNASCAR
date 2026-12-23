import {
  bigint, boolean, customType, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { ChatAlerts } from "@/lib/chat";
import type { Chop } from "@/lib/game/chopped";
import type { ReplaceReason } from "@/lib/game/full-time";
import type { Pairing } from "@/lib/game/matchups";
import type { LeagueSettings } from "@/lib/game/settings";
import type { Scoring } from "@/lib/game/scoring";
import type { Bid, BidOutcome } from "@/lib/game/waivers";
import type { Media } from "@/lib/klipy";
import { openBid, openIds, sealBid, sealIds } from "@/lib/seal";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
/** A list of drivers that is encrypted when written and opened when read. An unreadable one comes back empty. */
const secretDriverIds = customType<{ data: number[]; driverData: unknown }>({
  dataType: () => "jsonb",
  toDriver: (ids) => JSON.stringify(sealIds(ids)),
  fromDriver: (stored) => openIds(stored) ?? [],
});
/** Writes the list as is, once it has stopped being a secret. */
export const openDriverIds = (ids: number[]) => sql`${JSON.stringify(ids)}::jsonb`;
/** A free agent bid, encrypted until it's opened. One that can't be read comes back null. */
const secretBid = customType<{ data: Bid | null; driverData: unknown }>({
  dataType: () => "jsonb",
  toDriver: (bid) => JSON.stringify(sealBid(bid)),
  fromDriver: (stored) => openBid<Bid>(stored),
});
/** Writes a bid as is, once it has been opened. */
export const opened = (bid: Bid) => sql`${JSON.stringify(bid)}::jsonb`;
const createdAt = () => ts("created_at").notNull().defaultNow();

/* ---------- accounts (shape required by Better Auth) ---------- */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/* ---------- NASCAR data, keyed by NASCAR's own ids ---------- */

export const raceStatus = pgEnum("race_status", ["scheduled", "live", "final"]);

export const drivers = pgTable("drivers", {
  id: integer("id").primaryKey(),
  fullName: text("full_name").notNull(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  photoUrl: text("photo_url"),
  /** The driver's page on nascar.com. */
  pageUrl: text("page_url"),
});

export const races = pgTable(
  "races",
  {
    id: integer("id").primaryKey(),
    seriesId: integer("series_id").notNull(),
    season: integer("season").notNull(),
    /** Position among points races, 1-based. Null for exhibitions, which leagues skip. */
    week: integer("week"),
    name: text("name").notNull(),
    trackName: text("track_name").notNull(),
    scheduledAt: ts("scheduled_at").notNull(),
    /** Only the date is known; scheduledAt is midnight Eastern that day. */
    startTbd: boolean("start_tbd").notNull().default(false),
    /** Start of the first qualifying session, once NASCAR has posted it. */
    qualifyingAt: ts("qualifying_at"),
    tv: text("tv"),
    laps: integer("laps").notNull().default(0),
    distance: doublePrecision("distance").notNull().default(0),
    stageLaps: jsonb("stage_laps").$type<number[]>().notNull().default([]),
    isPlayoff: boolean("is_playoff").notNull().default(false),
    /** Set when a race is moved to a later time after its lineups had locked. Everyone has seen them, so they stay locked. */
    lineupsSeen: boolean("lineups_seen").notNull().default(false),
    status: raceStatus("status").notNull().default("scheduled"),
    winnerDriverId: integer("winner_driver_id"),
    currentLap: integer("current_lap").notNull().default(0),
    currentStage: integer("current_stage"),
    flag: integer("flag"),
    /** Last attempt to read the live feed. Used to share one request between everyone watching. */
    liveAttemptedAt: ts("live_attempted_at"),
    /** Last successful read of the live feed for this race. */
    liveCheckedAt: ts("live_checked_at"),
    resultsSyncedAt: ts("results_synced_at"),
  },
  (t) => [index("races_season_idx").on(t.seriesId, t.season, t.scheduledAt)],
);

/** One car in one race. Before the race this is the entry list; during it, the running order; after, the results. */
export const raceEntries = pgTable(
  "race_entries",
  {
    raceId: integer("race_id").notNull().references(() => races.id, { onDelete: "cascade" }),
    driverId: integer("driver_id").notNull().references(() => drivers.id),
    carNumber: text("car_number").notNull(),
    team: text("team"),
    manufacturer: text("manufacturer"),
    start: integer("start"),
    finish: integer("finish"),
    lapsCompleted: integer("laps_completed").notNull().default(0),
    lapsLed: integer("laps_led").notNull().default(0),
    stages: jsonb("stages").$type<Record<string, number>>().notNull().default({}),
    pole: boolean("pole").notNull().default(false),
    /** NASCAR's finishing status, e.g. "Running", "Accident", "Engine". */
    status: text("status"),
    disqualified: boolean("disqualified").notNull().default(false),
    bestLapTime: doublePrecision("best_lap_time"),
    officialPoints: integer("official_points"),
  },
  (t) => [primaryKey({ columns: [t.raceId, t.driverId] }), index("race_entries_driver_idx").on(t.driverId)],
);

/** Headlines from public news feeds. Only the headline and link are shown; the story stays on the publisher's site. */
export const newsStories = pgTable(
  "news_stories",
  {
    /** The link without its tracking parameters, so a story listed by two feeds is kept once. */
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    title: text("title").notNull(),
    url: text("url").notNull(),
    /** Headline, summary and tags as plain lowercase words, for finding a driver's name. */
    words: text("words").notNull(),
    publishedAt: ts("published_at").notNull(),
  },
  (t) => [index("news_stories_published_idx").on(t.publishedAt)],
);

/** Remembers when each background refresh last ran, so requests don't repeat each other's work. */
export const syncState = pgTable("sync_state", {
  key: text("key").primaryKey(),
  attemptedAt: ts("attempted_at").notNull(),
  succeededAt: ts("succeeded_at"),
  error: text("error"),
});

/* ---------- leagues ---------- */

export const leagueFormat = pgEnum("league_format", ["season_draft", "weekly_starts", "weekly_draft", "one_and_done"]);

export const leagues = pgTable("leagues", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  inviteCode: text("invite_code").notNull().unique(),
  commissionerId: text("commissioner_id").notNull().references(() => user.id),
  seriesId: integer("series_id").notNull(),
  season: integer("season").notNull(),
  format: leagueFormat("format").notNull(),
  settings: jsonb("settings").$type<LeagueSettings>().notNull(),
  scoring: jsonb("scoring").$type<Scoring>().notNull(),
  maxTeams: integer("max_teams").notNull(),
  /** First points race that counts. */
  startWeek: integer("start_week").notNull(),
  /** Teams already knocked out of a chopped league, in order. */
  chops: jsonb("chops").$type<Chop[]>().notNull().default([]),
  /** The season before this one, when the league has been brought back. It can only be brought back once a year. */
  previousId: uuid("previous_id").unique().references((): AnyPgColumn => leagues.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    catchphrase: text("catchphrase"),
    /** A ready-made icon, or the version of the uploaded picture in team_logos. See parseLogo. */
    logo: text("logo"),
    /** The last chat message this manager has seen. */
    chatSeen: integer("chat_seen").notNull().default(0),
    /** Which chat messages this manager gets a notification for. */
    chatAlerts: text("chat_alerts").$type<ChatAlerts>().notNull().default("mentions"),
    /** When they last pressed a key in the chat. */
    typingAt: ts("typing_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("teams_league_user_idx").on(t.leagueId, t.userId), index("teams_user_idx").on(t.userId)],
);

/** Kept apart from teams, so listing teams never loads the pictures. */
export const teamLogos = pgTable("team_logos", {
  teamId: uuid("team_id").primaryKey().references(() => teams.id, { onDelete: "cascade" }),
  image: bytea("image").notNull(),
});

/** Drivers a team has named full-time, past and present. */
export const fullTimeDrivers = pgTable(
  "full_time_drivers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    driverId: integer("driver_id").notNull().references(() => drivers.id),
    addedAt: ts("added_at").notNull().defaultNow(),
    /** Set when the commissioner replaces them. */
    removedAt: ts("removed_at"),
    reason: text("reason").$type<ReplaceReason>(),
  },
  (t) => [uniqueIndex("full_time_active_idx").on(t.teamId, t.driverId).where(sql`${t.removedAt} is null`)],
);

export const draftStatus = pgEnum("draft_status", ["scheduled", "live", "paused", "complete"]);

export const drafts = pgTable(
  "drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    /** Null for a season draft. */
    raceId: integer("race_id").references(() => races.id, { onDelete: "cascade" }),
    status: draftStatus("status").notNull().default("scheduled"),
    scheduledAt: ts("scheduled_at"),
    order: jsonb("order").$type<string[]>().notNull().default([]),
    rounds: integer("rounds").notNull().default(0),
    currentPick: integer("current_pick").notNull().default(1),
    deadline: ts("deadline"),
    completedAt: ts("completed_at"),
  },
  // nullsNotDistinct so a league can only ever have one season draft (race_id null).
  (t) => [unique("drafts_league_race_key").on(t.leagueId, t.raceId).nullsNotDistinct()],
);

export const draftPicks = pgTable(
  "draft_picks",
  {
    draftId: uuid("draft_id").notNull().references(() => drafts.id, { onDelete: "cascade" }),
    pick: integer("pick").notNull(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    driverId: integer("driver_id").notNull().references(() => drivers.id),
    auto: boolean("auto").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.draftId, t.pick] }), uniqueIndex("draft_picks_driver_idx").on(t.draftId, t.driverId)],
);

/** A team's private wish list for one draft, used when their clock runs out. */
export const draftQueues = pgTable(
  "draft_queues",
  {
    draftId: uuid("draft_id").notNull().references(() => drafts.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    driverIds: jsonb("driver_ids").$type<number[]>().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.draftId, t.teamId] })],
);

/** Season-long ownership. The unique index is what makes rosters exclusive. */
export const rosterDrivers = pgTable(
  "roster_drivers",
  {
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    driverId: integer("driver_id").notNull().references(() => drivers.id),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    acquiredAt: ts("acquired_at").notNull().defaultNow(),
    viaDraft: boolean("via_draft").notNull(),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.driverId] }), index("roster_team_idx").on(t.teamId)],
);

export const lineups = pgTable(
  "lineups",
  {
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    raceId: integer("race_id").notNull().references(() => races.id, { onDelete: "cascade" }),
    /** Sealed until the race locks, then rewritten in the open by closeRace. */
    starters: secretDriverIds("starters").notNull(),
    garage: secretDriverIds("garage").notNull(),
    /** What the lineup was when qualifying started, kept once it's been changed after that. Cleared when the race locks. */
    startersBefore: secretDriverIds("starters_before"),
    garageBefore: secretDriverIds("garage_before"),
    /** True when the app filled this in because the manager didn't. */
    auto: boolean("auto").notNull().default(false),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.raceId] })],
);

/** Race winner odds a league's commissioner has entered, as American odds by driver id. */
export const raceOdds = pgTable(
  "race_odds",
  {
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    raceId: integer("race_id").notNull().references(() => races.id, { onDelete: "cascade" }),
    lines: jsonb("lines").$type<Record<string, number>>().notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.raceId] })],
);

export const garageSwaps = pgTable(
  "garage_swaps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    raceId: integer("race_id").notNull().references(() => races.id, { onDelete: "cascade" }),
    outDriverId: integer("out_driver_id").notNull(),
    inDriverId: integer("in_driver_id").notNull(),
    lap: integer("lap").notNull(),
    stage: integer("stage"),
    createdAt: createdAt(),
  },
  (t) => [index("garage_swaps_race_idx").on(t.raceId, t.teamId)],
);

/** Marks that a race has locked for a league: missed lineups are filled in and matchups are settled. */
export const leagueRaces = pgTable(
  "league_races",
  {
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    raceId: integer("race_id").notNull().references(() => races.id, { onDelete: "cascade" }),
    lineupsClosedAt: ts("lineups_closed_at").notNull().defaultNow(),
    /** Who faced whom, in head-to-head leagues. */
    matchups: jsonb("matchups").$type<Pairing[]>(),
    /** Every team's drivers at the time, in leagues that draft for the season. Later trades and pickups don't change them. */
    rosters: jsonb("rosters").$type<Record<string, number[]>>(),
    /** When the recap went out in the chat. */
    recapAt: ts("recap_at"),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.raceId] })],
);

/* ---------- free agent bids and trades ---------- */

export const waiverBids = pgTable(
  "waiver_bids",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    /** Sealed until bids are opened, then rewritten in the open. */
    bid: secretBid("bid").notNull(),
    /** Null while it's waiting. */
    outcome: text("outcome").$type<BidOutcome>(),
    openedAt: ts("opened_at"),
    createdAt: createdAt(),
  },
  (t) => [index("waiver_bids_league_idx").on(t.leagueId, t.openedAt)],
);

/**
 * open: waiting for the other team. accepted: waiting for the commissioner. done: drivers have changed teams.
 * void: a driver in it left their team some other way.
 */
export type TradeStatus = "open" | "accepted" | "done" | "declined" | "cancelled" | "vetoed" | "void";

export const trades = pgTable(
  "trades",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    fromTeamId: uuid("from_team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    toTeamId: uuid("to_team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    /** Drivers the team making the offer gives up. */
    gives: jsonb("gives").$type<number[]>().notNull(),
    /** Drivers it gets. */
    gets: jsonb("gets").$type<number[]>().notNull(),
    note: text("note"),
    status: text("status").$type<TradeStatus>().notNull().default("open"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("trades_league_idx").on(t.leagueId, t.status)],
);

/* ---------- commissioner changes ---------- */

/** Points the commissioner has added to or taken from a team's score in one race. */
export const scoreAdjustments = pgTable(
  "score_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    raceId: integer("race_id").notNull().references(() => races.id, { onDelete: "cascade" }),
    points: doublePrecision("points").notNull(),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("score_adjustments_team_idx").on(t.teamId)],
);

/* ---------- chat ---------- */

/** A private conversation between two managers. It starts with its first message, and goes when either team leaves. */
export const privateChats = pgTable(
  "private_chats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    /** The two teams, lowest id first, so there's only ever one conversation between them. */
    firstTeamId: uuid("first_team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    secondTeamId: uuid("second_team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [unique("private_chats_pair_key").on(t.firstTeamId, t.secondTeamId), index("private_chats_second_idx").on(t.secondTeamId)],
);

/** Where each of the two is up to. */
export const privateChatMembers = pgTable(
  "private_chat_members",
  {
    chatId: uuid("chat_id").notNull().references(() => privateChats.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    seen: integer("seen").notNull().default(0),
    typingAt: ts("typing_at"),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.teamId] }), index("private_chat_members_team_idx").on(t.teamId)],
);

export const leagueMessages = pgTable(
  "league_messages",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    /** The private conversation this belongs to. Null for the league's own chat, so anything reading that has to ask for null. */
    privateChatId: uuid("private_chat_id").references(() => privateChats.id, { onDelete: "cascade" }),
    /** Who wrote it. Null for league news, and for a team that has since left. */
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    /** The app reporting a trade, a pickup or something the commissioner did. Nobody can delete these. */
    news: boolean("news").notNull().default(false),
    /** The race this news is the recap of, by its number in the season. */
    recapWeek: integer("recap_week"),
    /** Mentions are kept as <@team id>, so they follow a team that changes its name. Can be empty when there's something else to show. */
    body: text("body").notNull(),
    /** Made up by the sender's browser, so trying again after a lost connection never posts twice. */
    key: uuid("key").unique(),
    /** The message this answers. It may have been deleted since. */
    replyTo: integer("reply_to"),
    media: jsonb("media").$type<Media>(),
    /** The choices, from when the chat had polls. Nothing reads or writes this now, but what people asked is still here. */
    poll: jsonb("poll").$type<string[]>(),
    editedAt: ts("edited_at"),
    createdAt: createdAt(),
  },
  (t) => [index("league_messages_league_idx").on(t.leagueId, t.id), index("league_messages_private_idx").on(t.privateChatId, t.id)],
);

/** Pictures in the chat. They're uploaded first, and join their message when it's sent. */
export const chatPictures = pgTable(
  "chat_pictures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leagueId: uuid("league_id").notNull().references(() => leagues.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    messageId: integer("message_id").references(() => leagueMessages.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    image: bytea("image").notNull(),
    bytes: integer("bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("chat_pictures_message_idx").on(t.messageId), index("chat_pictures_team_idx").on(t.teamId, t.createdAt)],
);

export const chatReactions = pgTable(
  "chat_reactions",
  {
    messageId: integer("message_id").notNull().references(() => leagueMessages.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.teamId, t.emoji] })],
);

/** Votes from when the chat had polls. Kept like leagueMessages.poll, and not used. */
export const chatVotes = pgTable(
  "chat_votes",
  {
    messageId: integer("message_id").notNull().references(() => leagueMessages.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    choice: integer("choice").notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.teamId] })],
);

/* ---------- notifications ---------- */

/** One row for each phone or browser that has reminders turned on. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/** Which lineup reminders have gone out, so nobody gets the same one twice. */
export const remindersSent = pgTable(
  "reminders_sent",
  {
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    raceId: integer("race_id").notNull().references(() => races.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"day" | "last">().notNull(),
    sentAt: ts("sent_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.raceId, t.kind] })],
);

/** Keys the app makes for itself the first time it needs them. The private half is sealed. */
export const appKeys = pgTable("app_keys", {
  name: text("name").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: createdAt(),
});
