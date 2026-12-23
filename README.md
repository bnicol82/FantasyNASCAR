# Fantasy NASCAR

Private fantasy leagues for NASCAR's Cup, O'Reilly and Truck series, with live scoring, in-race garage swaps, and dark and light modes.

**League formats**

- **Season draft**: each driver belongs to one team all year. Draft once, then set a lineup every week. Free agents are optional.
- **Weekly starts**: pick anyone each week, but each driver can only start a limited number of times (10 by default).
- **Weekly draft**: rosters reset, and everyone drafts again before each race.
- **36 for 36**: pick one driver for each race, and never the same one twice. The highest season total wins.

**Winning the league**: the first three formats can be played three ways.

- **Total points**: every score adds up all season.
- **Head to head**: teams are paired for each race. The higher score gets the win, and standings go by record, then total points.
- **Chopped** (a guillotine league): the lowest score goes home until one team is left. The commissioner sets how many races pass between chops and how many teams go each time. In a season draft, a chopped team's drivers become free agents.

**Playoffs** (optional, not for chopped leagues or 36 for 36): the top teams go through when NASCAR's postseason starts, carrying bonus points for where they finished. From there it's total points, and the lowest team goes home every three races until three are left. The championship goes to whoever does best in the last race, or whoever has the most playoff points.

**Full-time drivers** (optional, weekly starts): each team names a few drivers who can start every race. A pick locks when its first race starts, and after that only the commissioner can replace the driver, for an injury or a disqualification.

**Teams** have a name, a logo (a picture, an icon or initials) and a catchphrase.

**Garage**: park a backup driver, then swap them in for a starter during the race. Swaps close for good when stage 3 starts.

**Lineup lock**: when the race starts, or when qualifying does. Leagues that lock at qualifying choose how many drivers can still change before the race, whether the replacements have to come from the garage, and whether the garage itself stays open.

**Scoring**: NASCAR's own points, a ready-made stats system, or your own numbers for laps completed, laps led, every finishing position, win/top 3/top 5/top 10 bonuses, stage points, stage wins, poles, positions gained, fastest lap and DNFs.

## Deploy to Vercel with Neon

1. In Vercel, import this repository.
2. Open **Storage**, choose **Neon**, create a database and connect it to the project, leaving the connection name blank. That sets `DATABASE_URL`.
3. In **Settings, Environment Variables**, add `BETTER_AUTH_SECRET` and `CRON_SECRET`. Use a different random value for each (`openssl rand -base64 32`).
4. Redeploy. The build creates the tables, and the schedule and results load on the first visits.

If you skip a step, the site shows what's missing.

| Variable | Needed | What it does |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres connection string |
| `BETTER_AUTH_SECRET` | Yes | Signs login sessions and seals upcoming lineups. If you change it, everyone signs in again and re-enters any lineup for a race that hasn't started |
| `CRON_SECRET` | Recommended | Lets the daily refresh in `vercel.json` run |
| `BETTER_AUTH_URL` | Custom domains | The site's full address |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | No | Turns on "Continue with Google" |

## Run it locally

You need Node 22 or later and a Postgres database.

```sh
npm install
cp .env.example .env.local   # fill in DATABASE_URL and BETTER_AUTH_SECRET
npm run db:migrate
npm run sync                 # optional: load the whole season now
npm run dev
```

### Try a race without waiting for Sunday

The simulator serves a made-up season in the same shape as NASCAR's feed. Use an empty database for it.

```sh
# in .env.local: NASCAR_FEED_BASE=http://localhost:4010
npm run sim:feed    # leave running
npm run sim:seed    # demo leagues; sign in as demo@example.com / demo-password
npm run dev
```

`http://localhost:4010/sim?lap=120` jumps the race to a lap, `?lap=auto` lets it run, and `?offline=true` simulates an outage.

## Checks

```sh
npm run lint && npm run typecheck && npm test
```

Tests that play whole leagues need a throwaway database, which they **erase**: `TEST_DATABASE_URL=postgres://… npm test`.

## How it works

- **Data** comes from the public JSON files behind nascar.com (`cf.nascar.com`). They're undocumented, so NASCAR could change them; everything that reads them is in `src/lib/nascar/`.
- **News** on driver pages comes from the RSS feeds of Yahoo Sports, ESPN, Motorsport.com and Frontstretch. The app shows headlines and links to the story. To add a source, see `src/lib/news/sync.ts`.
- **Vegas odds** are pasted in by the commissioner on the Lineup tab (weekly starts leagues), because no free, licensed feed covers NASCAR. `src/lib/game/odds.ts` reads the pasted list; an automatic source would only need to write to `race_odds`.
- **Upcoming lineups are secret.** Pages and the API only ever return your own until the race starts, even in leagues that lock at qualifying, and the database stores them encrypted (`src/lib/lineup-seal.ts`) until then. If a race is postponed after its lineups were shown, they stay locked.
- **Matchups** are a round robin worked out from who's in the league (`src/lib/game/matchups.ts`), and saved per race when lineups lock so late arrivals can't change past results. With an odd number of teams, the one left over faces the average score of the others.
- **Chops** follow from the results (`src/lib/game/chopped.ts`) for a day after the race, or until the next one starts. Then they're written to the league for good, so a later penalty can't bring a team back.
- **Refreshing**: there's no always-on worker. Page views refresh stale data in the background, open race pages poll every 12 seconds, and a daily job covers quiet days.
- **Garage lock**: every swap asks NASCAR for the current lap first. If the feed can't confirm that stage 3 hasn't started, the swap is refused.
- **Scores** are worked out from stored results each time, so later penalties and corrections carry through on their own.
- **Rules** (scoring, drafts, lineups, garage) are plain functions in `src/lib/game/`, separate from the database and the UI.

An independent project, not affiliated with NASCAR.
