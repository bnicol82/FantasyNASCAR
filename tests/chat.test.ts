import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeMentions, isJustEmoji, mentions, plainText, splitMentions, typedMention, whatItIs } from "@/lib/chat";
import { isKlipyUrl } from "@/lib/klipy";
import { fromKlipy, hasKlipy, searchKlipy, shareKlipy } from "@/lib/services/klipy";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const teams = [{ id: id(1), name: "Lug Nuts" }, { id: id(2), name: "Lug Nuts Racing" }, { id: id(3), name: "Rubbin' Is Racin'" }];

describe("mentions", () => {
  const nameOf = (x: string) => teams.find((t) => t.id === x)?.name;
  it("turns whole team names into mentions and back", () => {
    const body = encodeMentions("@lug nuts racing beat @Lug Nuts, and (@Rubbin' Is Racin') too", teams);
    expect(body).toBe(`<@${id(2)}> beat <@${id(1)}>, and (<@${id(3)}>) too`);
    expect(plainText(body, nameOf)).toBe("@Lug Nuts Racing beat @Lug Nuts, and (@Rubbin' Is Racin') too");
    expect(mentions(body)).toEqual({ everyone: false, teams: [id(2), id(1), id(3)] });
  });
  it("leaves email addresses, half a name and strangers alone", () => {
    for (const text of ["write to me@Lug Nuts", "@Lug Nutsy", "@nobody here", "@", "@everyoneelse"]) expect(encodeMentions(text, teams)).toBe(text);
  });
  it("can call everyone, on any line", () => {
    const body = encodeMentions("Draft tonight\n@Everyone be there", teams);
    expect(body).toBe("Draft tonight\n<@all> be there");
    expect(mentions(body).everyone).toBe(true);
    expect(splitMentions(body)).toEqual([{ text: "Draft tonight\n" }, { everyone: true }, { text: " be there" }]);
  });
  it("knows what's being typed after an @", () => {
    expect(typedMention("hey @lug n")).toBe("lug n");
    expect(typedMention("@")).toBe("");
    expect(typedMention("me@home")).toBeNull();
    expect(typedMention("nothing here")).toBeNull();
  });
});

describe("messages", () => {
  it("makes up to three emoji big, and nothing else", () => {
    for (const text of ["🏁", "😂😂😂", "👍🏽 🔥", "❤️", "🇺🇸", "🧑‍🔧"]) expect(isJustEmoji(text), text).toBe(true);
    for (const text of ["", "🏁 go", "24", "😂😂😂😂", "#1"]) expect(isJustEmoji(text), text).toBe(false);
  });
  it("describes one without words", () => {
    expect([{ pictures: 1, media: null, poll: false }, { pictures: 3, media: null, poll: false }, { pictures: 0, media: { kind: "gif" }, poll: false }, { pictures: 0, media: { kind: "clip" }, poll: false }].map(whatItIs)).toEqual(["Picture", "3 pictures", "GIF", "Clip"]);
  });
});

describe("KLIPY", () => {
  const at = (name: string) => `https://static.klipy.com/${name}`;
  const gif = { slug: "burnout", title: "Burnout", file: { hd: { gif: { url: at("hd.gif"), width: 640, height: 480 } }, md: { gif: { url: at("md.gif"), width: 320, height: 240 }, webp: { url: at("md.webp"), width: 320, height: 240 } }, sm: { webp: { url: at("sm.webp"), width: 160, height: 120 } } } };
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("only accepts links to its own servers", () => {
    expect(isKlipyUrl(at("a.webp"))).toBe(true);
    for (const url of ["http://static.klipy.com/a.webp", "https://klipy.com.evil.example/a", "https://evilklipy.com/a", "https://klipy.com@evil.example/a", "https://static.klipy.com:8443/a", "javascript:alert(1)", ""]) expect(isKlipyUrl(url), url).toBe(false);
  });
  it("reads both ways it describes files, and skips adverts and anything hosted elsewhere", () => {
    expect(fromKlipy("gif", gif)).toEqual({ kind: "gif", id: "burnout", url: at("md.webp"), preview: at("sm.webp"), width: 320, height: 240, title: "Burnout" });
    expect(fromKlipy("clip", { slug: "wreck", title: "Wreck", file: { mp4: at("c.mp4"), webp: at("c.webp") }, file_meta: { mp4: { width: 1280, height: 720 } } })).toMatchObject({ kind: "clip", url: at("c.mp4"), preview: at("c.webp"), width: 1280, height: 720 });
    expect(fromKlipy("gif", { ...gif, type: "ad" })).toBeNull();
    expect(fromKlipy("gif", { slug: "x", file: { md: { webp: { url: "https://evil.example/a.webp" } } } })).toBeNull();
    expect(fromKlipy("gif", { slug: "x" })).toBeNull();
  });
  it("searches with the key on the server, remembers answers, and never says who's asking", async () => {
    expect(hasKlipy()).toBe(false);
    await expect(searchKlipy("user-1", "gif", "burnout", 1)).rejects.toThrow(/aren't set up/);
    vi.stubEnv("KLIPY_API_KEY", " secret-key ");
    const calls: [string, string][] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { calls.push([init?.method ?? "GET", url]); return Response.json({ result: true, data: { data: [gif, { ...gif, type: "ad" }], has_next: true } }); });
    expect(await searchKlipy("user-1", "gif", " Burnout ", 1)).toEqual({ items: [expect.objectContaining({ id: "burnout" })], more: true });
    await searchKlipy("user-2", "gif", "burnout", 1);
    await searchKlipy("user-1", "sticker", "", 2);
    await shareKlipy("user-1", fromKlipy("gif", gif)!, "burnout");
    expect(calls.map(([method, url]) => `${method} ${url.replace(/customer_id=[0-9a-f]{24}/, "customer_id=…")}`)).toEqual([
      "GET https://api.klipy.com/api/v1/secret-key/gifs/search?page=1&per_page=24&customer_id=…&q=burnout",
      "GET https://api.klipy.com/api/v1/secret-key/stickers/trending?page=2&per_page=24&customer_id=…",
      "POST https://api.klipy.com/api/v1/secret-key/gifs/share/burnout?customer_id=…&q=burnout",
    ]);
    expect(calls.join()).not.toContain("user-1");
  });
  it("keeps the key out of errors and logs", async () => {
    vi.stubEnv("KLIPY_API_KEY", "secret-key");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) => { throw new Error(`could not fetch ${url}`); });
    await expect(searchKlipy("user-1", "gif", "wreck", 1)).rejects.toThrow("KLIPY isn't answering right now. Try again in a moment.");
    expect(logged.mock.calls.flat().join()).not.toContain("secret-key");
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    await shareKlipy("user-1", fromKlipy("gif", gif)!);
    logged.mockRestore();
  });
});
