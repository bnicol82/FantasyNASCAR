"use client";

import { Download, Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Sheet } from "@/components/sheet";

const fileName = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.png`;

/** Shows the picture, then hands it to the phone's own share menu, or saves it where there isn't one. */
export function ShareRecap({ src, title }: { src: string; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}><Share2 className="size-4" aria-hidden />Share</button>
      {open && <Sheet title="Share this recap" onClose={() => setOpen(false)}><Picture src={src} title={title} /></Sheet>}
    </>
  );
}

function Picture({ src, title }: { src: string; title: string }) {
  const [made, setMade] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  // It has to be here before they tap Share. Phones refuse to open the menu if the tap was too long ago.
  useEffect(() => {
    let url: string | null = null;
    const stop = new AbortController();
    fetch(src, { signal: stop.signal })
      .then(async (res) => { if (!res.ok) throw new Error(); return res.blob(); })
      .then((blob) => { if (stop.signal.aborted) return; url = URL.createObjectURL(blob); setMade({ file: new File([blob], fileName(title), { type: "image/png" }), url }); })
      .catch(() => { if (!stop.signal.aborted) setFailed(true); });
    return () => { stop.abort(); if (url) URL.revokeObjectURL(url); };
  }, [src, title]);
  const canShare = made && typeof navigator.share === "function" && navigator.canShare?.({ files: [made.file] });
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {failed ? <p role="alert" className="font-semibold text-stop">The picture couldn&apos;t be made. Close this and try again.</p>
          : made ? <img src={made.url} alt={`${title}, as a picture. Everything on it is on this page too.`} className="mx-auto aspect-4/5 w-full max-w-sm rounded-md" />
          : <div className="mx-auto grid aspect-4/5 w-full max-w-sm place-items-center rounded-md bg-inset text-muted" role="status">Making the picture…</div>}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-line p-3">
        {canShare && <button type="button" className="btn btn-primary flex-1" onClick={() => void navigator.share({ files: [made.file], title }).catch(() => {})}><Share2 className="size-4" aria-hidden />Share</button>}
        {made && <a href={made.url} download={made.file.name} className={`btn flex-1 ${canShare ? "btn-quiet" : "btn-primary"}`}><Download className="size-4" aria-hidden />Save picture</a>}
      </div>
    </>
  );
}
