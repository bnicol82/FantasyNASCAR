"use client";

import { AtSign, Bell, BellOff, ChartBarBig, ImagePlus, LoaderCircle, Plus, SendHorizontal, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { MessageInput } from "@/app/actions";
import { TeamBadge } from "@/components/team-badge";
import { EVERYONE, MAX_PICTURES, MESSAGE_LIMIT, plainText, POLL, typedMention, type ChatAlerts } from "@/lib/chat";
import type { Media } from "@/lib/klipy";
import type { ChatMessage } from "@/lib/services/chat";
import { shrinkPicture } from "@/lib/shrink-picture";
import { GifPicker, rememberSent } from "./gif-picker";
import type { Picture } from "./media";
import { quoteText, teamName, type ChatTeams, type Reply } from "./message";

/** A picture being added. It's sent up straight away, so it's ready by the time the message is. */
type Added = { key: string; preview: string; saved?: Picture; error?: string };
export type Outgoing = { input: MessageInput; pictures: Picture[]; reply: Reply | null };
export type Context = { kind: "reply"; reply: Reply } | { kind: "edit"; message: ChatMessage } | null;

/** Makes the box as tall as what's in it, for browsers that can't do that by themselves. Safari only learned to recently. */
function grow(el: HTMLTextAreaElement | null) {
  if (!el || CSS.supports("field-sizing", "content")) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}

export function Composer({ leagueId, teams, myTeamId, gifs, alerts, context, box, onContext, onSend, onEdit, onAlerts }: {
  leagueId: string; teams: ChatTeams; myTeamId: string; gifs: boolean; alerts: ChatAlerts; context: Context; box: RefObject<HTMLTextAreaElement | null>;
  onContext: (context: Context) => void; onSend: (message: Outgoing) => void; onEdit: (id: number, body: string) => Promise<string | null>; onAlerts: () => void;
}) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const [added, setAdded] = useState<Added[]>([]);
  const [media, setMedia] = useState<{ item: Media; search: string } | null>(null);
  const [poll, setPoll] = useState<string[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  const [dropping, setDropping] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const lastTyped = useRef(0);
  const editing = context?.kind === "edit" ? context.message : null;

  // Opening a message to change puts its words in the box, and closing it clears them again.
  const [was, setWas] = useState<number | null>(null);
  if ((editing?.id ?? null) !== was) {
    setWas(editing?.id ?? null);
    setText(editing ? plainText(editing.body, (id) => teams[id]?.name) : "");
    setError(null);
  }
  const previews = useRef<string[]>([]);
  useEffect(() => { const all = previews.current; return () => all.forEach((p) => URL.revokeObjectURL(p)); }, []);

  useLayoutEffect(() => grow(box.current), [text, box]);

  /** Puts words in the box for them. It has to be finished before their next key press, or that lands in the wrong place. */
  const write = (value: string, caret: number) => {
    flushSync(() => { setText(value); setCursor(caret); setChosen(0); setHidden(null); });
    box.current?.focus();
    box.current?.setSelectionRange(caret, caret);
  };

  /* Mentions */
  const partial = editing || poll ? null : typedMention(text.slice(0, cursor));
  const people = partial === null || partial === hidden ? [] : [...Object.values(teams).filter((t) => t.id !== myTeamId).map((t) => ({ id: t.id, name: t.name, also: t.manager, team: t })), { id: "all", name: EVERYONE, also: "The whole league", team: null }]
    .filter((x) => [x.name, x.also].some((n) => n.toLowerCase().split(/\s+/).some((_, i, w) => w.slice(i).join(" ").startsWith(partial.toLowerCase())))).slice(0, 6);
  const at = Math.min(chosen, people.length - 1);
  const mention = (name: string) => {
    const start = cursor - partial!.length;
    const next = `${text.slice(0, start)}${name} ${text.slice(cursor).replace(/^ /, "")}`;
    write(next, start + name.length + 1);
  };

  /* Pictures */
  const addPictures = (files: File[]) => {
    const pictures = files.filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
    if (!pictures.length || editing) return;
    const room = MAX_PICTURES - added.length;
    setError(pictures.length > room ? `A message can have up to ${MAX_PICTURES} pictures.` : null);
    setMedia(null); setPoll(null);
    for (const f of pictures.slice(0, room)) {
      const key = crypto.randomUUID();
      const preview = URL.createObjectURL(f);
      previews.current.push(preview);
      setAdded((now) => [...now, { key, preview }]);
      const done = (change: Partial<Added>) => setAdded((now) => now.map((a) => (a.key === key ? { ...a, ...change } : a)));
      shrinkPicture(f)
        .then((small) => fetch(`/api/leagues/${leagueId}/chat/pictures`, { method: "POST", headers: { "content-type": small.type }, body: small }))
        .then(async (res) => { const answer = await res.json().catch(() => null); if (!res.ok || !answer) throw new Error(answer?.error ?? "That picture couldn't be added. Try again."); return answer as Picture; })
        .then((saved) => done({ saved }), (e: Error) => done({ error: e instanceof TypeError ? "Couldn't reach the server. Check your connection." : e.message }));
    }
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.some((f) => f.type.startsWith("image/"))) { e.preventDefault(); addPictures(files); }
  };

  /* Sending */
  const loading = added.some((a) => !a.saved && !a.error);
  const broken = added.find((a) => a.error);
  const ready = !loading && !broken && !saving && (poll ? text.trim() && poll.filter((c) => c.trim()).length >= POLL.min : text.trim() || added.length || media || (editing && (editing.pictures.length || editing.media)));
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    if (editing) {
      setSaving(true);
      const problem = await onEdit(editing.id, text);
      setSaving(false);
      return setError(problem);
    }
    const choices = poll?.map((c) => c.trim()).filter(Boolean) ?? null;
    if (choices && new Set(choices.map((c) => c.toLowerCase())).size < choices.length) return setError("Two of those choices are the same.");
    const pictures = added.flatMap((a) => a.saved ?? []);
    const reply = context?.kind === "reply" ? context.reply : null;
    onSend({ input: { key: crypto.randomUUID(), body: text.trim(), replyTo: reply?.id ?? null, pictures: pictures.map((p) => p.id), media: media?.item ?? null, search: media?.search || undefined, poll: choices }, pictures, reply });
    if (media) rememberSent(media.item);
    setText(""); setAdded([]); setMedia(null); setPoll(null); setError(null); setCursor(0);
    onContext(null);
    lastTyped.current = 0;
    box.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (people.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return setChosen((at + (e.key === "ArrowDown" ? 1 : people.length - 1)) % people.length); }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return mention(people[at]!.name); }
      if (e.key === "Escape") { e.preventDefault(); return setHidden(partial); }
    }
    if (e.key === "Escape" && context) return onContext(null);
    // On phones Enter starts a new line, because there's a button right there to send.
    if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); void send(); }
  };
  const onType = (value: string, caret: number) => {
    setText(value); setCursor(caret); setChosen(0); setHidden(null);
    if (editing || !value.trim() || Date.now() - lastTyped.current < 4000) return;
    lastTyped.current = Date.now();
    void fetch(`/api/leagues/${leagueId}/chat/typing`, { method: "POST" }).catch(() => {});
  };
  const typeMention = () => {
    const caret = box.current?.selectionStart ?? text.length;
    const gap = caret > 0 && !/\s/.test(text[caret - 1]!) ? " @" : "@";
    write(text.slice(0, caret) + gap + text.slice(caret), caret + gap.length);
  };

  const tool = "grid size-10 place-items-center rounded-md text-muted hover:bg-inset hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-you aria-pressed:text-action";
  const remove = "absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-ink text-bg";
  const Alarm = alerts === "off" ? BellOff : Bell;
  return (
    <form
      onSubmit={(e) => void send(e)} className={`relative border-t border-line p-2 pb-1 sm:p-3 sm:pb-1.5 ${dropping ? "bg-you" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }} onDragLeave={() => setDropping(false)} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addPictures([...e.dataTransfer.files]); } setDropping(false); }}
    >
      {people.length > 0 && (
        <ul id="mention-list" role="listbox" aria-label="Mention someone" className="panel absolute inset-x-2 bottom-full z-10 mb-1 max-h-72 overflow-y-auto shadow-lg sm:inset-x-3">
          {people.map((x, i) => (
            <li key={x.id} id={`mention-${i}`} role="option" aria-selected={i === at} className={`flex cursor-pointer items-center gap-2 px-3 py-2 ${i === at ? "bg-you" : "hover:bg-inset"}`} onPointerDown={(e) => e.preventDefault()} onClick={() => mention(x.name)}>
              {x.team ? <TeamBadge team={x.team} size="sm" /> : <span className="grid size-7 place-items-center rounded-[5px] bg-inset"><AtSign className="size-4" aria-hidden /></span>}
              <strong className="truncate">{x.name}</strong><span className="truncate text-sm text-muted">{x.also}</span>
            </li>
          ))}
        </ul>
      )}
      {context && (
        <div className="mb-2 flex items-center gap-2 border-l-2 border-action pl-2 text-sm">
          <p className="min-w-0 flex-1"><strong className="block">{context.kind === "edit" ? "Editing your message" : "gone" in context.reply ? "Replying" : `Replying to ${context.reply.news ? "league news" : context.reply.teamId === myTeamId ? "yourself" : teamName(teams, context.reply.teamId)}`}</strong>{context.kind === "reply" && !("gone" in context.reply) && <span className="block truncate text-muted">{quoteText(teams, context.reply)}</span>}</p>
          <button type="button" className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-inset" aria-label={context.kind === "edit" ? "Stop editing" : "Don't reply"} onClick={() => onContext(null)}><X className="size-4" aria-hidden /></button>
        </div>
      )}
      {(added.length > 0 || media) && (
        <ul className="mb-2 flex flex-wrap gap-3 pt-1.5 pl-0.5">
          {added.map((a, i) => (
            <li key={a.key} className="relative">
              <img src={a.preview} alt={`Picture ${i + 1} to send`} className={`size-20 rounded-md bg-inset object-cover ${a.saved ? "" : "opacity-50"} ${a.error ? "ring-2 ring-stop" : ""}`} />
              {!a.saved && !a.error && <LoaderCircle className="absolute inset-0 m-auto size-6 animate-spin" aria-label="Adding" />}
              <button type="button" className={remove} aria-label={`Remove picture ${i + 1}`} onClick={() => setAdded(added.filter((x) => x !== a))}><X className="size-3.5" aria-hidden /></button>
            </li>
          ))}
          {media && <li className="relative"><img src={media.item.preview} alt={media.item.title || media.item.kind} referrerPolicy="no-referrer" className="h-24 max-w-52 rounded-md bg-inset object-contain" /><button type="button" className={remove} aria-label="Remove it" onClick={() => setMedia(null)}><X className="size-3.5" aria-hidden /></button></li>}
        </ul>
      )}
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1"><span className="sr-only">{poll ? "Your question" : "Message"}</span>
          <textarea
            ref={box} className="input block max-h-40 resize-none py-2 field-sizing-content" rows={1} maxLength={MESSAGE_LIMIT} placeholder={poll ? "Ask a question" : added.length || media ? "Add a caption" : "Say something to the league"} value={text}
            aria-controls={people.length ? "mention-list" : undefined} aria-autocomplete="list" aria-activedescendant={people.length ? `mention-${at}` : undefined}
            onChange={(e) => onType(e.target.value, e.target.selectionStart)} onSelect={(e) => setCursor(e.currentTarget.selectionStart)} onKeyDown={onKeyDown} onPaste={onPaste}
          />
        </label>
        <button className="btn btn-primary size-10 shrink-0 px-0" disabled={!ready} aria-label={editing ? "Save" : poll ? "Post poll" : "Send"}><SendHorizontal className="size-5" aria-hidden /></button>
      </div>
      {poll && (
        <fieldset className="mt-2 space-y-2">
          <legend className="sr-only">Choices</legend>
          {poll.map((choice, i) => (
            <div key={i} className="flex items-center gap-2">
              <input className="input" aria-label={`Choice ${i + 1}`} placeholder={`Choice ${i + 1}`} maxLength={POLL.length} value={choice} onChange={(e) => { setPoll(poll.map((c, j) => (j === i ? e.target.value : c))); setError(null); }} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
              {poll.length > POLL.min && <button type="button" className={tool} aria-label={`Remove choice ${i + 1}`} onClick={() => setPoll(poll.filter((_, j) => j !== i))}><X className="size-4" aria-hidden /></button>}
            </div>
          ))}
          {poll.length < POLL.max && <button type="button" className="btn btn-quiet btn-sm" onClick={() => setPoll([...poll, ""])}><Plus className="size-4" aria-hidden />Add a choice</button>}
        </fieldset>
      )}
      {(error ?? broken?.error) && <p role="alert" className="mt-2 font-semibold text-stop">{error ?? broken!.error}</p>}
      <div className="mt-1 flex items-center">
        <input ref={file} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} aria-label="Pictures to add" onChange={(e) => { addPictures([...(e.target.files ?? [])]); e.target.value = ""; }} />
        <button type="button" className={tool} disabled={!!editing || added.length >= MAX_PICTURES} aria-label="Add pictures" title="Add pictures" onClick={() => file.current?.click()}><ImagePlus className="size-5" aria-hidden /></button>
        {gifs && <button type="button" className={tool} disabled={!!editing} aria-label="Add a GIF, meme, clip or sticker" title="GIFs and more" onClick={() => setPicking(true)}><span aria-hidden className="rounded-sm border-2 border-current px-1 text-[0.6875rem] leading-4 font-extrabold">GIF</span></button>}
        <button type="button" className={tool} disabled={!!editing} aria-pressed={!!poll} aria-label="Make a poll" title="Make a poll" onClick={() => { setPoll(poll ? null : ["", ""]); setAdded([]); setMedia(null); box.current?.focus(); }}><ChartBarBig className="size-5" aria-hidden /></button>
        <button type="button" className={tool} disabled={!!editing || !!poll} aria-label="Mention someone" title="Mention someone" onClick={typeMention}><AtSign className="size-5" aria-hidden /></button>
        <button type="button" className={`${tool} ml-auto`} aria-label="Chat notifications" title="Chat notifications" onClick={onAlerts}><Alarm className="size-5" aria-hidden /></button>
      </div>
      {picking && <GifPicker onClose={() => setPicking(false)} onPick={(item, search) => { setMedia({ item, search }); setAdded([]); setPoll(null); setPicking(false); requestAnimationFrame(() => box.current?.focus()); }} />}
    </form>
  );
}
