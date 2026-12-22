import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="display text-5xl uppercase">Off the track</h1>
      <p className="mt-2 text-muted">That page doesn&apos;t exist, or it belongs to a league you&apos;re not in.</p>
      <Link href="/" className="btn btn-primary mt-5">Go to my leagues</Link>
    </div>
  );
}
