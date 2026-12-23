/** What the chat's server and browser sides agree on. */
export const MESSAGE_LIMIT = 1000;
export const MAX_PICTURES = 4;
export const POLL = { min: 2, max: 6, length: 80 } as const;
export const CHAT_ALERTS = ["off", "mentions", "all"] as const;
export type ChatAlerts = (typeof CHAT_ALERTS)[number];

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥"] as const;
export const REACTIONS = [
  ...QUICK_REACTIONS,
  "🏁", "🏆", "🏎️", "💥", "🛞", "🔧", "⛽", "🚩", "👏", "🙌", "💪", "🤝", "👀", "🤔", "🙄", "😎", "🤣", "😅", "😭", "😡", "🤬", "🤡", "💀", "🫠",
  "🥳", "🎉", "🍻", "💰", "🍀", "🧹", "🐐", "🐢", "🚀", "💯", "🤷", "👎", "🙏", "🤞", "🫡", "🧂", "🗑️", "😴",
] as const;

/* ---------- mentions ---------- */

const MENTION = /<@([0-9a-f-]{36}|all)>/g;
export const EVERYONE = "everyone";

type Named = { id: string; name: string };
const atStart = (text: string, name: string) => text.slice(0, name.length).toLowerCase() === name.toLowerCase() && !/[\p{L}\p{N}_]/u.test(text[name.length] ?? "");

/** "@Loose Lug Nuts hi" becomes "<@their id> hi". Names match whole, in any case, and the longest one wins. */
export function encodeMentions(text: string, teams: readonly Named[]): string {
  const names = [...teams].sort((a, b) => b.name.length - a.name.length);
  return text.replace(/@([^@\n]*)/g, (whole, rest: string, at: number) => {
    // Only at the start of a word, so an email address isn't a mention.
    if (at > 0 && !/[\s(]/.test(text[at - 1]!)) return whole;
    const team = names.find((t) => atStart(rest, t.name));
    if (team) return `<@${team.id}>${rest.slice(team.name.length)}`;
    return atStart(rest, EVERYONE) ? `<@all>${rest.slice(EVERYONE.length)}` : whole;
  });
}

export type Part = { text: string } | { team: string } | { everyone: true };

export function splitMentions(body: string): Part[] {
  return body.split(MENTION).flatMap((part, i): Part[] => (i % 2 ? [part === "all" ? { everyone: true } : { team: part }] : part ? [{ text: part }] : []));
}

export const mentions = (body: string) => {
  const ids = [...body.matchAll(MENTION)].map((m) => m[1]!);
  return { everyone: ids.includes("all"), teams: ids.filter((id) => id !== "all") };
};

/** The message as someone would type it. */
export const plainText = (body: string, nameOf: (teamId: string) => string | undefined) =>
  body.replace(MENTION, (_, id: string) => `@${id === "all" ? EVERYONE : (nameOf(id) ?? "someone")}`);

/** What's been typed after the last "@", up to where the cursor is. */
export const typedMention = (beforeCursor: string): string | null => /(?:^|[\s(])@([^@\n]{0,40})$/.exec(beforeCursor)?.[1] ?? null;

/** Up to three emoji and nothing else, which are shown big. */
export const isJustEmoji = (body: string) => /^(?:(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*|\p{Regional_Indicator}{2})\s*){1,3}$/u.test(body.trim());

/** What a message without words is about, for quotes and notifications. */
export function whatItIs(m: { pictures: number; media: { kind: string } | null; poll: boolean }): string {
  if (m.pictures) return m.pictures === 1 ? "Picture" : `${m.pictures} pictures`;
  if (m.media) return m.media.kind === "gif" ? "GIF" : m.media.kind[0]!.toUpperCase() + m.media.kind.slice(1);
  return m.poll ? "Poll" : "Message";
}
