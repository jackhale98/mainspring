# Mainspring

A static, offline-first web app for TaskJuggler plans. The real TaskJuggler 3.8.4 scheduler
runs in the browser on ruby.wasm, and the plan stays a plain `.tjp` text file under version
control.

Status: Phase 5 (work management) in progress. See `docs/BUILD_PLAN.md`
and `docs/phases/`.

## What the app does

- **Plans in this browser.** Every plan you open is kept in this browser and saved as you
  work. It is still there after a reload. Nobody else can see it.
- **A folder on your computer.** In Chrome and Edge on a computer, a plan can live in a folder. Save writes
  the changed files into it. Other browsers can open copies of files and export them.
- **GitHub.** Sign in with a token (or the GitHub app, where the build has a sign-in relay), pick a repository, branch and folder, and open a plan. Commit writes
  the changed files as one commit, after a schedule check, with a message written from the
  change. A commit made offline waits in a queue.
- **Sync and conflicts.** Changes from GitHub or another copy are merged text, file by file and
  task by task. A conflict opens a view where you choose what to keep. A merge that changes the
  schedule in a new way is held until you look at it.
- **Offline.** After one visit, the app opens and schedules without a connection. A service
  worker keeps the app and the scheduler on the device.
- **Install.** Install the app from Chrome or Edge, or add it to the Home Screen on iPhone and
  iPad.
- **Export.** Download a plan as `.tjp`, or as a `.zip` when it has more than one file. Copy the
  Gantt as an image, or export the tasks as CSV.
- **Reports.** Make TaskJuggler's own reports in the browser, or ready-made ones, and print them, save
  them as PDF or download them. A calendar file has the milestones or tasks as all-day events.

Where your plans live, in plain words, is in `docs/help/where-your-plans-live.md`.

Mainspring has no server that stores plans. Where GitHub sign-in is set up, a small relay passes
the sign-in calls and nothing else.

## Run locally / Preview

Needs Node.js 22 (see `.nvmrc`).

```sh
npm ci
npm run build:engine   # packs ruby.wasm and TaskJuggler into public/engine/
npm run dev
```

Then open <http://localhost:4321/app>.

To run the end-to-end specs on an iPhone 14 emulation (WebKit), install its browser once, then build
and run a spec (the preview serves `dist/`, so rebuild after a source change):

```sh
npm run setup:webkit   # WebKit into PLAYWRIGHT_BROWSERS_PATH, else .cache/pw-webkit; checks its system libraries
npx astro build        # MAINSPRING_DEV_PAGES=1 as well for the specs that open the dev pages
npm run test:e2e:iphone -- tests/e2e/gantt-undo.spec.ts
```

On Linux, if WebKit does not start for a missing system library, `setup:webkit` prints
`sudo npx playwright install-deps webkit`; `npm run setup:webkit -- --deps` runs it (it uses apt,
so it never runs unasked). Only `tests/e2e/lib/webkit-allowlist.ts` may skip a test
on WebKit; `node scripts/ci/webkit-skips.mjs` (run by the `check` job) fails on any other skip.

A public preview of `main` runs on GitHub Pages: <https://jackhale98.github.io/mainspring/>
(ADR-0006). It is built with `MAINSPRING_BASE=/mainspring/`; `npm run test:base-path` checks
that build locally.

## Test

Run the checks for what you changed before you push. CI runs the full suite.

```sh
npx vitest run           # unit and property tests
npm run test:golden      # schedule parity with the native TaskJuggler outputs; required before a merge
npm run test:base-path   # the build under /mainspring/
npm run test:e2e:iphone -- <spec>   # one end-to-end spec on the iPhone 14 emulation (see above)
```

The golden outputs are produced once by a developer script with native `tj3`. The app never
computes a schedule outside the browser engine, and no native Ruby runs at test time.

## License

Mainspring is licensed under the GNU General Public License, version 2 or (at your option) any
later version (`GPL-2.0-or-later`); see `LICENSE`. It bundles TaskJuggler
(`engine/tj/`), which is licensed under GPL version 2 only; see `engine/tj/COPYING`. TaskJuggler
is kept unmodified with its notices.

The interpreter, ruby.wasm, is built without OpenSSL, so the shipped engine has no
Apache-2.0-only code. Its notices are in `engine/ruby-wasm/release/NOTICE.txt`, and the build
publishes them as `/engine/NOTICES.txt`. The fonts' licences are at `/fonts/NOTICES.txt`.

The other third-party code in the built site is listed in `THIRD_PARTY_NOTICES.md`. Some of its
full licence texts are still to be added to the site's notices before a public release. That
file says which ones.
