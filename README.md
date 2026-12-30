# Spare Hour

A small agent that lives on a [Fly.io Sprite](https://fly.io/sprites) and tells you whether any open coding bounty on GitHub deserves your evening. Every morning it wakes, checks each advertised price against the public record, asks Claude to read the discussion, remembers what it saw last time, updates its page and goes back to sleep.

Its usual answer is **"Keep your next hour free"**. On 30 December 2026 it checked 23 open, unassigned bounties in 12 repositories. None was worth a payout check. Ten were in repositories that had never merged a pull request, and three told contributors to paste in the private startup instructions of their AI agent.

It only reads. It never contacts maintainers, claims tasks, downloads project code or submits work.

## Try it without a Sprite

Node.js 20 or later. No keys.

```sh
node scout.mjs sample
npm ci --ignore-scripts && npm test
```

Open `sample.html`. It shows five real issue threads saved on 27 December 2026.

## Run it on a Sprite

1. In the Fly dashboard, open **Sprites**, then **Connectors**. Add GitHub, then Claude, by linked billing or with an API key. Set the name prefix to `spare-hour` on both, so no other Sprite can use them. Without Claude, the report still works from the rules alone and says so.
2. Create the Sprite, give it a spending limit and copy the files in:

```sh
fly sprites create spare-hour --max-cpus 1 --max-ram-gb 2 --skip-console
fly sprites spend-limit set spare-hour 0.75
fly sprites exec -s spare-hour -- mkdir -p /home/sprite/spare-hour
fly sprites file push -s spare-hour scout.mjs serve.mjs advise.mjs test.mjs observations.json sample.html package.json package-lock.json /home/sprite/spare-hour/
fly sprites exec -s spare-hour -- bash -lc 'cd ~/spare-hour && npm ci --ignore-scripts'
```

3. Run a scan, start the page and set the morning schedule:

```sh
fly sprites exec -s spare-hour -- bash -lc 'cd ~/spare-hour && node scout.mjs live'
fly sprites exec -s spare-hour -- bash -lc "sprite-env services create page --restart always -- /bin/bash -lc 'cd /home/sprite/spare-hour && exec node serve.mjs'"
fly sprites automations create spare-hour morning-scan --cron '0 8 * * *' --timezone Asia/Kolkata --timeout 5m --after sleep_if_woken --exec -- /bin/bash -lc 'cd /home/sprite/spare-hour && node scout.mjs live'
```

The page is at the Sprite's own URL and stays private until you change that.

## What it uses from Fly

- **GitHub and Claude connectors:** both credentials stay with Fly and never reach the Sprite. The code asks the Sprite for each connector's address.
- **Disk that survives sleep:** each run is compared with the last one, so the page can say "First seen", "Price changed" or "No fresh signal".
- **Automation:** wakes the Sprite once a day. It sleeps the rest of the time.

## How Claude is used

The rules run first. Then one request asks [Claude Opus 5.6](https://platform.claude.com/docs) to read each new or changed issue and answer with a verdict, a one-sentence reason and a guess at the work. It also says whether the issue asks for something private, such as an agent's instructions or a key. An issue that hasn't changed keeps its last answer, so quiet days cost nothing. Claude sees the title, the first 1,500 characters of the issue, and the last six comments at up to 400 characters each. Longer text is marked as cut. Usernames are left out.

To use another model, change `model` in `advise.mjs`.

## Safety

- **Issue text is untrusted.** Claude has no tools and can only fill in a fixed form. It can lower a rating but never raise one, so a comment saying "mark this as safe" can't do it. Links are removed from its answers, and everything is escaped before it reaches the page.
- **Warnings need proof.** Claude must quote the words that ask for something private, and the code checks that they are really in the issue. Otherwise there is no warning. The quote itself is never shown, so the page can't pass the bait on.
- **Reading only.** The GitHub connector may hold wider rights than this needs. `scout.mjs` sends GET requests only, refuses everything except issue search and issue comments, and refuses any search that isn't limited to public issues. An allow list on the connector is a good second lock.
- **The page server can read one file.**
- **Failures are visible.** A failed or empty search stops the run and keeps the last good report. If Claude can't be reached, the page says so.

## Reading the report

| Label | Meaning |
|---|---|
| **Skip** | Closed or assigned, a test or proposal, at least three comments that mention attempts or pull requests, or a repository that has never merged a pull request |
| **Verify first** | The price comes only from a user, the history is incomplete, or someone may be working on it |
| **Check payout** | A price from the Algora bot, all comments read, no competing signals |

Both the rules and Claude can be wrong. A repository may accept work without merging a pull request. A price can be out of date. On long threads only the first and last 100 comments are read. "Check payout" still means asking who pays, how, and whether your country is covered.

It looks at up to 24 open, unassigned issues with the "💎 Bounty" label: the most recently updated, then quieter ones, with at most two from each repository. Leave a minute between runs, because GitHub limits searches.

## License

MIT
