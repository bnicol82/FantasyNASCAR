"use client";

import { usePathname, useRouter } from "next/navigation";

export function RivalPicker({ value, teams }: { value: string; teams: { id: string; label: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  return (
    <select aria-label="Manager" value={value} onChange={(e) => router.push(`${path}?manager=${e.target.value}`, { scroll: false })} className="input w-auto max-w-full">
      {teams.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
    </select>
  );
}
