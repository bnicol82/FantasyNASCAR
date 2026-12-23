import { describe, expect, it } from "vitest";
import { namePattern, toWords } from "@/lib/names";
import { parseFeed } from "@/lib/news/parse";

const item = (over: Partial<Record<"title" | "link" | "description" | "pubDate" | "extra", string>> = {}) => {
  const i = { title: "Headline", link: "https://news.example/story/1/", description: "", pubDate: "Tue, 22 Dec 2026 15:36:21 +0000", extra: "", ...over };
  return `<item><title>${i.title}</title><link>${i.link}</link><description>${i.description}</description><pubDate>${i.pubDate}</pubDate>${i.extra}</item>`;
};
const parse = (...items: string[]) => parseFeed(`<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.join("")}</channel></rss>`, "Example", "news.example");
const mentions = (name: string, text: string) => new RegExp(namePattern(name)!).test(toWords(text));

describe("news feeds", () => {
  it("reads headlines however the publisher escapes them", () => {
    const [a, b] = parse(
      item({ title: "Bell&#8217;s &amp; Gibbs&#x2019; plan", link: "https://news.example/a/?utm_source=rss&#038;utm_medium=rss" }),
      item({ title: "<![CDATA[&quot;We&#39;re back&quot; <b>says</b> Larson]]>", link: "<![CDATA[https://news.example/b]]>" }),
    );
    expect(a).toMatchObject({ title: "Bell’s & Gibbs’ plan", id: "news.example/a/", source: "Example", publishedAt: new Date("2026-12-22T15:36:21Z") });
    expect(b!.title).toBe('"We\'re back" says Larson');
  });

  it("names the outlet when a story was republished", () => {
    expect(parse(item({ extra: "<source>MotorBiscuit</source>" }))[0]!.source).toBe("MotorBiscuit on Example");
  });

  it("skips stories without a date and links that leave the publisher's site", () => {
    expect(parse(item({ pubDate: "" }), item({ link: "javascript:alert(1)" }), item({ link: "http://news.example/a" }), item({ link: "https://news.example.evil.test/a" }))).toEqual([]);
    expect(() => parseFeed("<html><body>Blocked</body></html>", "Example", "news.example")).toThrow(/RSS/);
  });

  it("searches the summary and tags too", () => {
    const [s] = parse(item({ description: "<![CDATA[Signed by <a href='https://x.test'>Trackhouse</a>.]]>", extra: "<category><![CDATA[Shane van Gisbergen]]></category>" }));
    expect(new RegExp(namePattern("Shane van Gisbergen")!).test(s!.words)).toBe(true);
    expect(s!.words).toContain("signed by trackhouse");
  });
});

describe("finding a driver in a story", () => {
  it("copes with accents, initials, suffixes and possessives", () => {
    expect(mentions("Daniel Suárez", "Daniel Suarez’s new ride")).toBe(true);
    expect(mentions("AJ Allmendinger", "A.J. Allmendinger wins")).toBe(true);
    expect(mentions("Ricky Stenhouse Jr.", "Why Ricky Stenhouse stays put")).toBe(true);
    expect(mentions("John H. Nemechek", "John Hunter Nemechek on the pole")).toBe(true);
  });

  it("doesn't confuse drivers who share part of a name", () => {
    expect(mentions("Ty Dillon", "Austin Dillon and Ty Gibbs")).toBe(false);
    expect(mentions("Ty Gibbs", "Rusty Gibbs")).toBe(false);
    expect(mentions("Kyle Busch", "Kyle Buschman")).toBe(false);
    expect(namePattern("Bell")).toBeNull();
  });
});
