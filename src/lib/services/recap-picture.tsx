import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { inArray } from "drizzle-orm";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import type { ReactNode } from "react";
import { db, teamLogos } from "@/lib/db";
import { points } from "@/lib/format";
import shapes from "@/lib/icon-shapes.json";
import { initials, parseLogo, TEAM_COLORS, teamColor } from "@/lib/team-logo";
import type { League, Team } from "./leagues";
import type { RaceRecap, recapNames } from "./recap";

/** Portrait, so it fills a phone in a chat or a feed. */
const WIDTH = 1080;
const HEIGHT = 1350;

const INK = "#ffffff";
const MUTED = "#a3b0be";
const LINE = "#2c3743";
const YELLOW = "#ffd23f";

const asset = (path: string) => readFile(join(/* turbopackIgnore: true */ process.cwd(), path));
let loaded: ReturnType<typeof load> | undefined;
async function load() {
  const font = async (name: string, file: string, weight: 600 | 800, style: "normal" | "italic") => ({ name, data: await asset(`assets/fonts/${file}.woff`), weight, style });
  const [fonts, logo] = await Promise.all([
    Promise.all([
      font("Display", "sofia-sans-extra-condensed-latin-800-italic", 800, "italic"), font("Body", "sofia-sans-latin-600-normal", 600, "normal"),
      font("Display Extra", "sofia-sans-extra-condensed-latin-ext-800-italic", 800, "italic"), font("Body Extra", "sofia-sans-latin-ext-600-normal", 600, "normal"),
    ]),
    asset("public/logo.png"),
  ]);
  return { fonts, logo: `data:image/png;base64,${logo.toString("base64")}` };
}

/** Only letters the fonts have. Anything else, like an emoji, would have to be fetched from somewhere while drawing. */
const plain = (text: string, instead = "A team") => text.replace(/[^\u0020-\u007E\u00A1-\u017F\u2013\u2014\u2018-\u201D\u2026]/g, "").replace(/\s+/g, " ").trim() || instead;
const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/** The same recap as the page, as a picture people can share. */
export async function drawRecap(league: Pick<League, "name">, recap: RaceRecap, names: Awaited<ReturnType<typeof recapNames>>) {
  const { race, top, bench, dud, close, champions, scores, star } = recap;
  const { fonts, logo } = await (loaded ??= load().catch((e) => { loaded = undefined; throw e; }));
  const teamName = (id: string | null, most = 26) => (id ? clip(plain(names.teamName(id)), most) : "The league average");
  const driverName = (id: number) => clip(plain(names.driver(id)?.driver.lastName ?? "", "a driver"), 18);

  const shown = [...new Set([...champions, ...(top?.teamIds ?? []), ...scores.slice(0, 5).map((s) => s.teamId)])].map((id) => names.team(id)).filter(Boolean);
  const pictured = shown.filter((t) => parseLogo(t.logo).kind === "picture").map((t) => t.id);
  const stored = pictured.length ? await db.select().from(teamLogos).where(inArray(teamLogos.teamId, pictured)) : [];
  const pictures = new Map(await Promise.all(stored.map(async (l) => [l.teamId, `data:image/png;base64,${(await sharp(l.image).png().toBuffer()).toString("base64")}`] as const)));

  const badge = (team: Pick<Team, "id" | "name" | "logo"> | undefined, size: number) => {
    if (!team) return null;
    const mark = parseLogo(team.logo);
    const box = { display: "flex", alignItems: "center", justifyContent: "center", width: size, height: size, borderRadius: size / 7, flexShrink: 0 } as const;
    const picture = pictures.get(team.id);
    if (picture) return <div style={box}><img src={picture} width={size} height={size} style={{ objectFit: "contain", borderRadius: size / 7 }} alt="" /></div>;
    const color = TEAM_COLORS[mark.kind === "icon" ? mark.color : teamColor(team.id)];
    if (mark.kind !== "icon") return <div style={{ ...box, background: color, fontFamily: "Display", fontSize: size * 0.55 }}>{plain(initials(team.name), "?")}</div>;
    const lines = (shapes as unknown as Record<string, [string, Record<string, string>][]>)[mark.icon] ?? [];
    return (
      <div style={{ ...box, background: color }}>
        <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 24 24" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {lines.map(([Tag, attributes], i) => { const Shape = Tag as "path"; return <Shape key={i} {...attributes} />; })}
        </svg>
      </div>
    );
  };
  const label = (text: string, color = MUTED) => <div style={{ display: "flex", fontFamily: "Display", fontSize: 38, color, textTransform: "uppercase" }}>{text}</div>;
  const block = (title: string, number: string, unit: string, lines: string[]) => (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, borderTop: `6px solid ${INK}`, paddingTop: 18 }}>
      {label(title)}
      <div style={{ display: "flex", alignItems: "flex-end", marginTop: 2 }}>
        <div style={{ display: "flex", fontFamily: "Display", fontSize: 110, lineHeight: 1 }}>{number}</div>
        <div style={{ display: "flex", fontSize: 30, lineHeight: 1, color: MUTED, marginLeft: 14, marginBottom: 20 }}>{unit}</div>
      </div>
      {lines.map((line, i) => <div key={i} style={{ display: "flex", fontSize: 30, lineHeight: 1.3, color: i ? MUTED : INK, marginTop: i ? 4 : 6 }}>{line}</div>)}
    </div>
  );

  const blocks: ReactNode[] = [];
  if (bench) blocks.push(block("Worst bench decision", points(bench.lost), bench.lost === 1 ? "point wasted" : "points wasted", [teamName(bench.teamId), `Sat ${driverName(bench.sat.driverId)}, who scored ${points(bench.sat.points)}`, `Ran ${driverName(bench.started.driverId)}, who scored ${points(bench.started.points)}`]));
  else if (dud) blocks.push(block("Worst pick", points(dud.points), dud.points === 1 ? "point" : "points", [teamName(dud.teamId), `Started ${driverName(dud.driverId)}`]));
  else if (star) blocks.push(block("Best driver", points(star.points), "points", [driverName(star.driverId), `Started by ${star.teamIds.length > 1 ? `${star.teamIds.length} teams` : teamName(star.teamIds[0]!)}`]));
  if (close) blocks.push(block("Closest finish", close.margin ? points(close.margin) : "Tied", close.margin ? (close.margin === 1 ? "point" : "points") : "", [`${teamName(close.teamIds[0])}${close.margin ? (close.matchup ? " beat" : " over") : " and"} ${teamName(close.teamIds[1])}`, `${points(close.points[0])} to ${points(close.points[1])}`]));

  const title = plain(race.name, "Race");
  const [lead, leaders] = champions.length ? ["League champion", champions] : ["Top score", top?.teamIds ?? []];
  const day = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" }).format(race.scheduledAt);
  const image = new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", background: "#0a0e12", color: INK, fontFamily: "Body" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {[0, 1].map((row) => <div key={row} style={{ display: "flex" }}>{Array.from({ length: 54 }, (_, i) => <div key={i} style={{ width: 20, height: 20, background: (i + row) % 2 ? "#0a0e12" : INK }} />)}</div>)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "36px 60px 40px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <img src={logo} width={273} height={76} alt="" />
            {label(`Race ${race.week} recap`)}
          </div>
          <div style={{ display: "flex", fontFamily: "Display", fontSize: title.length > 34 ? 78 : title.length > 20 ? 100 : 132, lineHeight: 0.95, textTransform: "uppercase", marginTop: 30, flexShrink: 0 }}>{title}</div>
          <div style={{ display: "flex", fontSize: 32, color: MUTED, marginTop: 8 }}>{`${clip(plain(league.name, "Our league"), 40)}, ${day}`}</div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 28, padding: "24px 32px", background: "#1a222b", borderLeft: `12px solid ${YELLOW}` }}>
            <div style={{ display: "flex", alignItems: "center", flex: 1 }}>
              {leaders.length === 1 && badge(names.team(leaders[0]!), 124)}
              <div style={{ display: "flex", flexDirection: "column", marginLeft: leaders.length === 1 ? 28 : 0, flex: 1 }}>
                {label(lead, YELLOW)}
                <div style={{ display: "flex", fontFamily: "Display", fontSize: 70, lineHeight: 1 }}>{leaders.length > 2 ? `${leaders.length} teams tied` : leaders.map((id) => teamName(id, 24)).join(" and ") || "Nobody scored"}</div>
              </div>
            </div>
            {!champions.length && top && <div style={{ display: "flex", fontFamily: "Display", fontSize: 150, lineHeight: 1, color: YELLOW, marginLeft: 24 }}>{points(top.points)}</div>}
          </div>

          <div style={{ display: "flex", marginTop: 30 }}>
            {blocks.map((b, i) => <div key={i} style={{ display: "flex", flex: 1, marginLeft: i ? 48 : 0 }}>{b}</div>)}
          </div>

          <div style={{ display: "flex", flexDirection: "column", marginTop: "auto", paddingTop: 20 }}>
            {scores.slice(0, title.length > 20 ? 4 : 5).map((s) => (
              <div key={s.teamId} style={{ display: "flex", alignItems: "center", borderTop: `2px solid ${LINE}`, padding: "5px 0" }}>
                <div style={{ display: "flex", width: 52, fontFamily: "Display", fontSize: 44, color: MUTED }}>{s.rank}</div>
                {badge(names.team(s.teamId), 46)}
                <div style={{ display: "flex", flex: 1, fontSize: 36, marginLeft: 20 }}>{teamName(s.teamId, 40)}</div>
                <div style={{ display: "flex", fontFamily: "Display", fontSize: 50 }}>{points(s.points)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    { width: WIDTH, height: HEIGHT, fonts },
  );
  const png = Buffer.from(await image.arrayBuffer());
  return { png, webp: await sharp(png).webp({ quality: 82 }).toBuffer(), width: WIDTH, height: HEIGHT };
}
