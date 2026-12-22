"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="display text-5xl uppercase">Something broke</h1>
      <p className="mt-2 text-muted">This page couldn&apos;t load. Your lineups and leagues are safe.</p>
      <button type="button" className="btn btn-primary mt-5" onClick={reset}>Try again</button>
    </div>
  );
}
