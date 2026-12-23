"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

/** Slides over the page: from the bottom on phones, in the middle on bigger screens. Mount it to open it. */
export function Sheet({ title, onClose, children, className = "" }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; dialog.close(); };
  }, []);
  return (
    <dialog
      ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={`m-0 mt-auto max-h-[85dvh] w-full max-w-none flex-col overflow-hidden rounded-t-lg border border-line bg-panel text-ink backdrop:bg-black/60 open:flex sm:m-auto sm:max-w-xl sm:rounded-lg ${className}`}
    >
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line py-2 pr-2 pl-4">
        <h2 className="display text-2xl uppercase">{title}</h2>
        <button type="button" className="grid size-10 place-items-center rounded-md text-muted hover:bg-inset hover:text-ink" aria-label="Close" onClick={onClose}><X className="size-5" aria-hidden /></button>
      </div>
      {children}
    </dialog>
  );
}
