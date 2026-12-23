import type { Metadata } from "next";

export const metadata: Metadata = { title: "Private messages" };

/** What's beside the list on wide screens before a conversation is opened. */
export default function PrivatePage() {
  return (
    <div className="panel p-6">
      <h3 className="display text-2xl uppercase">Just between the two of you</h3>
      <p className="mt-1 max-w-prose text-muted">Choose someone to write to. Nobody else in the league can see your private messages, and neither can the commissioner.</p>
    </div>
  );
}
