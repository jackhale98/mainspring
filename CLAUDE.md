# Mainspring: rules for Claude Code

Mainspring is a static, offline-first PWA for TaskJuggler plans. The real TaskJuggler 3.8.4
scheduler runs in the browser on ruby.wasm, inside a Web Worker. The `.tjp`/`.tji` text is the
only source of truth.

## Before any work

- Read `docs/BUILD_PLAN.md` and the current phase spec `docs/phases/phase-N.md`.
- Work only on tasks in the current phase spec. Anything outside it needs an ADR in
  `docs/decisions/` that the user has approved.
- Stop at each phase gate: record the evidence in `docs/phases/phase-N-gate.md` and wait for
  the user's approval before starting the next phase.

## Hard rules

- Text is the source of truth. Views never change the schedule directly; every edit goes
  through the `src/lib/tjp` edit API and becomes a minimal text patch.
- Never modify `engine/tj/` (upstream TaskJuggler at commit `3b36c79`). Change behaviour with
  patches in `engine/bridge/` instead.
- Golden parity (`npm run test:golden`) must pass before any merge.
- No schedule is ever computed outside the browser engine at runtime. Native `tj3` runs only in
  the developer script that produces the golden outputs.
- Mobile counts: every UI change ships with a phone-emulation screenshot.
- Licensing: Mainspring is GPL-2.0-or-later (ADR-0001). TaskJuggler in `engine/tj/` is
  GPL-2.0-only; keep it unmodified with its notices. Runtime dependencies must be GPL v2
  compatible (no Apache-2.0-only or GPL v3 code in the shipped bundle).

## Conventions

- TypeScript strict; no `any` in `src/lib`.
- Every module in `src/lib` has unit tests beside it.
- No file over 400 lines without a reason in its header.
- User-facing copy lives in `src/lib/strings*.ts`: `strings.ts` for what the first load shows, and one
  strings module per lazily loaded view, so a view's copy loads with it (user, 2026-11-17).
- Commits follow Conventional Commits.
- Dates in views are plain integers (minutes since project start); use `Intl` for display only.

## Delegation

Delegate by the agent table in `docs/BUILD_PLAN.md` ("Claude Code execution plan"). Do not do
Haiku-sized work (fixtures, test runs, log triage, docs formatting) in the main session.

| Agent | Use it for |
| --- | --- |
| `architect` | Phase specs, interfaces, ADRs. Read-only: it returns the text and the main session saves it unchanged |
| `engine-specialist` | `engine/`, `src/engine/`, golden parity, fast-path spike |
| `grammar-specialist` | Lezer TJP grammar, symbol index, edit API, merge hints |
| `ui-builder` | Svelte components, canvas views, gestures, layouts, design tokens |
| `test-writer` | Unit, property and Playwright tests from acceptance criteria |
| `perf-a11y-auditor` | Performance budgets, axe, Lighthouse |
| `reviewer` | Read-only review of every branch before merge |
| `fixture-maker` | Synthetic golden plans, native `tj3` output script, sample data |
| `test-runner` | Run suites, return only a failure summary |
| `docs-writer` | Help pages, README, changelog, ADR formatting |

## Working loop for each phase

1. `architect` writes `docs/phases/phase-N.md`; the user approves it.
2. The main session splits tasks and runs independent ones in parallel subagents, each in its
   own worktree.
3. `test-writer` writes tests from the acceptance criteria before or alongside the code.
4. `test-runner` runs suites; failures go back to the owning agent.
5. `reviewer` reviews each branch; merge only after a clean review.
6. Record the gate evidence (test output, desktop and phone screenshots, timings) in
   `docs/phases/phase-N-gate.md` and stop for approval.

## Process rules (user, 2026-11-13)

Goal: develop fast and interactively, stay thorough, and never write code that has to be thrown
away because work was split or delegated too early. These rules refine the loop above.

- **Two or three parallel tracks at most.** Never run tasks in parallel when one consumes an
  interface the other is still defining. Settle the interface first (types and a short contract,
  merged), then build its consumers.
- **Sequence over speculation.** Do not build against a guessed or stubbed version of unmerged
  work when waiting a step would avoid rework. Merge in dependency order.
- **Independent review where it pays:** engine, bridge, edit API, and anything checkable against
  native TaskJuggler get a `reviewer` pass with native or engine reproduction. UI work: the main
  session checks behaviour and screenshots during the work, and one review runs before merge, not
  one per fix round.
- **Small fixes in the main session.** A fix of a few lines is made directly, with its test, rather
  than sent back through a fix round and re-review.
- **Strong models for judgment.** Design, engine, edit API, reviews and test design use the
  strongest model. Lighter models only for mechanical work (test runs, fixtures from a clear
  recipe, docs formatting).
- **Agents verify end to end.** An agent's report must include evidence that its change works in
  the real app or engine (a run, a screenshot, a trace), not only unit tests.
- **CI is the full gate.** Before pushing, run the checks for what changed: typecheck, format, the
  touched unit tests and the touched e2e specs. Then push and let CI run the full sharded suite.
  Do not repeat the whole e2e suite locally. Nothing reaches `main` until CI is green. Batch
  pushes, because a new push cancels the run in progress.
- **Proportionate tests.** Test behaviour and correctness, not marketing copy or wording. The existing
  landing-copy test stays, but it is the exception, not the pattern.
- **Interactive checkpoints.** Show the user visible progress early (screenshots, the Pages
  preview) and ask before large design or scope turns.

## Current status

- Phase 0 approved 2026-11-11 (`docs/phases/phase-0-gate.md`).
- Phase 1 approved 2026-11-12 (`docs/phases/phase-1-gate.md`). Phase 2 gate evidence recorded
  2026-11-14 (`docs/phases/phase-2-gate.md`; ADR-0007, ADR-0008, ADR-0010). Phase 3 approved
  2026-11-23 (`docs/phases/phase-3-gate.md`; spec `docs/phases/phase-3.md`; ADR-0013, ADR-0014,
  ADR-0016). Phase 4 approved 2026-12-22 (`docs/phases/phase-4-gate.md`; spec `docs/phases/phase-4.md`; staging is the
  GitHub Pages site for now, section 20). Phase 5 in progress (`docs/phases/phase-5.md`, every section 15 recommendation
  agreed 2026-12-22): one gate at its end, and each release goes live by itself; release 1 is the board and My work
  (ADR-0022). Priority (user, 2026-11-16): the workload work (T7, T9 and what follows) comes
  first; new polish requests go on the list and wait unless they are bugs. Goldens were
  re-recorded on Ruby 3.4.1 on 2026-12-22 with the user's approval (ADR-0003 #5): no longer provisional.
- UI hardening pass approved (user, 2026-11-18; ADR-0016): runs at the end of Phase 3 before the gate,
  ahead of open workload items; adds T25 (shared UI primitives). Frame-rate and full-speed animation
  checks are a non-blocking timing tier; every e2e spec runs on iPhone 14 except an allowlist.
- The user approved moving into Phase 3 as soon as Phase 2 is done (2026-11-13). Record the gate
  evidence in `docs/phases/phase-2-gate.md` as usual, then start Phase 3 without waiting. Show the
  user the Phase 3 spec when it is written. Polish (`docs/phases/phase-2-polish.md`) runs in
  parallel with Phase 2 (user, 2026-11-13); item 8 (phone layout) waits for T17's bottom sheet.
- Public preview on GitHub Pages from `main` (ADR-0006). The OpenSSL issue in ADR-0001 is resolved by
  T13 (the pinned OpenSSL-free ruby.wasm, 2026-12-02). What still blocks a real release: the CSP, the
  secret scan, and the GitHub App (ADR-0020 #9).
- `poc/` is the frozen proof of concept; see `poc/INVENTORY.md`. Never edit it.
