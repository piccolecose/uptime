# Changelog

Every release has a section here, also published as its GitHub Release notes.
From 2.2.0 release-please writes them from commit messages. A major lists what
you have to do under **⚠ BREAKING CHANGES**; earlier entries call that
**Action required**.

Versions are semver against what an operator sees. Minor and patch releases
merge into your status page by themselves once its check passes, so they never
need a hand; migrations and changes to the shape of `status.yaml` are handled
for you. A major waits for you, and says what to do.

## [2.2.1](https://github.com/piccolecose/uptime/compare/v2.2.0...v2.2.1) (2026-12-28)


### Fixed

* **deps:** bump the npm group with 5 updates ([#55](https://github.com/piccolecose/uptime/issues/55)) ([08ed9e9](https://github.com/piccolecose/uptime/commit/08ed9e99049dca2745a5a7d6b00c7599099a5e09))

## [2.2.0](https://github.com/piccolecose/uptime/compare/v2.1.8...v2.2.0) (2026-12-24)


### Added

* one-click deploy, theming, Slack and Discord alerts, and review fixes ([#53](https://github.com/piccolecose/uptime/issues/53)) ([6071308](https://github.com/piccolecose/uptime/commit/607130835e999b317470f1099964ad155e389696))


### Fixed

* **deps:** bump the npm group with 7 updates ([#52](https://github.com/piccolecose/uptime/issues/52)) ([9a09284](https://github.com/piccolecose/uptime/commit/9a09284a270e5daa51028465cee4d8501a448b80))

## [2.1.8](https://github.com/piccolecose/uptime/compare/v2.1.7...v2.1.8) (2026-12-15)


### Fixed

* **deps:** bump the npm group with 5 updates ([#47](https://github.com/piccolecose/uptime/issues/47)) ([fad2289](https://github.com/piccolecose/uptime/commit/fad22893a1c4d902c7ac6a48dcbac0dde039f6e9))
* **deps:** bump the npm group with 6 updates ([#48](https://github.com/piccolecose/uptime/issues/48)) ([858c3af](https://github.com/piccolecose/uptime/commit/858c3af83d1fecc04d202a98b76c6c713bcaf252))
* **deps:** bump the npm group with 8 updates ([#45](https://github.com/piccolecose/uptime/issues/45)) ([ff4aa0a](https://github.com/piccolecose/uptime/commit/ff4aa0a8846e9f149135ea423781a4b7846ad3c8))


### Performance

* fit the free plan with one state row per monitor and batched writes ([#49](https://github.com/piccolecose/uptime/issues/49)) ([bd90693](https://github.com/piccolecose/uptime/commit/bd906933056a671919cac200e8e18c0966892945))

## [2.1.7](https://github.com/piccolecose/uptime/compare/v2.1.6...v2.1.7) (2026-11-23)


### Fixed

* **deps:** bump the npm group with 4 updates ([#40](https://github.com/piccolecose/uptime/issues/40)) ([d81f3c8](https://github.com/piccolecose/uptime/commit/d81f3c8a59b15228ec64b2f95b495b602c7e92fe))

## [2.1.6](https://github.com/joshghent/uptime/compare/v2.1.5...v2.1.6) (2026-11-14)


### Fixed

* **deps:** bump the npm group with 2 updates ([#37](https://github.com/joshghent/uptime/issues/37)) ([38e74b2](https://github.com/joshghent/uptime/commit/38e74b2b98667d382d98609bf705a7e16522d893))
* **deps:** move to @cloudflare/vitest-plugin and patch vulnerable deps ([#39](https://github.com/joshghent/uptime/issues/39)) ([82b1cea](https://github.com/joshghent/uptime/commit/82b1ceadda51f7628a67e841438329a93028b848))

## [2.1.5](https://github.com/joshghent/uptime/compare/v2.1.4...v2.1.5) (2026-11-09)


### Fixed

* **deps:** bump the npm group across 1 directory with 3 updates ([#35](https://github.com/joshghent/uptime/issues/35)) ([8fc9d1c](https://github.com/joshghent/uptime/commit/8fc9d1c64d9a5051cf08d386907286a362a2a184))

## [2.1.4](https://github.com/joshghent/uptime/compare/v2.1.3...v2.1.4) (2026-10-20)


### Fixed

* **deps:** bump the npm group with 2 updates ([#31](https://github.com/joshghent/uptime/issues/31)) ([ec2cba9](https://github.com/joshghent/uptime/commit/ec2cba9c75c4165e80b8249130e079d0c18094db))

## [2.1.3](https://github.com/joshghent/uptime/compare/v2.1.2...v2.1.3) (2026-10-16)


### Fixed

* **deps:** bump the npm group with 4 updates ([#28](https://github.com/joshghent/uptime/issues/28)) ([a10deb9](https://github.com/joshghent/uptime/commit/a10deb9c23307f53e4d1714b2efb5cc6d2dd340d))
* **deps:** patch sharp and source-map-js high alerts ([#30](https://github.com/joshghent/uptime/issues/30)) ([d69270e](https://github.com/joshghent/uptime/commit/d69270e01bf5fc1ec70712e9894c58d9d335bbe8))

## [2.1.2](https://github.com/joshghent/uptime/compare/v2.1.1...v2.1.2) (2026-10-05)


### Fixed

* **deps:** bump the npm group with 2 updates ([#26](https://github.com/joshghent/uptime/issues/26)) ([db22871](https://github.com/joshghent/uptime/commit/db2287146f4444b8338b65cd51e5bc7b0edc7614))

## [2.1.1](https://github.com/joshghent/uptime/compare/v2.1.0...v2.1.1) (2026-10-02)


### Fixed

* **deps:** bump the npm group with 6 updates ([#23](https://github.com/joshghent/uptime/issues/23)) ([9644f0f](https://github.com/joshghent/uptime/commit/9644f0f8108a582d4664a6dcedfbf635e9b94763))
* **deps:** hold vitest at 4 and let releases settle before bumping ([f2792d6](https://github.com/joshghent/uptime/commit/f2792d6a134dec8a5b225139e91328460c46dbbe))
* **deps:** hold vitest at 4 until the workers pool supports 5 ([fa89018](https://github.com/joshghent/uptime/commit/fa890188c11105753ce7f35f059b7588ce3a25e1))

## 2.1.0 — 2026-10-01

No action required. This merges into your status page by itself.

### Added

- `day_degraded_below` does for amber what `day_down_below` does for red: a
  day's bar is amber only when the share of its checks that passed in time —
  not failed, not slower than `degraded_ms` — falls below it. The default,
  `100`, keeps today's colours. Set `day_degraded_below: 99.5` and a day with
  one slow response or one stray failure out of 1,440 stays green, while a
  day with a real slowdown still turns amber. The event history follows the
  colours, so a day left green lists nothing.
- The README shows the page.

### Fixed

- A new status page no longer reports five high-severity vulnerabilities on
  `npm install`. They came from the local-development tooling in wrangler
  4.119.0 and never reached the deployed Worker; wrangler is now 4.145.0.
  Releases now fail if a fresh install has any high-severity advisory.
- A release that stops partway through publishing can be finished by
  re-running it.

## 2.0.0 — 2026-10-01

uptime is now an npm package, `@joshghent/uptime`, instead of a repository you
fork. A status page is a repository of its own with four files in it —
`status.yaml`, a three-line `worker.js`, `wrangler.jsonc` and a workflow — and
updates reach it as Dependabot pull requests that prove themselves against your
config and merge themselves. No token, no secret, no merging upstream.

**Action required if you run a fork.** Move it onto the package once; after
that there is nothing to do for minor and patch releases. It keeps the same
Worker, the same database and the same history, and the same repository, so
Cloudflare Workers Builds stays connected. In your fork:

```sh
git switch -c move-to-package

# Keep your monitors, drop everything else.
git rm -rq . && git checkout HEAD -- status.yaml

# Bring in the template, then put your status.yaml back over its example.
npm create uptime@2 ../uptime-template
cp -r ../uptime-template/. . && rm -rf ../uptime-template
git checkout HEAD -- status.yaml
```

Then copy three things from your old `wrangler.jsonc` (`git show
HEAD:wrangler.jsonc`) into the new one: your `database_id`, your `routes` if
you set one, and your `name` if you changed it from `uptime`. A different name
deploys a different Worker.

```sh
npm install
npm run check        # your config, the build, and the Worker booted locally
git add -A && git commit -m "Move onto @joshghent/uptime"
```

Open that as a pull request and merge it; Workers Builds deploys it as usual.

- If you set the Workers Builds deploy command to `pnpm run deploy` for 1.1.0,
  set it back to the default, `npx wrangler deploy`. Migrations no longer run
  there.
- The database needs nothing. Its `d1_migrations` table already lists both
  migrations, and the Worker reads the same table.
- Delete the `SYNC_TOKEN` secret and the token behind it, and the `upstream`
  remote if you added one.

### Added

- `createWorker(source)`, the whole Worker around the text of a `status.yaml`.
- The Worker applies its own migrations, on the first request or cron run in
  each isolate, into wrangler's own `d1_migrations` table. A release that adds
  a migration needs nothing from you.
- `status.yaml` takes a `version:` (missing means 1). A release that changes
  the shape of the file upgrades older ones in memory, so an update never needs
  your config edited.
- The `uptime` command: `uptime lint`, `uptime check` (lint, a dry-run build,
  then the Worker booted against an empty local database and its page and
  `/health` loaded) and `uptime init`. `npm create uptime` runs `uptime init`.
- A template deployment with a Dependabot config and a workflow that runs
  `uptime check` on every pull request and merges minor and patch updates of
  the package when it passes.
- Releases publish both packages to npm, with provenance.

### Changed

- `/health` answers `503` when the Worker could not bring the database up to
  date, rather than when a migration was not run by hand.
- `status.example.yaml` is now `template/status.yaml`, and `pnpm lint:config`
  in a status page is `npm run lint`.

### Removed

- The upstream sync workflow and its `SYNC_TOKEN`, the Actions deploy job and
  `DEPLOY_VIA_ACTIONS`, and the `deploy` and `db:*` scripts. `wrangler d1
  migrations apply` still works against a deployment's database, but nothing
  needs it.

## 1.3.0 — 2026-09-30

No action required. Merge and deploy; there is no migration, and the new
setting defaults to today's behaviour.

### Added

- **`day_down_below`.** A day's bar goes red only when its pass rate falls below
  this percentage; failures above it colour the day amber, and the event
  history lists it as degraded rather than an outage. At one check a minute a
  single dropped request is 0.07% of the day, and it painted the same red as an
  hour offline. Defaults to `100`, which keeps the old rule — set it (99.5 is a
  sensible start) to opt in.

## 1.2.0 — 2026-08-24

No action required. Merge and deploy; there is no migration and no config
change.

### Added

- **Event history.** The section that was "Incident history" now lists the days
  behind every coloured bar, not just the incidents. A bar goes red on a single
  failed check and amber on a single slow one, and neither has to meet
  `failures_before_alarm` — so a page could show a week of red and amber with an
  empty incident list and no way to find out what happened. Days an incident
  already covers are not listed twice.
- The history shows five entries and expands to the rest in place, and filters
  to one service with `?monitor=<id>`. Both are plain HTML — no client
  JavaScript, and a filtered view has a URL you can send someone.
- `/api/status` gained `events` (the same history, newest first, capped at 50
  rows per monitor) and `monitors[].observedDays`.

### Fixed

- A monitor's uptime read `99.98% uptime` under a "90 days ago … Today" scale
  even when it had two days of data. The figure itself never counted the empty
  days — it is `passed / (passed + failed)` and always was — but nothing on the
  page said what it was measured over. It now reads `99.98% over 2 days`, and
  the API says so as `observedDays`.

## 1.1.1 — 2026-08-19

**Action required if you use the sync workflow.** It now needs a `SYNC_TOKEN`
secret — a fine-grained PAT scoped to your fork with Contents, Pull requests and
Workflows set to read and write. Without one it cannot carry an update that
changes a workflow file, which this release does.

### Fixed

- The sync workflow could not push any update that touched
  `.github/workflows/`. GitHub refuses that push from the built-in Actions
  token, and no `permissions:` scope grants it, so every release that changed a
  workflow would have failed on every fork. It uses `SYNC_TOKEN` when present
  and explains itself when the push is refused. Merging by hand was never
  affected: `git fetch upstream && git merge upstream/main`.

## 1.1.0 — 2026-08-17

An update path. Until now a fork carried a permanent diff against upstream and
had no way to tell whether its schema matched its code.

**Action required, once.** Your monitors move out of this repository's history
and into your fork's:

```sh
git fetch upstream && git merge upstream/main
# `git status` now shows status.yaml as untracked. It is yours — commit it.
git add status.yaml && git commit -m "Keep my monitors"
```

If you deploy with Cloudflare Workers Builds rather than Actions, set its
deploy command to `pnpm run deploy` so migrations are applied before the code
that needs them.

### Added

- `/health` returns JSON: the version, the newest migration, and whether it has
  been applied. It answers `503` when the database is behind, so pointing one
  monitor at your own `/health` turns a forgotten migration into an ordinary
  incident with an ordinary alert.
- The version appears in the page footer and in `/api/status`.
- `.github/workflows/upstream-sync.yml` opens a weekly PR bringing your fork up
  to date. Your CI runs on it before you merge.
- `.github/workflows/release.yml` publishes a GitHub Release from a `v*` tag,
  refusing a tag that disagrees with `package.json`.
- Dependabot, issue and PR templates, CONTRIBUTING, SECURITY and a code of
  conduct.

### Changed

- `status.yaml` is no longer tracked upstream. `status.example.yaml` is the
  template; the copy you edit is yours, so a merge from upstream can never
  conflict with your monitors. `pnpm dev`, `test`, `lint:config` and `deploy`
  create it on first run.
- `wrangler.jsonc` ships placeholders instead of one deployment's real domain
  and database id.
- `pnpm run deploy` applies migrations before deploying, rather than leaving
  them to be remembered.
- `/health` used to return `ok\n` as plain text. A check asserting the body
  contains `ok` still passes; one comparing the whole body exactly does not.

### Fixed

- The sync workflow reported success when it could not open the pull request,
  so a sync that never ran looked exactly like a sync with nothing to do. Only
  an already-open PR is treated as benign now; anything else fails the job with
  the real error. Note that "Allow GitHub Actions to create and approve pull
  requests" is enforced at the account level as well as the repository level,
  and the account setting wins.
- Pinned `nanoid` past GHSA-mwcw-c2x4-8c55 with a pnpm override. It arrives
  through vite and postcss, so it is dev-only and never reaches the deployed
  Worker, and dependabot cannot bump a transitive pnpm dependency by itself.

## 1.0.0 — 2026-08-07

First release. HTTP and heartbeat monitors, ntfy and webhook alerts, 90 days of
uptime bars, a JSON API and `/llms.txt`, all from one YAML file on Cloudflare
Workers and D1.
