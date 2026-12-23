"use client";

import { UserRound } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { plateColors } from "@/lib/team-colors";

type Car = { car: string; team: string | null };

const SIZES = { sm: "size-7 text-lg", md: "size-9 text-2xl" };

/** The car's number in its team's colors. */
export function CarNumber({ car, team, size = "md" }: Car & { size?: keyof typeof SIZES }) {
  const [bg, fg] = plateColors(team, car);
  return (
    <span className={`display inline-grid shrink-0 place-items-center rounded-full leading-none ${SIZES[size]}`} style={{ background: bg, color: fg }}>
      <span className="-translate-x-px">{car || "?"}</span>
    </span>
  );
}

/** Driver photo from NASCAR's site. When there isn't one, a big car number fills the space, or a plain figure if it's small. */
export function DriverPhoto({ photo, car, team, thumb = false, className = "" }: Car & { photo: string | null; thumb?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  const [bg, fg] = plateColors(team, car);
  const shown = photo && !failed;
  // A photo can fail before React is listening for errors, so look once when it mounts too.
  const checkLoaded = useCallback((img: HTMLImageElement | null) => { if (img?.complete && img.naturalWidth === 0) setFailed(true); }, []);
  return (
    <span className={`relative block shrink-0 overflow-hidden ${className}`} style={{ background: `linear-gradient(160deg, ${bg}, color-mix(in srgb, ${bg} 55%, #0a0e12))` }} aria-hidden>
      {!thumb ? (
        <span className="display absolute -bottom-3 left-2 text-[5.5rem] leading-none" style={{ color: fg, opacity: shown ? 0.25 : 0.95 }}>{car}</span>
      ) : !shown && <UserRound className="absolute inset-x-0 -bottom-1 mx-auto size-4/5 text-white opacity-60" strokeWidth={1.5} fill="currentColor" />}
      {shown && (
        <img ref={checkLoaded} src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover object-top" />
      )}
    </span>
  );
}

export type RowDriver = Car & { first: string; last: string; name: string; photo: string | null };

/** One driver on a line: photo, number in a circle, name, then whatever the screen adds. */
export function DriverRow({ driver: d, size = "md", dim = false, detail, children }: {
  driver: RowDriver; size?: "sm" | "md"; /** For garage drivers, whose points don't count. */ dim?: boolean; detail?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className={`flex items-center ${size === "md" ? "gap-2.5 sm:gap-3" : "gap-2"}`}>
      <DriverPhoto thumb photo={d.photo} car={d.car} team={d.team} className={`rounded-md ${size === "md" ? "size-14 sm:size-16" : "size-10"} ${dim ? "saturate-40" : ""}`} />
      <CarNumber car={d.car} team={d.team} size={size} />
      <div className="min-w-0 flex-1">
        {size === "md" ? (
          <p><span className="block truncate text-sm leading-tight text-muted">{d.first}</span><span className="display block truncate text-2xl leading-none uppercase">{d.last}</span></p>
        ) : <p className="truncate font-semibold">{d.name}</p>}
        {detail && <div className={`text-sm leading-snug text-muted ${size === "md" ? "mt-1" : "truncate"}`}>{detail}</div>}
      </div>
      {children}
    </div>
  );
}
