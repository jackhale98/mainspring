# Phase 4 spike T12: the wasm code cache

Written 2026-12-01 by `engine-specialist` (T12; spec `docs/phases/phase-4.md` 9.3; ADR-0020 #4;
phase-0 gate deviation 2). The main session copies the result into the gate.

## Result: adopted (user, 2026-12-01)

Two of the three criteria hold. The first misses by about 2 points on a quiet desktop. The spike was
first left out on that rule (commit `12d44222` reverted it). The user then adopted it at the measured
23% ("Adopt it", 2026-12-01; the ADR-0020 amendment of that date). The adoption is in
"Adoption" below. **Chromium only** (the user, 2026-12-01, on review item L1): WebKit has no wasm
code cache, so Safari and every iOS browser keep the published engine (about 9.5 MB). See "Chromium
only" at the end.

| Criterion (9.3) | Measured | Verdict |
| --- | --- | --- |
| The repeat-visit first schedule of `gantt-200` gains at least 25% on desktop | **23.3%** on a quiet machine: 3,333 to 2,558 ms, medians of 14 interleaved runs each, over two sessions (24.1% and 22.9%). On a busy machine (load about 20) it gains 37.8% | **Not met**; accepted by the user at 23% |
| The boot long task disappears | No long task during the boot in 19 of 19 quiet visits; today's path had 1 to 3 in every visit (123 to 226 ms). In the trace, the main thread's longest task falls from 138 ms (3 ms of CPU: blocked) to 37 ms. On the busy machine 0 to 2 remain (up to 109 ms), against 5 to 12 (up to 467 ms) today | **Met** (quiet) |
| The extra storage is acceptable on Pixel 7 emulation | **+24 to 25 MB** (13.4 MB to 37.5 MB after the warm-up, 38.7 MB after three more visits), against a quota of 10.75 GB | **Met** |

To measure again (on the OpenSSL-free engine, a newer Chromium or a real phone), build and run
`scripts/wasm-cache-spike.mjs`. The timing tier also records the repeat visit on every run on `main`
(`engine-repeat-visit.spec.ts`).

## What changed since the spec was written

**Chromium 156 compiles wasm lazily.** `WebAssembly.compile` of the 30 MB `ruby.wasm` now returns in 42
to 70 ms on a quiet machine. Each function is compiled with Liftoff the first time it runs, on the engine worker's thread,
during the Ruby VM start and the `require` of TaskJuggler. Hot functions then tier up to TurboFan on
the renderer's thread pool.

So phase 0's "full compile on every visit" is now three costs:

- about 270 to 340 ms of lazy compiles on the worker;
- 2.6 to 3.8 s of top-tier work on the thread pool;
- about 130 ms of decoding and validation.

The boot long task (a main-thread task of 138 ms with 3 ms of CPU, so blocked, not busy) comes while
the top-tier jobs fill the thread pool. That is the pattern phase 0 found for the compile, with
raster waiting behind the jobs.

The code cache takes most of this away:

| Work in the boot (one traced quiet visit each) | Today (`gzip`) | With the code cache (`wasm`) |
| --- | --- | --- |
| Lazy compiles on the engine worker | 2,624 functions, 268 ms | 78 functions, 4 ms |
| Top-tier (TurboFan) units on the thread pool | 284 units, 3,496 ms | 93 units, 220 ms |
| Decoding and validation | 137 ms | 7 ms decoding, no validation; `wasm.Deserialize` 15 ms |
| Background baseline units | none | 10 units, 225 ms |
| The page's longest main-thread task | 138 ms (CPU 3 ms) | 37 ms (CPU 25 ms) |

What remains is the Ruby VM start, the `require`, the parse and the schedule. On a quiet 4-core
desktop most of the removed work ran on idle cores, so the wall-clock gain is smaller than the CPU
saved. On a busy machine or a slow phone, that work competes with the engine, and the gain grows.

## What the spike built (commit `decfac44`)

- **Service worker** (`sw.ts`, `precache.ts`).
  - The engine cache keeps `ruby.wasm` uncompressed, under the same URL (`ruby.<hash>.wasm.gz`), as
    `Content-Type: application/wasm`.
  - This holds at install and when a network fetch refills the entry. The gzip file is checked by
    SHA-256 first, as before.
  - The bundle and the docs stay as published.
- **Engine worker** (`manifest.ts` `loadWasmAsset`, `runtime.ts` `fetchWasm`, `worker.ts`).
  - The worker compiles an `application/wasm` response with `WebAssembly.compileStreaming`.
  - A tee of the same response (`clone()`, which keeps what the code cache keys on) is checked
    against the manifest's size and SHA-256.
  - The compiled module is used only once the check passes, and nothing is instantiated before it.
  - A failed check is an asset check failure, so the worker fetches the files again with
    `cache: 'reload'`, as before.
  - Any other response takes the old path: gunzip, check, `WebAssembly.compile`. That includes the
    first visit on Pages, which serves `.gz` as `application/gzip`, and gzip mislabelled as wasm.
  - The worker logs its boot timings to the console (`[engine] boot`), for the harness.
- **Tests.**
  - Unit tests: `manifest.test.ts`, 6 new (streamed module, bytes path, size and hash mismatch, a
    compile failure that is not a check failure, a download failure); `precache.test.ts`, 1 new.
  - The offline scenario now damages the cache entry twice: as broken gzip, and as wrong wasm served
    as `application/wasm`. After each damage it checks that the entry is refetched, verified and
    stored uncompressed again.

## Method

- **Machine.** The shared 4-vCPU sandbox (Intel Xeon at 2.3 GHz, no GPU), with other agent sessions on
  it. Its one-minute load was 14 to 21 for most of the session, then fell to 2 to 5 for about half an
  hour (14:14 to 14:30 UTC). The quiet numbers come from that window; each record carries its load.
- **Browsers.** Chromium 156.0.8078.4 (Playwright 1.64.1, headless). WebKit 27.2 (Playwright's WebKit
  2370, the iPhone 14 project's).
- **Build.** The production build (`npm run build`, root base, no dev pages) of the spike commit,
  served as GitHub Pages serves it (`scripts/serve-pages.mjs`: `.gz` files as `application/gzip`, no
  `Content-Encoding`), with the service worker on.
- **Two forms on one build.** One build, two browser profiles:
  - `gzip`: the published file in the engine cache, so the worker runs today's path exactly (gunzip,
    SHA-256, `WebAssembly.compile`);
  - `wasm`: the uncompressed `application/wasm` entry, so the worker runs the streamed path.
- **Visits.** Each profile gets one online visit (the service worker installs), then a warm-up repeat
  visit, in which Chromium writes the code cache. The measured repeat visits then alternate between
  the profiles in ABBA order. Each visit is a newly launched browser on its profile, so only what is
  on disk carries over (V8's in-process module cache cannot help).
- **"First schedule"** is the time from navigation to the status strip showing "Scheduled", the measure
  of P3 and B2 (`/app/?sample=gantt-200&mode=visual`).
- **Long tasks.** The page's long tasks (PerformanceObserver) are counted as the boot's when they start
  between the worker's `bootEngine` call and its `ready`. The page's own start-up task, which ends as
  the boot begins, is present in both forms and is not counted.
- **Variants.**
  - `--probe` changes text every frame, so every frame needs new raster, as phase 0's typing did.
  - `--trace` adds one traced visit per form, with V8's wasm events.
- **Storage.** `navigator.storage.estimate()`, the bytes of each cache and the profile's folders on
  disk, in a Pixel 7 emulated page, after the warm-up and again after the runs.
- **Harness.** `scripts/wasm-cache-spike.mjs` (kept). The records are in
  `docs/phases/evidence/phase4-t12/`. They were written by the harness as it stood at the spike, and a
  few field names differ from the trimmed version.

## Numbers

### Desktop, `gantt-200`, repeat visit: first schedule

| Session (record) | Load | Runs each | Today (`gzip`), median [min to max] | Code cache (`wasm`) | Gain |
| --- | --- | --- | --- | --- | --- |
| Quiet 1 (`gantt200-desktop-quiet-1.json`) | 2.3 to 4.9 | 6 | 3,333 [2,899 to 3,425] ms | 2,528 [2,352 to 2,911] ms | 24.1% |
| Quiet 2 (`gantt200-desktop-quiet-2.json`) | 1.9 to 2.5 | 8 | 3,319 [3,122 to 3,506] ms | 2,558 [2,485 to 2,917] ms | 22.9% |
| **Quiet, both sessions** | 1.9 to 4.9 | 14 | **3,333 [2,899 to 3,506] ms** | **2,558 [2,352 to 2,917] ms** | **23.3%** |
| Quiet, raster probe and trace (`gantt200-desktop-probe-traced.json`) | 1.7 to 2.2 | 5 | 3,259 [3,008 to 4,041] ms | 2,577 [2,463 to 2,751] ms | 20.9% |
| Busy (`gantt200-desktop-busy.json`) | 17.6 to 21.5 | 6 | 7,381 [6,161 to 8,670] ms | 4,594 [3,677 to 5,902] ms | 37.8% |

- **Gain per round.** The quiet rounds give 11 to 29% each, with a median of 23%.
- **The first visit after the warm-up** is among the slowest code-cache visits of each session (2,911
  and 2,818 ms): V8 adds to the cache as more code is optimised. The user's second visit, the first with
  the uncompressed entry, has no code cache at all. So the gain above is the steady state of a
  returning user, not of the second visit.

### Desktop, `gantt-200`: the boot, quiet, 19 visits each (both quiet sessions and the probe session)

| Median, ms | Assets | Compile | Instantiate (VM start) | Require | Boot total | Ready to first schedule |
| --- | --- | --- | --- | --- | --- | --- |
| Today (`gzip`) | 245 | 50 | 512 | 576 | **1,398** | 1,676 |
| Code cache (`wasm`) | 264 (streamed compile included) | 0 | 172 | 355 | **809** | 1,543 |

The boot is 42% shorter (54% on the busy machine: 3,379 to 1,550 ms). The schedule after it is about
130 ms shorter, most likely because it starts on cached optimised code.

### The boot long task

| Visits | Today (`gzip`): long tasks in the boot | Code cache (`wasm`) |
| --- | --- | --- |
| Quiet, 19 each (6 + 8 + 5 with the raster probe) | 1 to 3 in every visit; longest 123 to 226 ms | **0 in every visit** |
| Fedora, quiet, 5 each | 2 to 3 in every visit; longest 138 to 233 ms | **0 in every visit** |
| Busy, 6 each | 5 to 12 in every visit; longest 321 to 467 ms | 0 to 2; longest 109 ms |
| Traced (quiet, probe) | main thread's longest task 138 ms, CPU 3.1 ms | longest 37 ms, CPU 25 ms |

After the engine was ready, neither form had a long task before the first schedule on `gantt-200`. On
Fedora, one code-cache visit had one of 58 ms, in the page's handling of the result.

### Storage (Pixel 7 emulation, Chromium; `gantt200-pixel7-storage.json`)

| | Today (`gzip`) | Code cache (`wasm`) | Extra |
| --- | --- | --- | --- |
| `estimate().usage` after the warm-up | 13.41 MB | 37.49 MB | +24.1 MB |
| `estimate().usage` after 3 more visits | 13.41 MB | 38.66 MB | +25.3 MB |
| Engine cache, bytes of its 3 entries | 9.51 MB | 31.08 MB | +21.6 MB |
| CacheStorage on disk, after the visits | 13.36 MB | 38.61 MB | +25.3 MB (of which about 3.7 MB is the code cache, kept beside the entry) |
| Quota that `estimate()` reports | 10.75 GB | 10.77 GB | the extra is 0.2% of it |

- The HTTP cache (12.3 MB) is the same in both and outside the quota.
- Chrome evicts a whole origin under storage pressure, least recently used first. So the extra 25 MB
  does not change which origin goes.
- 9.4 expected an engine cache of about 40 MB. It measures 31 MB of entries plus about 4 MB of code
  cache.
- WebKit (iPhone 14): 12.19 MB to 33.77 MB (+21.6 MB, no code cache), of a quota of 1.05 GB.

### Fedora (`upstream-fedora-20`, 414 tasks), timings before and after

| Fedora | Today (`gzip`) | Code cache (`wasm`) | Change |
| --- | --- | --- | --- |
| Repeat visit, first schedule, desktop, quiet, 5 runs each (`fedora-desktop-quiet.json`) | 5,143 [4,764 to 5,330] ms | 3,903 [3,790 to 4,408] ms | −24.1% |
| Its boot | 1,743 ms | 875 ms | −50% |
| Golden parity, worker ms (dev page, no service worker), fresh page and client / shuffled | base `a6bc35db`, load 14 to 18: 5,543 / 8,440; the same code at load 2 to 3 (final tree, "Checks"): 3,035 / 1,978 | spike code, load 8 to 14: 2,807 / 2,150 | Not comparable: the load differs, and under `astro preview` the spike took the streamed path (below). The base's two runs show the load alone moving Fedora by a factor of 2 to 4 |

### WebKit (iPhone 14 project; `gantt200-iphone14-webkit.json`; load 10 to 17)

- **Both forms boot and schedule.** WebKit has no code cache, but the uncompressed entry is not
  worse.
  - First schedule: 27,630 [26,060 to 45,149] ms today, 26,303 [19,629 to 42,085] ms with the
    uncompressed entry (−4.8%).
  - Boot: 4,461 to 2,848 ms. With the uncompressed entry, the worker skips the JavaScript gunzip and
    WebKit compiles as it streams.
- **WebKit is slow here.** Its absolute times are slow in this sandbox (the WPE MiniBrowser under
  load). They are for comparing the two forms, not for any budget.

### The other T11 rules, with the uncompressed wasm in the cache (spike build)

- **`offline.spec.ts` and `pwa-update.spec.ts`, desktop:** 6 of 6 pass.
- **The same specs, iPhone 14:** 5 pass, and 1 skips (step 5, the allowlisted `webkit-sw`).
- **Tidy.** It keeps a build's entries while its tabs are open (review M1 and re-review B1 tests).
- **Refetch.** A damaged entry, either broken gzip or wrong wasm served as `application/wasm`, is
  refetched with `cache: 'reload'`, verified and stored uncompressed again.
- **Golden parity:** 34 of 34 plans match on the spike code.
  - `astro preview` serves `.wasm.gz` as `application/wasm` with `Content-Encoding: gzip`. So the dev
    page took the streamed path even without the service worker, and parity covered the streamed
    module.
  - On Pages, `.gz` is `application/gzip`, so a first visit there takes the old path.

## Checks when the spike was left out (the base `a6bc35db` plus the harness and this note)

| Check | Result |
| --- | --- |
| `npm run typecheck` (astro check, svelte-check, tsc) | 0 errors, 0 warnings |
| Prettier on the changed files | Clean |
| Unit tests of the spike commit (`manifest`, `precache`, `runtime`) | 86 of 86 pass (the final tree has no unit changes) |
| `npm run test:golden` (`GOLDEN_PORT=4851`) | 4 of 4 tests pass, so all 34 plans match. Fedora worker ms at load 2 to 3: 3,035 (fresh page and client), 1,978 (shuffled). The code is the base's, so against the 5,543 and 8,440 of the run before the spike, the difference is load |
| `node scripts/ci/licenses.mjs`, `node scripts/ci/no-ruby.mjs` | ok, ok |
| Build, `node scripts/js-sizes.mjs --serve` (`PORT=4852`) | Pass. Visual-first 341,861 of 350,000; Text-first 450,040 of 455,000; total 685,850 of 700,000 (unchanged: no app code changed) |
| `offline.spec.ts`, `pwa-update.spec.ts` (`E2E_PORT=4850`) | Desktop: 6 of 6 pass. iPhone 14: 5 pass, 1 skips (allowlisted `webkit-sw`) |

## Adoption (user, 2026-12-01)

The spike's code came back (`decfac44`, cherry-picked onto the branch after T14 part two), with these
additions.

**Service worker** (`sw.ts`, `precache.ts`):

- **Over the quota.** When the uncompressed write fails as over the quota (`isQuotaError`), the
  published file goes in instead. The worker then gunzips it as before: no code cache, but the app
  still opens offline.
- **A failed first install.** If even that does not fit, the first install fails, and the popover says
  "Not available offline yet" (review L5). That path is unchanged.
- **An engine cache from before T12.** T11 kept ruby.wasm as published. The next install puts it in
  again uncompressed, from its own checked bytes (`upgradable`). This is best effort: the entry as it
  is still boots the engine.
- **The recheck marker.** The worker's second fetch after a failed check is marked with `?recheck`
  (`RECHECK_PARAM`, `engine-url.ts`), no longer with `cache: 'reload'`.
  - Chromium gives every request of a worker `cache: 'reload'` while its cache is off: DevTools'
    "Disable cache", and Playwright's request routing (the network guard).
  - So in the Chromium e2e tests every engine fetch went to the network. The engine cache's
    cache-first path, and with it the streamed compile, was only ever exercised offline.
  - Engine assets are now cache-first whatever the request's cache mode. Only `?recheck` goes to the
    network.

**Tests:**

- **Unit:** `precache.test.ts` (`isWasmType`, `upgradable`, `isQuotaError`, and the route of
  `?recheck` against a bare `cache: 'reload'`); `engine-url.test.ts` (`engineAssetUrl`);
  `manifest.test.ts` (the streamed loader, from the spike).
- **The Pages first visit** (`offline-scenario.ts`, so also `tests/base-path/offline.spec.ts` under
  `/mainspring/`).
  - The site serves the engine as Pages does (`application/gzip`, no `Content-Encoding`). After the
    first visit, the engine cache holds ruby.wasm uncompressed, as `application/wasm`.
  - The next page's worker logs `streamed: true`.
  - A damaged entry (broken gzip, or wrong wasm served as `application/wasm`) is fetched again with
    `?recheck` and stored uncompressed again.
- **`offline.spec.ts`**, with a `sw.js` whose writes of ruby.wasm fail as over the quota (sw-rig
  `quotaServiceWorker`).
  - Over the quota for the uncompressed form only: the published file is kept, `offlineReady` holds,
    and the offline page boots by the old path.
  - Over the quota for every form: the popover says "Not available offline yet".
- **`pwa-update.spec.ts`.** An engine cache in T11's form is put in again uncompressed by the next
  build's install, and the reloaded page boots streamed.
- **`engine-repeat-visit.spec.ts`** (`@timing`, the timing tier):
  - the run: a first visit, a warm-up (the wait is for the origin's storage to grow by the code
    cache), then three repeat visits, the first traced on Chromium;
  - asserted on every project: every repeat boot streamed;
  - asserted on Chromium: the module came from the code cache (`wasm.Deserialize`);
  - asserted on desktop: no long task starts inside the boot;
  - recorded in `test-results/repeat-visit.json`. `scripts/ci/timing-check.mjs` judges it: the first
    schedule against the 4 s of P3, and the longest boot task against 50 ms. `ci.yml` uploads it.

### Evidence for the adoption (2026-12-01, load 9 to 25)

**The Pages first visit.**

- `npm run test:base-path` (under `/mainspring/`, served as Pages serves it) passes 3 of 3. The
  offline scenario's new checks are part of it:
  - after the first visit, the engine cache holds ruby.wasm as 30,635,497 bytes of `application/wasm`;
  - the next page's boot streamed.
- The same checks pass at the root base on desktop, Pixel 7 and iPhone 14 (`offline.spec.ts`).

**A real quota** (Chromium, `Storage.overrideQuotaForOrigin`; a probe, not committed):

| Quota | Engine cache after the first visit | Popover | Offline page |
| --- | --- | --- | --- |
| 60 MB | ruby.wasm as `application/wasm`, usage 34.0 MB | "Ready to work offline" | schedules |
| 20 MB | ruby.wasm as `application/gzip` (the fallback), usage 12.5 MB | "Ready to work offline" | schedules, by the gunzip path |
| 5 MB | no ruby.wasm; the install failed | "Not available offline yet; Mainspring tries again later" | not tried |

**`engine-repeat-visit.spec.ts`** (`test-results/repeat-visit.json`, kept as
`evidence/phase4-t12/repeat-visit-adoption.json`):

| Project | Load | Code cache (`wasm.Deserialize`) | Streamed | First schedule, ms | Boot, ms | Long tasks in the boot |
| --- | --- | --- | --- | --- | --- | --- |
| desktop | 9 to 10 | yes | 3 of 3 | 2,630, 3,007, 2,792 | 734, 1,052, 900 | none in 3 of 3 |
| Pixel 7 (recorded only) | 13 to 15 | yes | 3 of 3 | 7,024, 5,136, 4,949 | 1,694, 1,779, 1,644 | 1 to 2 per visit, 52 to 133 ms |
| iPhone 14 (WebKit) | 15 to 17 | no code cache | 3 of 3 | 31,387, 17,127, 19,010 | 4,060, 2,711, 2,579 | no Long Tasks API |

- **Pixel 7.** The run had long tasks at load 13 to 15, which is why the assertion is on desktop only.
- **Desktop under load.** A later desktop rerun at load 27 failed the desktop assertion: three runs had
  one to three long tasks of 67 to 163 ms starting inside the boot, still with the code cache and the
  streamed compile. On a busy machine the page's own start-up runs late enough to fall inside the
  boot. That is why the assertion is in the timing tier, whose job waits for load 2.5 (PERF_MAX_LOAD).

**The `?recheck` marker.** Before it, a Chromium e2e page's engine worker sent every request with
`cache: 'reload'` (a debug service worker logged it). That held for a new navigation as well as a
reload, because Playwright's routing turns Chromium's cache off. WebKit sent the worker's own modes
(`default`, `no-cache`). Since the marker, the update test boots streamed online on all three projects.

### Checks for the adoption (the branch after the merge of `b0f07ea0`)

| Check | Result |
| --- | --- |
| `npm run typecheck` (astro check, svelte-check, tsc) | 0 errors, 0 warnings |
| `npm run format:check` | Clean |
| Touched unit tests (`src/pwa`, `src/engine` manifest, engine-url and runtime, `src/lib/app`, `tests/scripts/timing-check`, `tests/scripts/astro-sw`) | 186 of 186 pass |
| `npm run test:golden` (`GOLDEN_PORT=4851`, load 15) | 4 of 4 tests pass, so all 34 plans match. Fedora worker ms: 8,192 (fresh page and client), 1,886 (shuffled); `gantt-200` 1,145 |
| `node scripts/ci/licenses.mjs`, `node scripts/ci/no-ruby.mjs` | ok, ok. The tests name the asset by its role (`INTERP`), as `astro-sw.test.ts` does: the bare word is banned under `tests/` |
| Build, `node scripts/js-sizes.mjs --serve` (`PORT=4852`) | Pass. Visual-first 343,185 of 350,000; Text-first 451,381 of 455,000; total 698,602 of 720,000; `sw.js` 6,435 gzip |
| `offline.spec.ts` and `pwa-update.spec.ts` (`E2E_PORT=4850`) | Desktop 9 of 9 and Pixel 7 9 of 9 pass. iPhone 14: 8 pass and 1 skips (the allowlisted `webkit-sw`) |
| `npm run test:base-path` (`BASE_PATH_PORT=4854`) | 3 of 3 pass |
| `engine-repeat-visit.spec.ts` (`@timing`) | Pixel 7 and iPhone 14 pass. Desktop failed its long-task signal at load 27 (above). On the final code with `PERF_MAX_LOAD=5` (load 4.3 to 4.9) it passes: code cache, streamed, no long task in the boot; first schedule 2,439, 2,418 and 2,555 ms; boot 762, 721 and 752 ms (`evidence/phase4-t12/repeat-visit-desktop-final.json`) |
| `fixed-waits`, `webkit-skips`, `shard-plan check` | ok (no fixed wait in the new spec) |

## Chromium only (the user, 2026-12-01, T12 review L1)

The review's L1 noted that WebKit pays the extra 21 MB for nothing, because it has no wasm code cache.
The user decided: store ruby.wasm uncompressed on Chromium only. Safari and WebKit keep the compressed
engine, about 9.5 MB instead of about 31 MB.

**How the service worker decides** (`src/pwa/precache.ts` `hasWasmCodeCache`, a pure function with
unit tests). The code cache cannot be detected as a feature: `compileStreaming` exists in WebKit too,
and nothing reports whether a compile was cached. So the engine is identified instead:

- **Client Hints first.** `navigator.userAgentData` exists only in Chromium, in pages and in workers.
  Its brands name "Chromium" in Chrome, Edge, Opera, Samsung Internet and Brave, and a page cannot
  change them.
- **Otherwise the user agent string.** It must have `Chrome/<n>` (`HeadlessChrome/` included), but:
  - never on iOS, where every browser is WebKit (`iPhone`, `iPad`, `iPod`, `CriOS`, `FxiOS`, `EdgiOS`;
    an iPad that asks for desktop sites says `Macintosh` without `Chrome/`);
  - never the old EdgeHTML Edge (`Edge/`).
- **Firefox** has neither marker and keeps the published file, like WebKit.
- **A wrong answer is cheap.** It costs only the code cache, or only the larger entry. The worker boots
  from either form.

**Other forms in the cache** (`convertTo`). An entry in the other form is put in again at the next
install, best effort:

- in Chromium, T11's published file is converted from its own checked bytes;
- in WebKit, a T12 build's uncompressed copy goes back to the published file, fetched again
  (`default`, then `reload`) and checked. Offline, the entry stays as it is until a later install.

**Tests:**

- **Unit:** `precache.test.ts`. `hasWasmCodeCache` covers Chrome on Windows and Mac, HeadlessChrome,
  Android Chrome, Samsung Internet, Edge and Opera (yes). It also covers Safari on Mac and iPhone,
  Chrome, Firefox and Edge on iOS, the iPad desktop string, Firefox desktop and Android, EdgeHTML and
  Playwright's WPE WebKit (no). The brands are checked before the string. `storesUncompressed` and
  `convertTo` are tested both ways.
- **The offline scenario** expects each browser's form:
  - Chromium: `application/wasm` of 30,635,497 bytes, and boots that streamed;
  - WebKit: `application/gzip` of 9,058,728 bytes, and boots that are not streamed (the bytes path);
  - the same holds after a damaged entry is fetched again.
- **`pwa-update.spec.ts`** puts the other form in the cache: the published file in Chromium, an
  uncompressed copy in WebKit. It checks that the next build's install converts it, and that the
  reloaded page boots streamed exactly in Chromium.
- **`engine-repeat-visit.spec.ts`** expects the published file and boots that are not streamed on
  WebKit.

Results: see "Checks for Chromium only" below.

### Checks for Chromium only (branch from `7035a915`, load 2 to 16)

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run format:check` | 0 errors, 0 warnings; clean |
| Touched unit tests (`src/pwa`, `src/engine` manifest, engine-url and docs-asset, `src/lib/app`, `tests/scripts/timing-check`, `tests/scripts/astro-sw`) | 172 of 172 pass |
| `offline.spec.ts` and `pwa-update.spec.ts` (`E2E_PORT=4850`) | Desktop 9 of 9 and Pixel 7 9 of 9 pass. iPhone 14: 8 pass and 1 skips (`webkit-sw`). This includes WebKit holding `application/gzip`, booting by the bytes path, and turning an uncompressed copy back into the published file |
| `engine-repeat-visit.spec.ts` | Desktop (`PERF_MAX_LOAD=5`, load 4.5 to 4.7) passes: code cache, streamed, no long task in the boot; first schedule 2,342, 3,103 and 2,527 ms. iPhone 14 passes: published file, not streamed; first schedule 18.6 to 25.2 s |
| `npm run test:base-path` (`BASE_PATH_PORT=4854`) | 3 of 3 pass |
| `npm run test:golden` (`GOLDEN_PORT=4851`, load 16) | 4 of 4 tests pass, so all 34 plans match. Fedora worker ms: 2,660 (fresh), 2,205 (shuffled) |
| Build, `node scripts/js-sizes.mjs --serve` (`PORT=4852`) | Pass. Visual-first 343,195 of 350,000; Text-first 451,411 of 455,000; total 700,058 of 720,000; `sw.js` 6,665 gzip |
| `licenses`, `no-ruby`, `webkit-skips` | ok, ok, ok |

