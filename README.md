# Fantasy NASCAR

Private fantasy leagues for NASCAR's Cup, O'Reilly and Truck series, with live scoring, in-race garage swaps, and dark and light modes.

**League formats**

- **Season draft**: each driver belongs to one team all year. Draft once, then set a lineup every week. Free agents and trades are optional.
- **Weekly starts**: pick anyone each week, but each driver can only start a limited number of times (10 by default).
- **Weekly draft**: rosters reset, and everyone drafts again before each race.
- **36 for 36**: pick one driver for each race, and never the same one twice. The highest season total wins.

**Winning the league**: the first three formats can be played three ways.

- **Total points**: every score adds up all season.
- **Head to head**: teams are paired for each race. The higher score gets the win, and standings go by record, then total points.
- **Chopped** (a guillotine league): the lowest score goes home until one team is left. The commissioner sets how many races pass between chops and how many teams go each time. In a season draft, a chopped team's drivers become free agents.

**Free agents** (season drafts) are first come, first served, or go to the highest bidder. With bidding, each team has a budget for the season. After every race, drivers nobody owns are held for secret bids, which are opened together at noon Eastern on the league's day. Ties go to the team that's lower in the standings. Anyone left can be added for free until the next race.

**Trades** (season drafts): managers offer each other drivers, one for one or uneven. The commissioner approves them unless the league says otherwise, and the league can stop trading when the playoffs start.

**Playoffs** (optional, not for chopped leagues or 36 for 36): the top teams go through when NASCAR's postseason starts, carrying bonus points for where they finished. From there it's total points, and the lowest team goes home every three races until three are left. The championship goes to whoever does best in the last race, or whoever has the most playoff points.

**Full-time drivers** (optional, weekly starts): each team names a few drivers who can start every race. A pick locks when its first race starts, and after that only the commissioner can replace the driver, for an injury or a disqualification.

**League chat** has pictures, reactions, replies, @mentions and editing, and shows who has read what and who's typing. With a free [KLIPY](https://partner.klipy.com) key it also has GIFs, memes, clips and stickers. There's a badge for new messages, and each person picks what they get notified about: mentions and replies, everything or nothing. The app also posts trades, pickups and anything the commissioner changes there.

**Private messages** are between two managers, with everything the league chat has except @mentions. Nobody else in the league can open them, including the commissioner. If either team leaves the league, the conversation is deleted.

**Weekly recap**: the morning after a race, the top score, worst bench decision and closest finish go in the chat as a picture. Its own page has more, and a button to share the picture anywhere.

**Trophy room** (on the Standings tab): past champions, league records and how each pair of managers has done against each other. When a season is over, the commissioner can bring the league back for the next one with one tap. Every team, name, logo and rule comes along, and the trophy room keeps the history.

**Commissioner fixes**: once a race has locked, the commissioner can correct a team's lineup or add and take away points, always with a reason the league can see.

**Reminders**: a phone or browser notification if your lineup isn't ready, a day before it locks and again in the last three hours. They cover trade offers and chat mentions too. Each person turns them on from the home page. On iPhone the app has to be on the Home Screen first.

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
| `BETTER_AUTH_SECRET` | Yes | Signs login sessions and seals upcoming lineups, bids and the notification key. If you change it, everyone signs in again, re-enters any lineup for a race that hasn't started, places waiting bids again and turns reminders back on |
| `CRON_SECRET` | Recommended | Lets the hourly job in `vercel.json` run. Without it, reminders and bids wait for someone to open the site |
| `KLIPY_API_KEY` | No | Adds GIFs, memes, clips and stickers to the chat. Make a key at [partner.klipy.com](https://partner.klipy.com). Searches go through the server, and KLIPY gets a scrambled id instead of who's asking |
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
- **Upcoming lineups are secret.** Pages and the API only ever return your own until the race starts, even in leagues that lock at qualifying, and the database stores them encrypted (`src/lib/seal.ts`) until then. If a race is postponed after its lineups were shown, they stay locked. The commissioner can't see or fix a lineup before then either. Bids are sealed the same way until they're opened, and trade offers are only shown to the two teams.
- **Matchups** are a round robin worked out from who's in the league (`src/lib/game/matchups.ts`), and saved per race when lineups lock so late arrivals can't change past results. With an odd number of teams, the one left over faces the average score of the others.
- **Chops** follow from the results (`src/lib/game/chopped.ts`) for a day after the race, or until the next one starts. Then they're written to the league for good, so a later penalty can't bring a team back.
- **Refreshing**: there's no always-on worker. Page views refresh stale data in the background, open race pages poll every 12 seconds, and an hourly job covers the rest: it sends reminders, opens bids, clears out pictures that were added to a message but never sent, and once a day reads everything from NASCAR again. It uses [Vercel Schedules](https://vercel.com/docs/schedules), which the free plan includes.
- **Chat pictures**: the browser shrinks a photo before sending it, then the server redraws it, which drops hidden details like where it was taken. Pictures are kept in the database, up to 300 MB in all, and only a league's own managers can open them. One sent privately only opens for the two people in that conversation.
- **Private messages** are in the same table as the league chat, with the conversation they belong to. Everything in `src/lib/services/chat.ts` works on one room, and a private room is always looked up from the signed-in manager's own team. They aren't encrypted, so whoever can open the database can read them.
- **Recaps** are worked out from results by `src/lib/game/recap.ts` and drawn on the server by `src/lib/services/recap-picture.tsx`. A season draft's rosters are saved when a race locks, so the bench is the one each team had that day.
- **Bringing a league back** makes a new league that points to the old one, which stays as it was. The trophy room follows those links.
- **Bids** are opened by the first visit or hourly run after their time (`src/lib/game/waivers.ts` works out when). If the usual day is less than 24 hours before the next lock, they're opened earlier.
- **Notifications** use the standard Web Push service built into browsers, with keys the app makes for itself (`src/lib/services/push.ts`). There's nothing to sign up for.
- **Garage lock**: every swap asks NASCAR for the current lap first. If the feed can't confirm that stage 3 hasn't started, the swap is refused.
- **Scores** are worked out from stored results each time, so later penalties and corrections carry through on their own.
- **Rules** (scoring, drafts, lineups, garage) are plain functions in `src/lib/game/`, separate from the database and the UI.

An independent project, not affiliated with NASCAR.
