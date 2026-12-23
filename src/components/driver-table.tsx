"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { addDropAction } from "@/app/actions";
import { points } from "@/lib/format";
import { NumberPlate } from "./driver";
import { useAction } from "./use-action";

export type TableDriver = {
  id: number; name: string; car: string; team: string | null; make: string | null; rank: number; starts: number; wins: number; top5: number; top10: number;
  avgFinish: number | null; points: number; lapsLed: number; owner?: { id: string; name: string } | null;
};
type Key = "rank" | "name" | "points" | "wins" | "top5" | "top10" | "avgFinish" | "lapsLed" | "starts";

const COLUMNS: { key: Key; label: string; wide?: boolean }[] = [
  { key: "points", label: "Points" }, { key: "avgFinish", label: "Avg finish" }, { key: "wins", label: "Wins", wide: true },
  { key: "top5", label: "Top 5s", wide: true }, { key: "top10", label: "Top 10s", wide: true }, { key: "lapsLed", label: "Laps led", wide: true }, { key: "starts", label: "Starts", wide: true },
];
const ASCENDING = new Set<Key>(["rank", "name", "avgFinish"]);

export function DriverTable({ drivers, base, query: extra = "", roster }: {
  drivers: TableDriver[];
  /** Where a driver's page lives, e.g. "/drivers". */
  base: string;
  /** Added to each driver link, e.g. "?series=2". */
  query?: string;
  /** Present in season draft leagues where managers can pick up free agents. */
  roster?: { leagueId: string; myTeamId: string; size: number; canMove: boolean };
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Key>("rank");
  const [freeOnly, setFreeOnly] = useState(false);
  const [adding, setAdding] = useState<TableDriver | null>(null);
  const { pending, error, setError, run } = useAction();
  const mine = roster ? drivers.filter((d) => d.owner?.id === roster.myTeamId) : [];
  const showOwner = drivers.some((d) => d.owner !== undefined);

  const rows = drivers
    .filter((d) => (!freeOnly || !d.owner) && `${d.name} ${d.car} ${d.team ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      const [x, y] = [a[sort] ?? 999, b[sort] ?? 999];
      return ASCENDING.has(sort) ? x - y : y - x;
    });
  const move = (add: number | null, drop: number | null) => run(() => addDropAction(roster!.leagueId, add, drop), () => setAdding(null));
  const header = (key: Key, label: string, className = "") => (
    <th key={key} className={`th ${className}`} aria-sort={sort === key ? (ASCENDING.has(key) ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => setSort(key)} className={sort === key ? "font-bold text-ink underline underline-offset-4" : "hover:text-ink"}>{label}</button>
    </th>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Search drivers</span>
          <Search className="absolute left-3 top-3 size-4 text-muted" aria-hidden />
          <input className="input pl-9" placeholder="Name, number or team" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {showOwner && <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-(--action)" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} />Free agents only</label>}
      </div>
      {adding && roster && (
        <div className="panel mt-4 border-action p-4" role="group" aria-label={`Add ${adding.name}`}>
          <p className="font-bold">{mine.length >= roster.size ? `Who should make room for ${adding.name}?` : `Add ${adding.name} to your team?`}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {mine.length >= roster.size ? mine.map((d) => <button key={d.id} type="button" className="btn btn-quiet" disabled={pending} onClick={() => move(adding.id, d.id)}>Drop {d.name}</button>)
              : <button type="button" className="btn btn-primary" disabled={pending} onClick={() => move(adding.id, null)}>Add driver</button>}
            <button type="button" className="btn" disabled={pending} onClick={() => setAdding(null)}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-3 font-semibold text-stop">{error}</p>}
      <div className="panel mt-4 overflow-x-auto">
        <table className="w-full">
          <thead className="border-b border-line"><tr>{header("rank", "Rank")}{header("name", "Driver")}{showOwner && <th className="th">Owner</th>}{COLUMNS.map((c) => header(c.key, c.label, `text-right ${c.wide ? "hidden md:table-cell" : ""}`))}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((d) => {
              const isMine = roster && d.owner?.id === roster.myTeamId;
              return (
                <tr key={d.id} className={isMine ? "bg-you" : ""}>
                  <td className="td display text-xl text-muted">{d.rank}</td>
                  <td className="td"><span className="flex items-center gap-3"><NumberPlate car={d.car} team={d.team} size="sm" /><span className="min-w-0"><Link href={`${base}/${d.id}${extra}`} className="block font-bold whitespace-nowrap underline-offset-4 hover:text-action hover:underline">{d.name}</Link><span className="block text-sm whitespace-nowrap text-muted"><span className="inline-block max-w-32 truncate align-bottom sm:max-w-none">{d.team}</span>{d.make && <span className="hidden sm:inline">{d.team && ", "}{d.make}</span>}</span></span></span></td>
                  {showOwner && (
                    <td className="td max-w-20 truncate sm:max-w-none">
                      {d.owner ? (isMine ? "You" : d.owner.name) : roster?.canMove ? <button type="button" className="btn btn-quiet btn-sm" onClick={() => { setError(null); setAdding(d); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Add<span className="sr-only"> {d.name}</span></button> : <span className="text-muted">Free agent</span>}
                    </td>
                  )}
                  {COLUMNS.map((c) => <td key={c.key} className={`td text-right ${c.wide ? "hidden md:table-cell" : ""}`}>{c.key === "avgFinish" ? (d.avgFinish?.toFixed(1) ?? "–") : points(d[c.key] as number)}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="p-4 text-muted">{drivers.length ? "No drivers match." : "No drivers yet. They appear once NASCAR data has loaded."}</p>}
      </div>
    </div>
  );
}
