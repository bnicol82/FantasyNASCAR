/** For SWR. Shows what the server said when something's wrong. */
export async function getJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "That couldn't be loaded.");
  return res.json();
}
