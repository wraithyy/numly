# Numly

A daily code-cracking game. Every day there is one new 5-digit code, the same for everyone.
You enter a guess, turn the wheel, and the safe tells you **how many** digits are in exactly
the right place, but never which ones.

**Play:** https://numly.cc

Built with Svelte 5 and Vite on Cloudflare Workers with a Durable Object; game rules are plain, dependency-free JS.

## Features

- **Safe-door interface:** a one-time-code style input, tumbler lights and a spinning wheel.
- **Mobile controls:** roll each digit with the arrows above and below it, a vertical swipe, or ArrowUp/ArrowDown.
- **Sound and haptics:** short UI sounds are synthesised with WebAudio; the win sequence uses a few small CC0 samples. The mute switch is remembered.
- **Win sequence:** the code spins in its cells like slot reels and locks digit by digit, the safe rumbles while light leaks round the door, the bolts give and the door swings open onto the reward. The weekly safe sticks once before it gives. It respects `prefers-reduced-motion`.
- **Reward by tries:** the glow, the coins and what lies inside the safe get richer the fewer tries it took: daily up to 10 pink, 14 gold, 20 purple, then blue; weekly within 1, 2 or 4 days of the daily ration. With the notepad it is always silver.
- **Optional notepad:** it derives from your results which digits can still go where, and how many codes remain. Turning it on is recorded in that day's result.
- **Streaks, statistics and a shareable result.**
- **Archive:** replay any safe from the last 30 days. Archive games never count toward the streak or stats, and friends only see today.
- **Weekly game** on `/week`: every ISO week draws one safe type and up to two modifiers, the same for everyone. See below.
- **Reminders:** optional Web Push notifications (on iOS, from the installed app). One on Monday when a new weekly safe starts, one at 19:00 when yesterday's safe was opened and today's is not, so a streak is at stake. Both follow the player's own clock.
- **Mutual friends, live:** share your personal link; whoever opens it sends a friend request you accept or decline. Friends see each other's tries live, counted by the server from real guesses rather than self-reported. No accounts needed.
- **Play on several devices:** from the stats, a one-time code (valid 10 minutes, rate-limited per address) carries the whole profile, including the player id, to another device; the new device always confirms first and keeps a backup of what it replaces. Both devices are then the same player and stay in step: today's game resumes from the server's record of it, and stats and streaks are kept on the server and merged, the copy with more safes opened winning.
- **Installable PWA that works offline:** history, stats and the notepad work without a connection; guesses need the server.
- **9 languages:** cs, en, sk, de, pl, es, fr, it, pt, picked from the browser and switchable.

## The weekly game

A harder safe that runs Monday to Sunday. The draw comes from `HMAC(SECRET, 'week:' + ISO week)`, so every player gets the same rules and code.

| Type | What you crack |
|---|---|
| Big safe | one 6-digit code (5 hex digits) |
| Cipher | a 5-digit code; clues come out Monday to Thursday and together have exactly one solution |
| Wall of boxes | a 5x5 grid; hits are reported per row and column |
| Heist | five 4-character safes; opening one reveals a link to the next |

Modifiers: hex digits, the digit sum up front, mastermind (right digit, wrong place), alarm (fewer tries a day) and a timer (ranked by time from the first try; ciphers never get one, since their clues can be worked out before the first try). Each week's card carries a rough difficulty label.

The week never locks: tries are **rationed per day** (big safe 10, wall 8, heist 24, cipher 1; fewer with alarm, more for a hex heist), so it pays to come back. Below the safe are notes, by hand or automatic where the code space is small enough to search; switching the automatic notes on tags you on the friends board. Friends are ranked by tries, then time; unsolved players by progress. The code is revealed when the week ends.

## How the code stays secret

The browser never sees the code. A Cloudflare Worker derives it as
`HMAC-SHA256(SECRET, date)`, so it is identical for every player and unguessable without the secret.
For each guess the Worker answers only with the number of hits.
The daily safe changes at each player's own midnight, and a date names the same code everywhere. The server accepts a day while it is today in some timezone (UTC-12 to UTC+14), so a device's clock moved further ahead unlocks nothing. The weekly game follows the same local calendar: a week opens at the player's own Monday, and the daily ration resets at their midnight.

```
web/                  Svelte 5 app (Vite)
  src/daily/          daily game: state and reveal (game.svelte.js), safe, history, notepad, dialogs, archive
  src/week/           weekly game: page, safe, clues, heist chain, notes, board, help, stats
  src/lib/            translations, sound, particles, storage, friends client over a WebSocket
  sw.js               offline shell (network-first, cache as fallback, API never cached)
shared/               pure rules shared by the Worker, the app and the tests
  logic.js            daily rules, game day, notepad deduction
  friends.js          friends helpers
  week.js             weekly game: draw, judging, ranking, notepad search
  cipher.js           cipher clues with exactly one solution
src/worker.js         POST /api/guess, /api/week, /api/friends (WebSocket), static assets
src/social.js         SQLite-backed Durable Object: players, friend requests, friendships, results
src/weekly.js         weekly game inside the Durable Object: draw cache, daily rations, judging, board
src/push.js           Web Push: VAPID signing, push-service allowlist
test/                 node:test suites
e2e/                  headless Chrome scenarios, each against its own throwaway Worker
```

## Development

```sh
npm install
printf 'SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npm run api    # builds once, Worker + API on http://127.0.0.1:8790
npm run dev    # Vite with hot reload on http://127.0.0.1:5173, proxies /api to the Worker
npm test
npm run e2e    # needs Google Chrome (set CHROME to its binary elsewhere than macOS)
npm run e2e -- heist friends    # a subset
```

To try a particular weekly safe locally, pin it in `.dev.vars`: `WEEK_SPEC={"type":"heist","mods":["sum"]}`. Never set it in production.

## Releases

Work happens on a branch and reaches `main` through a pull request; CI (`.github/workflows/ci.yml`) runs the unit tests, the build and the end-to-end suite on every pull request and every push to `main`. Commit subjects follow Conventional Commits (`feat:`, `fix:`, `perf:`, `refactor:`, ...), because they become the changelog. Merge with "Rebase and merge" so each commit keeps its subject.

[release-please](https://github.com/googleapis/release-please) (`.github/workflows/release.yml`) keeps one pull request open, "chore(main): release x.y.z", that bumps the version in `package.json` and adds the commits since the last release to `CHANGELOG.md`: `feat` raises the minor version, `fix` and `perf` the patch, a `!` or `BREAKING CHANGE:` the major. Merging it tags the release, publishes it on GitHub and deploys that tag to Cloudflare. The app shows `CHANGELOG.md` on `/changelog`, linked from the footer with the current version; `feat`, `fix` and `perf` entries appear there, the rest stay hidden.

The deploy job needs two repository secrets, `CLOUDFLARE_API_TOKEN` (a token with the "Edit Cloudflare Workers" template) and `CLOUDFLARE_ACCOUNT_ID`, in a `production` environment.

## Deployment

The release workflow deploys. By hand, for the first setup or an emergency:

```sh
npx wrangler secret put SECRET      # once
npx wrangler secret put VAPID_KEY   # once: a P-256 private key as JWK, for the reminders
npx wrangler secret put STATS_KEY   # optional: a long random string that unlocks /api/stats (daily players and return rate)
npm run deploy
```

A key can be made with `node -e "crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign']).then(k=>crypto.subtle.exportKey('jwk',k.privateKey)).then(j=>console.log(JSON.stringify(j)))"`; put the same kind of key in `.dev.vars` as `VAPID_KEY='...'` for local work.

## License

MIT. The win sequence sounds are from [Kenney](https://kenney.nl) audio packs, released under CC0.
