"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function JoinByCode() {
  const router = useRouter();
  const [code, setCode] = useState("");
  return (
    <form className="mt-8 flex max-w-md flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) router.push(`/join/${encodeURIComponent(code.trim().toUpperCase())}`); }}>
      <label className="min-w-0 flex-1 font-semibold">Have an invite code?<input className="input mt-1 font-normal uppercase placeholder:normal-case" value={code} onChange={(e) => setCode(e.target.value)} placeholder="8-character code" maxLength={12} autoComplete="off" /></label>
      <button className="btn btn-quiet">Join</button>
    </form>
  );
}
