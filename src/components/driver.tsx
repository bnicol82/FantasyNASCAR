"use client";

import { useCallback, useState } from "react";
import { plateColors } from "@/lib/team-colors";

type Plate = { car: string; team: string | null };

const SIZES = { sm: "h-7 w-10 text-xl", md: "h-9 w-13 text-3xl", lg: "h-12 w-17 text-[2.6rem]" };

export function NumberPlate({ car, team, size = "md" }: Plate & { size?: keyof typeof SIZES }) {
  const [bg, fg] = plateColors(team, car);
  return (
    <span className={`display inline-grid shrink-0 -skew-x-10 place-items-center rounded-[3px] ${SIZES[size]}`} style={{ background: bg, color: fg }}>
      <span className="-translate-x-px skew-x-10 leading-none">{car || "?"}</span>
    </span>
  );
}

/** Driver photo from NASCAR's site. When there isn't one, a big car number fills the space. */
export function DriverPhoto({ photo, car, team, className = "" }: Plate & { photo: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  const [bg, fg] = plateColors(team, car);
  // A photo can fail before React is listening for errors, so look once when it mounts too.
  const checkLoaded = useCallback((img: HTMLImageElement | null) => { if (img?.complete && img.naturalWidth === 0) setFailed(true); }, []);
  return (
    <span className={`relative block overflow-hidden ${className}`} style={{ background: `linear-gradient(160deg, ${bg}, color-mix(in srgb, ${bg} 55%, #0a0e12))` }} aria-hidden>
      <span className="display absolute -bottom-3 left-2 text-[5.5rem] leading-none" style={{ color: fg, opacity: photo && !failed ? 0.25 : 0.95 }}>
        {car}
      </span>
      {photo && !failed && (
        <img ref={checkLoaded} src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover object-top" />
      )}
    </span>
  );
}

export function DriverName({ first, last }: { first: string; last: string }) {
  return (
    <span className="block min-w-0">
      <span className="block truncate text-sm leading-tight text-muted">{first}</span>
      <span className="display block truncate text-2xl leading-none uppercase">{last}</span>
    </span>
  );
}
