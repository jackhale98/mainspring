# Third-party notices

Mainspring is licensed under GPL-2.0-or-later (ADR-0001). This file lists the third-party code
that ships in the built site and how its license relates to the GPL version 2. The engine build
(`engine/build-bundle.mjs`) also publishes `/engine/NOTICES.txt` next to the engine assets, with
the full license texts of everything below.

## Shipped in the engine

| Component                                    | Version                                                                                                                                                                   | Ships in                                                                                         | License                                         | GPL-2.0 compatible                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------ |
| TaskJuggler                                  | 3.8.4, commit `3b36c79`                                                                                                                                                   | `tj-bundle.*.json.gz` (`/tj/lib`, license at `/tj/COPYING`), keyword docs in `tj-docs.*.json.gz` | GPL-2.0-only                                    | Yes (the combined engine is distributed under GPL-2.0) |
| ruby.wasm interpreter, built without OpenSSL | `2.10.1-no-openssl`: ruby.wasm 2.10.1's packager and `full` profile minus the `openssl` extension, built by `engine/ruby-wasm/` and pinned in `engine/ruby-wasm/release/` | `ruby.*.wasm.gz`                                                                                 | MIT (ruby.wasm, the js gem)                     | Yes                                                    |
| CRuby (inside that binary)                   | 3.4.1                                                                                                                                                                     | `ruby.*.wasm.gz`                                                                                 | Ruby license or BSD-2-Clause (Ruby's `COPYING`) | Yes, taken under BSD-2-Clause                          |
| `@ruby/wasm-wasi` (JS glue)                  | 2.10.1                                                                                                                                                                    | engine worker script                                                                             | MIT                                             | Yes                                                    |
| `@bjorn3/browser_wasi_shim`                  | 0.4.2                                                                                                                                                                     | engine worker script                                                                             | MIT OR Apache-2.0                               | Yes, used under MIT                                    |

`@ruby/wasm-wasi` depends on `tslib` (0BSD), but only its `browser.script` entry imports it; the
engine worker does not, so `tslib` is not in the built site.

The interpreter links or packs the parts below. `engine/ruby-wasm/release/pin.json` lists them with
their SPDX licences, and `scripts/ci/licenses.mjs` checks each one. Their notices and license texts
are in `engine/ruby-wasm/release/NOTICE.txt`, which the engine build copies into
`/engine/NOTICES.txt`. Each licence was checked against the source the recipe pins
(`engine/ruby-wasm/README.md`, section 4).

| Part                                                                                                                          | Version                       | License                                                                                                                                              | GPL-2.0 compatible                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| CRuby's own parts under other terms (Ruby's `LEGAL`: Onigmo, ccan, coroutine, dtoa, MT19937, the Bison skeleton in `parse.c`) | 3.4.1                         | BSD-2-Clause, BSD-3-Clause, MIT, CC0, public domain; `parse.c` under the GPL with the Bison exception, redistributed under the Ruby license          | Yes                                                                                                  |
| Gems packed with the standard library and in `/bundle` (Ruby's default and bundled gems, js 2.10.1, logger 1.7.0)             | Ruby 3.4.1's                  | MIT, BSD-2-Clause, BSD-3-Clause, Ruby OR BSD-2-Clause; test-unit's `diff.rb` also Python-2.0 (checked per gem by `engine/ruby-wasm/gem-licenses.rb`) | Yes                                                                                                  |
| LibYAML                                                                                                                       | 0.2.5                         | MIT                                                                                                                                                  | Yes                                                                                                  |
| zlib                                                                                                                          | 1.3.1                         | Zlib                                                                                                                                                 | Yes                                                                                                  |
| wasi-libc (wasi-sdk 22.0)                                                                                                     | `9e8c54231924`                | Apache-2.0 WITH LLVM-exception, Apache-2.0 or MIT; musl parts MIT, cloudlibc BSD-2-Clause, dlmalloc CC0                                              | Yes, taken under MIT                                                                                 |
| compiler-rt builtins (wasi-sdk 22.0)                                                                                          | LLVM 18.1.2                   | Apache-2.0 WITH LLVM-exception; code from before LLVM's relicensing also NCSA or MIT                                                                 | Yes: the LLVM exception waives the terms that conflict with GPL-2.0 (ADR-0001, amendment 2026-11-23) |
| wasi-vfs (packs the Ruby standard library)                                                                                    | 0.6.2                         | Apache-2.0 WITH LLVM-exception                                                                                                                       | Yes, as above                                                                                        |
| Rust standard library inside wasi-vfs (`core`, `alloc`, `std`)                                                                | rustc 1.92.0                  | MIT OR Apache-2.0                                                                                                                                    | Yes, taken under MIT                                                                                 |
| `compiler_builtins` inside wasi-vfs (with its libm port)                                                                      | 0.1.160                       | MIT AND Apache-2.0 WITH LLVM-exception AND (MIT OR Apache-2.0)                                                                                       | Yes                                                                                                  |
| `hashbrown` inside wasi-vfs                                                                                                   | 0.15.5                        | MIT OR Apache-2.0                                                                                                                                    | Yes, taken under MIT                                                                                 |
| `wasi` crate inside wasi-vfs                                                                                                  | 0.11.1+wasi-snapshot-preview1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT                                                                                                  | Yes, taken under MIT                                                                                 |

There is no OpenSSL in the shipped engine (phase-4 T13, ADR-0001 amendment of 2026-12-02). The
stock binaries of `@ruby/3.4-wasm-wasi` 2.10.1 link OpenSSL 3.2.0 (Apache-2.0, not compatible with
GPL version 2). That package is now a development dependency, used only to compare against and to
test the check: `engine/ruby-wasm/check-binary.mjs` finds every OpenSSL marker in it and none in the
pinned binary (`tests/scripts/ruby-wasm-release.test.ts` runs it on the bytes that ship), and
`scripts/ci/engine-release.mjs` refuses to deploy an engine on any interpreter but the pinned one.

## Shipped as fonts

The app self-hosts three fonts (Inter and JetBrains Mono as variable fonts, Instrument Serif in one weight, regular and italic; Latin subset, `dist/_astro/*.woff2`), under ADR-0005.
Fonts are data files that the page loads; they are not linked into Mainspring's code, so the
combination stays GPL-2.0. Their license texts ship at `/fonts/NOTICES.txt`
(`public/fonts/NOTICES.txt`; `tests/ci/fonts.test.ts` checks it against the packages).

| Component                                             | Version | Use                            | License                               |
| ----------------------------------------------------- | ------- | ------------------------------ | ------------------------------------- |
| Inter, `@fontsource-variable/inter`                   | 5.3.0   | UI text                        | SIL Open Font License 1.1 (`OFL-1.1`) |
| JetBrains Mono, `@fontsource-variable/jetbrains-mono` | 5.3.0   | Source text and ids            | SIL Open Font License 1.1 (`OFL-1.1`) |
| Instrument Serif, `@fontsource/instrument-serif`      | 5.3.0   | Wordmark, titles, Gantt header | SIL Open Font License 1.1 (`OFL-1.1`) |

`scripts/ci/licenses.mjs` accepts `OFL-1.1` only for these three named packages (`FONT_PACKAGES`).

## Shipped as icons

The interface icons (`src/lib/icons.ts`, drawn by `src/components/Icon.svelte`) are inline SVG path
data that follows glyphs of Lucide (<https://lucide.dev>). Lucide is ISC licensed; the package is
not a dependency, only the path data is copied, so the notice below ships with it. ISC is
compatible with GPL-2.0-or-later (ADR-0001).

> ISC License. Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of
> Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.
> Permission to use, copy, modify, and/or distribute this software for any purpose with or without
> fee is hereby granted, provided that the above copyright notice and this permission notice appear
> in all copies.

## Shipped in the page scripts

The site's own scripts in `dist/_astro/` are bundled by Vite. Checked on a build with
`MAINSPRING_DEV_PAGES=1`, the only third-party code in them besides the engine worker (above) is
the Svelte client runtime (`svelte` 5.57.2, MIT, in `client.svelte.*.js`), which GPL-2.0 permits.
Astro 7.4.1 (MIT) adds no runtime of its own: the built pages contain no `astro-island` hydration
script. The Svelte license text is not yet reproduced in the built site; add it to `/engine/NOTICES.txt`
or a site-level notices file before a public release.

`fflate` 0.8.2 (MIT, Copyright (c) 2023 Arjun Barrett), pinned exactly, writes the `.zip` of a
plan's files (phase-4.md 7.2, T5). Only its zip writer is bundled, in the lazily loaded
`export-files.*.js` chunk that Export fetches. Its license text goes into the site-level notices
with the others before a public release.

## Editor packages (from Phase 1)

Phase 1's text mode bundles CodeMirror 6 and Lezer into the page scripts. All of them are MIT
(checked in each package's `package.json` and `LICENSE`), which GPL-2.0 permits. Their license
texts must also go into the site-level notices before a public release.

| Package                    | Version | License |
| -------------------------- | ------- | ------- |
| `@codemirror/state`        | 6.7.6   | MIT     |
| `@codemirror/view`         | 6.43.15 | MIT     |
| `@codemirror/language`     | 6.13.1  | MIT     |
| `@codemirror/autocomplete` | 6.20.4  | MIT     |
| `@codemirror/lint`         | 6.9.7   | MIT     |
| `@codemirror/commands`     | 6.11.1  | MIT     |
| `@codemirror/search`       | 6.7.2   | MIT     |
| `@codemirror/streamparser` | 6.0.0   | MIT     |
| `@lezer/common`            | 1.5.3   | MIT     |
| `@lezer/lr`                | 1.4.11  | MIT     |
| `@lezer/highlight`         | 1.2.5   | MIT     |
| `style-mod`                | 4.1.4   | MIT     |
| `w3c-keyname`              | 2.2.8   | MIT     |
| `crelt`                    | 1.0.7   | MIT     |

`@codemirror/streamparser`, `style-mod`, `w3c-keyname` and `crelt` come in as dependencies of
the packages above. `@lezer/generator` (MIT) is a development dependency: it generates the
parser tables at build time and does not ship.

## Merge (from Phase 4)

The three-way merge (`src/lib/sync/merge.ts`, `src/lib/tjp/merge/`, phase-4.md 6.4) uses
`node-diff3` 3.2.1 (MIT, checked in its `package.json` and `LICENSE`; no dependencies of its own),
which GPL-2.0 permits. It loads lazily with the sync code, never in a first load. Its license text
must also go into the site-level notices before a public release.

## Sample plans (from Phase 1)

Text mode bundles four sample workspaces (`src/lib/workspace/samples.ts`), loaded on demand. Two
are Mainspring's own golden plans. The other two are TaskJuggler's examples, shipped unmodified
with their notices in the file text:

| Sample               | Files                                                  | Authors                              | License                                   | GPL-2.0 compatible |
| -------------------- | ------------------------------------------------------ | ------------------------------------ | ----------------------------------------- | ------------------ |
| TaskJuggler tutorial | `engine/tj/examples/Tutorial/tutorial.tjp`             | the TaskJuggler authors              | GPL-2.0-only (part of TaskJuggler 3.8.4)  | Yes                |
| Fedora 20 schedule   | `engine/tj/examples/Fedora-20/f-20.tjp`, `reports.tji` | John Poelstra, Robyn Bergeron (2011) | MIT (Expat), notice in each file's header | Yes                |

## License check in CI

`node scripts/ci/licenses.mjs` (CI `check` job) walks the production dependency tree in
`package-lock.json` and fails on any license that is not GPL-2.0 compatible. Packages that run
only in Node at build time (`sharp`, `lightningcss`, `typescript`, `aria-query`,
`axobject-query`) are listed in the script with the reason each never reaches `dist/`. It also
checks the parts of the engine's interpreter listed in `engine/ruby-wasm/release/pin.json` by the
same rules. It has no exception list: the OpenSSL exception it used to report went with the stock
binary (T13).

## Development only

Packages in `devDependencies` (Astro check, Playwright, Prettier, Vitest and others) and the
native recording gems in `engine/golden/Gemfile.lock` are not part of the built site. Among them is
`@ruby/3.4-wasm-wasi` 2.10.1 (MIT, with OpenSSL 3.2.0 linked into its binaries): it is kept to compare
the pinned interpreter with and to test `check-binary.mjs`, and it never ships.

The tools that build the interpreter (`engine/ruby-wasm/`: ruby_wasm 2.10.1, MIT; binaryen 108,
Apache-2.0; LLVM 18.1.2; a host Ruby) do not ship either. Only their output does, the binary above.

`tests/fakes/github/openapi-subset.json` is a subset of GitHub's REST API description
(github/rest-api-description, MIT), taken from the npm package `@octokit/openapi` (MIT, Octokit
contributors) by `scripts/dev/refresh-github-openapi.mjs`. It is read only by the drift unit test
(`tests/fakes/github/openapi-drift.test.ts`), is not imported by `src/`, and is not in `dist/`.
