/** Shown instead of the app until a database and secret are connected. */
export function SetupSteps() {
  const has = { db: Boolean(process.env.DATABASE_URL), secret: Boolean(process.env.BETTER_AUTH_SECRET) };
  const steps = [
    { done: has.db, title: "Connect a Neon database", body: "In your Vercel project, open Storage, choose Neon, and connect it. That sets DATABASE_URL." },
    { done: has.secret, title: "Add BETTER_AUTH_SECRET", body: "In Settings, Environment Variables, add a long random value. This command makes one: openssl rand -base64 32" },
    { done: false, title: "Redeploy", body: "The next build creates the tables, and the schedule loads on the first visit." },
  ];
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="display text-5xl uppercase">Finish setting up</h1>
      <p className="mt-3 text-muted">The app is deployed. It needs a database and a secret before anyone can sign in.</p>
      <ol className="mt-6 space-y-3">
        {steps.map((s, i) => (
          <li key={s.title} className="panel flex gap-4 p-4">
            <span className={`display text-4xl ${s.done ? "text-go" : ""}`}>{i + 1}</span>
            <div>
              <h2 className="font-bold">{s.title}{s.done && <span className="text-go"> (done)</span>}</h2>
              <p className="text-muted">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
