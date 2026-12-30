# Spare Hour

A small agent that lives on a [Fly.io Sprite](https://fly.io/sprites) and tells you whether any open coding bounty on GitHub deserves your evening. Every morning it wakes, reads the discussion behind each advertised price, remembers what it saw last time, updates its page and goes back to sleep.

Its usual answer is **"Keep your next hour free"**. On 30 December 2026 it checked 23 open, unassigned bounties in 12 repositories. None was worth a payout check, and 10 were in repositories that had never merged a pull request.

It only reads. It never contacts maintainers, claims tasks, downloads project code or submits work.

## Try it without a Sprite

Node.js 20 or later. No packages, no keys.

```sh
node --test test.mjs
node scout.mjs sample
```

Open `sample.html`. It shows five real issue threads saved on 27 December 2026.

## Run it on a Sprite

1. In the Fly dashboard, open **Sprites**, then **Connectors**, and add GitHub. Set the name prefix to `spare-hour`, so no other Sprite can use it.
2. Create the Sprite, give it a spending limit and copy the files in:

```sh
fly sprites create spare-hour --max-cpus 1 --max-ram-gb 2 --skip-console
fly sprites spend-limit set spare-hour 0.75
fly sprites exec -s spare-hour -- mkdir -p /home/sprite/spare-hour
fly sprites file push -s spare-hour scout.mjs serve.mjs test.mjs observations.json /home/sprite/spare-hour/
```

3. Run a scan, start the page and set the morning schedule:

```sh
fly sprites exec -s spare-hour -- bash -lc 'cd ~/spare-hour && node scout.mjs live'
fly sprites exec -s spare-hour -- bash -lc "sprite-env services create page --restart always -- /bin/bash -lc 'cd /home/sprite/spare-hour && exec node serve.mjs'"
fly sprites automations create spare-hour morning-scan --cron '0 8 * * *' --timezone Asia/Kolkata --timeout 3m --after sleep_if_woken --exec -- /bin/bash -lc 'cd /home/sprite/spare-hour && node scout.mjs live'
```

The page is at the Sprite's own URL and stays private until you change that.

## What it uses from Fly

- **GitHub connector:** the token stays with Fly and never reaches the Sprite. The code finds the connector's address from the Sprite itself.
- **Disk that survives sleep:** each run is compared with the last one, so the page can say "First seen", "Price changed" or "No fresh signal".
- **Automation:** wakes the Sprite once a day. It sleeps the rest of the time.

## Safety

- The GitHub connector may hold wider rights than this needs. `scout.mjs` refuses every request except public issue search and issue comments, and it only sends GET requests.
- Issue text is untrusted. It is escaped before it reaches the page and is never run or followed.
- The page server can read one file.
- A failed or empty search stops the run and keeps the last good report.

## Reading the report

| Label | Meaning |
|---|---|
| **Skip** | Closed or assigned, a test or proposal, at least three comments that mention attempts or pull requests, or a repository that has never merged a pull request |
| **Verify first** | The price comes only from a user, the history is incomplete, or someone may be working on it |
| **Check payout** | A price from the Algora bot, all comments read, no competing signals |

These are simple rules, not a language model, and they can be wrong. A repository may accept work without merging a pull request. A price can be out of date. On long threads only the first and last 100 comments are read. "Check payout" still means asking who pays, how, and whether your country is covered.

It looks at up to 24 open, unassigned issues with the "💎 Bounty" label: the most recently updated, then quieter ones, with at most two from each repository. Leave a minute between runs, because GitHub limits searches.

## License

MIT
