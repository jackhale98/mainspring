# OpenSSL-free ruby.wasm (phase 4, T13)

Status: shipping (T13 finish, 2026-12-02). The app's engine is built on the binary pinned in
`release/`, which the ruby-wasm.yml workflow built from this recipe (run 45285093072 on `main`,
commit `228ba72c`). `npm run build:engine` takes it from there, checks its SHA-256, and copies its
`NOTICE.txt` into the engine's notices. Section 3, wave 3, has the switch and its measurements;
section 6 says how to update the pin.

Why: the shipped interpreter links OpenSSL 3.2.0, which is Apache-2.0 and not compatible with
GPL-2.0 (ADR-0001, `THIRD_PARTY_NOTICES.md`). Phase 4's release checklist needs a ruby.wasm without
it, golden parity on it, and `scripts/ci/licenses.mjs` with no embedded exception (spec 16.3, 18.13).

## 1. What links OpenSSL today

- **The binary.** `dist/ruby+stdlib.wasm` of `@ruby/3.4-wasm-wasi` 2.10.1: CRuby 3.4.1, built by
  the ruby_wasm 2.10.1 packager with its `full` profile, the static (non-component) flavour, the
  stdlib and `/bundle` packed by wasi-vfs. Its producers section names clang 18.1.2 (wasi-sdk 22,
  the SDK ruby_wasm pins for Ruby 3.4) and rustc 1.92 (wasi-vfs).
- **Through which extension.** Only `openssl`, the last entry of the profile's extension list. It
  is linked statically (registered as `openssl.so`) and pulls in libssl and libcrypto of OpenSSL
  3.2.0. The other candidates do not link it in Ruby 3.4.1:
  - `digest` and `digest/{md5,sha1,sha2,rmd160}` build Ruby's own implementations
    (`ext/digest/digest_conf.rb` uses CommonCrypto on macOS, never OpenSSL);
  - `securerandom` uses `Random.urandom` and requires `openssl` only if that raises
    (`lib/securerandom.rb`), and WASI has `random_get`;
  - `net/https` is Ruby code that requires `openssl` when used; nothing in the engine uses it.
- **How much.** `check-binary.mjs --compare` against the stock debug binary: the OpenSSL-free build
  lacks 8,450 functions.
  - 1,761 are the extension (`ossl_*`, `Init_ossl*`; 1.0 MB of code).
  - 6,594 are almost all libcrypto and libssl (3.0 MB). A few are libc internals that differ
    between wasi-sdk 22 and Ubuntu's wasi-libc. For the same reason the local build has 22
    functions the stock one lacks: libm internals and compiler-rt's 128-bit division.
  - 95 are wasi-vfs (59 KB). They are absent only because the local build below has no wasi-vfs.
- **Is it reachable?** No.
  - Statically: the only `require` in TaskJuggler 3.8.4, the bridge and the stubs that touches
    the list above is `digest/md5` in `SheetReceiver.rb`, the mail-based time-sheet receiver,
    which the engine never loads. Digest does not use OpenSSL anyway.
  - At run time: `run-engine.mjs` on the current engine runs syntax docs, tokens, all 72 golden
    plans, the 71 time-zone cases and a `retain` run, then reads `$LOADED_FEATURES`. That gives
    236 features, 14 native (`enumerator fiber rational complex encdb transdb monitor parser
    generator date_core stringio strscan zlib js`), none naming openssl, digest or
    securerandom; `OpenSSL`, `Digest` and `SecureRandom` are undefined. Only then does it
    `require "openssl"`, which loads ("OpenSSL 3.2.0 23 Nov 2023"). So the code is present and
    loadable but never reached.

## 2. The recipe

| File | What it is |
| --- | --- |
| `build.sh` | Fetches every input in `inputs.json`, checks its SHA-256, sets up the toolchain, installs the gems offline, runs `build.rb`, strips the result, runs `check-binary.mjs` and writes `out/provenance.json` (inputs, outputs, host tool versions). It refuses to start while an input it uses has no pin. A failed or partial download never becomes the cached file, and a cached file that does not match its pin is deleted |
| `build.rb` | Drives ruby_wasm 2.10.1's own packager (the code that built the stock binary) with four changes only: the extension list is the `3.4` full profile minus `openssl`; the OpenSSL library is neither fetched nor built; sources come from the checked files; two kinds of non-runtime files are not packed (the host-side build logs of gem extensions, and rdoc's HTML generator templates). It checks that ruby_wasm's `3.4` alias still names the pinned Ruby tarball, applies no patches and lists `openssl`, so a gem bump cannot change the build silently. Guards raise if ruby_wasm would fetch wasi-sdk, binaryen, wasi-vfs or OpenSSL itself, or run any other download (curl of a non-`file://` URL, git, wget, Ruby's `tool/downloader.rb`) |
| `inputs.json` | Every input with its URL, SHA-256 and licence |
| `Gemfile`, `Gemfile.lock` | ruby_wasm 2.10.1 (build tool), js 2.10.1 and logger 1.7.0 (packed). The stock binary also packs test-unit 3.6.2 and power_assert 2.0.3; the engine never loads them, so they are left out |
| `check-binary.mjs` | The licence gate. Fails if a binary has any OpenSSL marker: the libcrypto version banner; `openssl.so` registered; libcrypto's C strings `OPENSSLDIR: "`, `ENGINESDIR: "`, `MODULESDIR: "`, `rsaEncryption`, `sha256WithRSAEncryption` (NUL-delimited, so packed Ruby text cannot match); OpenSSL functions in the name section (`ossl_*`, `EVP_*`, `OSSL_*`, `MD5_*`, `SHA256_*`, `HMAC*`, `RAND_*`, `OBJ_*`, `d2i_*`, `i2d_*` and others). `--expect-openssl` requires every applicable marker, to check the check on the stock binaries; `--compare` reports what was removed. Unit test: `tests/scripts/check-binary.test.ts` |
| `run-engine.mjs` | Boots an engine in Node on a given binary (with `--fs` for a build without wasi-vfs), checks syntax docs, tokens, every golden, the time-zone cases and `retain`, then reports `$LOADED_FEATURES` and tries `require "openssl"`; `--expect-no-openssl` fails unless that raises `LoadError` |
| `gem-licenses.rb` | The declared licences of every gem the binary packs. Every entry of a gem's list must be allowed; a non-SPDX name passes only through a review in the script that maps it (test-unit: BSDL, PSFL) |
| `release/` | The interpreter the app ships: `pin.json` (SHA-256 and size of the uncompressed binary, the version the engine manifest records, the CI run, commit and artifact digest that built it, the SHA-256 of the recipe files it was built from, and the components it links with their SPDX licences), `ruby+stdlib.wasm.gz`, the build's `provenance.json` and `NOTICE.txt` |
| `release.mjs` | Reads and checks the pin for `build-bundle.mjs`, `scripts/ci/engine-release.mjs` and `scripts/ci/licenses.mjs`. Unit test: `tests/scripts/ruby-wasm-release.test.ts` (the file is the pinned one, check-binary finds no OpenSSL in it, the build record matches `inputs.json`, the recipe files are the ones it was built from) |
| `pin-release.mjs` | Writes `release/` from a ruby-wasm.yml artifact, after checking the binary, its provenance and that the recipe at the run's commit is the one in the checkout |
| `compare-release.mjs` | Is a build the pinned interpreter? Every section but the data section byte for byte, and the packed files by SHA-256 (each binary booted in Node). ruby-wasm.yml runs it on every build |
| `.github/workflows/ruby-wasm.yml` | The CI workflow that builds and checks the shipping binary (ADR-0020, amendment 2026-11-23): fetch, build, `check-binary` on both outputs and on the stock binaries, `run-engine --expect-no-openssl`, then `npm run test:golden` in Chromium on an engine built on the new binary. Fetch-only while an input is unpinned |

**Modes.**
- `--toolchain wasi-sdk` (default): wasi-sdk 22.0, the shipping toolchain. It needs `github.com`
  (section 5).
- `--toolchain ubuntu`: Ubuntu 24.04's clang-18 and lld-18, with its wasi-libc and wasm32
  compiler-rt packages, all from `archive.ubuntu.com`.
- `--no-vfs`: no wasi-vfs. This writes `ruby.wasm` plus `fs/`, the `/usr` and `/bundle` trees that
  wasi-vfs would pack. It is not a drop-in engine binary; `run-engine.mjs --fs` mounts the trees.
- `--fetch-only`: download the inputs of that toolchain and mode, print `PINNED`, `UNPINNED` or
  `MISMATCH` with each SHA-256, and exit without unpacking or running anything. An unpinned input is
  always downloaded afresh. This is how a hash gets pinned: record it from a fetch-only run, then
  write it into `inputs.json`.
- `--list-unpinned`: print the inputs of that toolchain and mode that have no pin.

**Steps of a build** (ruby_wasm's own sequence):
1. Unpack Ruby 3.4.1.
2. Build a native baseruby from it.
3. Cross-build LibYAML 0.2.5 and zlib 1.3.1.
4. Configure Ruby with `--host wasm32-wasi --with-static-linked-ext --with-ext=<list>`, plus the
   js gem's extension.
5. Link, then `wasm-opt --asyncify -O3 -g` (binaryen 108).
6. `make install`.
7. Pack `/usr` and `/bundle` with wasi-vfs.
8. `wasm-opt --strip-debug`, as ruby.wasm's npm packaging does.

```sh
engine/ruby-wasm/build.sh --fetch-only                     # print the SHA-256 of every input
engine/ruby-wasm/build.sh                                  # CI: wasi-sdk 22, wasi-vfs
npm run build:engine                                       # the stock engine, the reference
node engine/ruby-wasm/run-engine.mjs --ruby engine/ruby-wasm/out/ruby+stdlib.wasm --expect-no-openssl
MAINSPRING_RUBY_WASM=engine/ruby-wasm/out/ruby+stdlib.wasm MAINSPRING_RUBY_WASM_VERSION=2.10.1+no-openssl \
  npm run test:golden                                      # Chromium
```

**A toolchain trap found on the way.** With Ubuntu's newer wasi-libc snapshot (`20240708`),
`ruby_init` exits with status 1 and prints nothing. The cause:
- that libc's `libwasi-emulated-mman.a` defines `mprotect`, which overrides Ruby 3.4.1's no-op
  stub (`wasm/missing.c`, a weak symbol);
- the emulation refuses `PROT_NONE`, so `Init_Cont` fails to set the fiber pool's guard pages;
- the resulting `FiberError` is raised before that class exists, which gives a `TypeError`.

The 2023 snapshot has no `mprotect`, and neither can wasi-sdk 22's libc, because the stock binary
boots. Do not move the 3.4 build to a newer wasi-sdk or wasi-libc without checking this.

## 3. What was built here

### Wave 1

In wave 1, `github.com` was blocked (section 5), so the shipping configuration could not be built. It
was built as `--toolchain ubuntu --no-vfs`: the same ruby_wasm packager, Ruby, extensions,
LibYAML, zlib sources and binaryen 108; Ubuntu's LLVM 18.1.3 and wasi-libc instead of wasi-sdk 22;
and the stdlib mounted by the engine's WASI shim instead of wasi-vfs.

- **Build.** It succeeds. A clean build, baseruby included, takes 5 to 6 min on 4 cores (about
  12 under heavy load). `check-binary.mjs`: no banner, `openssl.so` not registered, 0 OpenSSL
  functions; 90 native extensions, the stock binary's 91 minus `openssl`.
- **Reproducible.** Two clean builds at the same paths gave byte-identical `ruby.wasm`,
  `ruby.debug.wasm` and `fs/`. `ruby.wasm` has sha256 `ba183cdf4400fe46…`; build paths are
  compiled in, so another work directory gives other bytes.
- **Boot and parity** (`run-engine.mjs --ruby out/ruby.wasm --fs out/fs`):
  - keyword docs equal to the engine's `tj-docs` asset (canonical JSON);
  - 83 of 83 token streams consistent;
  - 72 of 72 plans equal to their goldens;
  - 71 of 71 time-zone cases;
  - `retain` on `fedora-res` matches;
  - `$LOADED_FEATURES` identical to the stock engine's, entry for entry and in order (236);
  - `require "openssl"` raises `LoadError: cannot load such file -- openssl`.
- **Sizes** (raw / gzip -9, as `build-bundle.mjs` compresses):

  | Binary | Raw | Gzip |
  | --- | --- | --- |
  | stock `ruby+stdlib.wasm` (shipped today) | 30,635,497 | 9,058,728 |
  | stock `ruby.wasm` (no stdlib) | 16,655,034 | 5,050,303 |
  | new `ruby.wasm` (no stdlib, no wasi-vfs) | 11,374,578 | 3,672,151 |
  | new `fs/` (1,821 files, what wasi-vfs would pack) | 14,003,875 | 3,873,979 |

  The interpreter shrinks by 5.28 MB raw and 1.38 MB gzip (27%). Estimate for the drop-in
  `ruby+stdlib.wasm`: about 25.4 MB raw and 7.7 MB gzip, against 9.06 MB gzip today. The exact
  figure comes from the CI build.
- **Timings, Node, Fedora** (`fedora-res`, best of 3 per round, three interleaved rounds on a quiet
  machine, load below 1.3):

  | | Stock | New |
  | --- | --- | --- |
  | Total | 4,685 / 4,687 / 4,718 ms | 4,515 / 4,457 / 4,689 ms |
  | Schedule | 1,740 / 1,830 / 1,869 ms | 1,719 / 1,736 / 1,917 ms |
  | Memory at the end | 110 to 120 MB | 98 MB |

  Under load (5 earlier rounds) the medians were 5,137 and 5,146 ms. So scheduling is unchanged
  within noise; the new binary is not slower.
- **Boot, Node:**

  | | Stock | New |
  | --- | --- | --- |
  | Total | 1,291 to 1,386 ms | 1,064 to 1,180 ms |
  | Compile | 37 to 46 ms | 13 to 20 ms |

  Assets and instantiation are not like for like: the new binary skips the SHA-256 check, and its
  stdlib reads go through the JS shim instead of wasi-vfs.

What this does not show: the shipping (wasi-vfs, wasi-sdk 22) binary itself, and `npm run
test:golden` in Chromium on it. Both need the CI job.

### Wave 2 (2026-11-23): hardening, and a preview of the shipping build

GitHub release assets became reachable here (section 5), so the shipping configuration was built
once as a preview, from a scratch copy of the recipe with wasi-sdk's and wasi-vfs's hashes filled
in locally. `inputs.json` still has them `null`: they are pinned from the CI workflow's fetch-only
run (ADR-0020, amendment 2026-11-23), and three fresh downloads here gave the same values.

- **The `--vfs` path had never run.** `build.rb` did not load ruby_wasm's native extension, which
  holds the wasi-vfs packer (`RubyWasmExt`); rbwasm loads it in its CLI. Fixed: `build.rb` loads it
  the CLI's way and stops if it is missing.
- **wasi-sdk 22.0, wasi-vfs 0.6.2.** `check-binary.mjs`: none of the 8 markers in
  `ruby.debug+stdlib.wasm`, none of the 7 in `ruby+stdlib.wasm`. Against the stock debug binary:
  8,126 functions gone (3,923,832 code bytes), all 3,615 that match the OpenSSL pattern among
  them, and 1 new (the Ubuntu toolchain's 22 libc and compiler-rt differences are gone).
- **Sizes of the drop-in `ruby+stdlib.wasm`:** 24,917,147 raw and 7,392,134 gzip -9, against
  30,635,497 and 9,058,728 for the stock binary: 1.67 MB less to download (18%).
- **Parity, Node** (`run-engine.mjs --ruby out/ruby+stdlib.wasm --expect-no-openssl`, the stock
  engine as reference): keyword docs equal to the stock `tj-docs` asset, 83 of 83 token streams,
  72 of 72 plans, 71 of 71 time-zone cases, `retain` matches, the same 236 `$LOADED_FEATURES`,
  `LoadError` for openssl.
- **Parity, Chromium** (`npm run test:golden` on an engine built on it): 72 of 72. The engine's
  `tj-docs` asset has the stock engine's hash (`951e36ef993e`).
- **Timings, Chromium, Fedora** (golden report, worker ms, two interleaved rounds, load 3 to 4):

  | Run | Stock | New |
  | --- | --- | --- |
  | `fedora-res`, long-lived worker | 5,507 / 4,840 | 5,890 / 4,960 |
  | `upstream-fedora-20`, long-lived worker | 2,778 / 2,631 | 3,105 / 2,579 |
  | `upstream-fedora-20`, first run in a fresh page | 3,683 / 3,660 | 4,553 / 4,512 |

  The first run in a fresh page was about 0.85 s slower in both rounds; the rest is within noise.
  In Node the same first run after boot is slightly faster on the new binary (3,966 / 3,944 /
  3,613 ms against 4,123 / 4,097 / 3,748), so the gap is in the browser (V8 tiering or code
  caching), not in the interpreter. To look at for T13's finish.

### Wave 3 (2026-12-02): the switch (T13 finish)

**How the binary reaches the app.** It is a file in the repository, `release/ruby+stdlib.wasm.gz`
(7,400,615 bytes, gzip -9 as `bundle-lib.mjs` writes engine assets), pinned by the SHA-256 of its
uncompressed bytes in `release/pin.json`. It is the artifact of ruby-wasm.yml run 45285093072 on
`main` (commit `228ba72c`, artifact digest `sha256:4f1e04d8…`), which passed the OpenSSL check,
`run-engine.mjs --expect-no-openssl` and `npm run test:golden` in CI. The other routes were weighed:
- fetching the CI artifact by hash at build time: artifacts expire (this one on 2026-12-23), and the
  download needs a token even for a public repository;
- a GitHub release asset: it would need a release published outside the repository and a download
  in every build, so `npm ci && npm run build` would no longer work offline;
- rebuilding in every CI run: 30 to 60 minutes and a host Ruby in every workflow (ADR-0020 allows
  it in ruby-wasm.yml only).

The cost is 7.4 MB in the repository's history for each new interpreter, which changes rarely. The
engine assets stay content-hashed: `ruby.5b5249db6f68.wasm.gz` replaces `ruby.4b814fc9d135.wasm.gz`,
and the manifest, the precache, the Chromium uncompressed entry and the code cache follow the new
hash with no change to the service worker or the engine worker.

**The manifest says `rubyWasm: { package: "@ruby/3.4-wasm-wasi", version: "2.10.1-no-openssl" }`.**
The package field stays: it names the ruby.wasm line whose JS side, `@ruby/wasm-wasi` 2.10.1, the
binary pairs with (`build-bundle.mjs` checks the installed version against `pin.json`). The version
has no `+`, which still marks a test interpreter built with `--ruby-wasm`. `engine-release.mjs`
(pages.yml) now also requires the manifest to name the pinned SHA-256 and version, so neither the
stock binary nor a test build can be deployed. `@ruby/3.4-wasm-wasi` moved to `devDependencies`:
its binaries link OpenSSL and are used only to compare against and to test `check-binary.mjs`.

**The CI build is not byte for byte reproducible across machines.** Two runs of ruby-wasm.yml on
the same commit (45281425511 and 45285093072, on Azure and AWS runners) gave binaries of 24,915,509
and 24,917,993 bytes. Every section but the data section is identical (the code section too), and
the packed file trees are identical: 1,762 files under `/usr` and `/bundle` with the same paths,
sizes and SHA-256 (`compare-release.mjs`). What differs is the data section: wasi-vfs packs the tree
by running the interpreter and snapshotting its heap, and the snapshot's layout follows the order in
which the host file system lists directories. So the build reproduces the same interpreter and the
same files, not the same bytes, and ruby-wasm.yml now checks the code section, the other sections
and the packed files against the pin on every run. It does not check the data section, which also
holds the C libraries' static data, so a change there alone would pass (T13 review M1). The pinned
binary is proven by its bytes instead (the CI artifact's digest), and a build attestation is the next
step. Feeding the packer a tree written in sorted order on tmpfs might make the bytes stable; not
tried, since proving it needs two runners.

**Golden parity on the pinned binary.** `npm run test:golden` (Chromium 156): 72 of 72 plans in each
of six runs on 2026-12-02, two of them after merging the dev branch (and in five on the stock binary,
interleaved). The keyword docs asset
keeps the stock engine's hash (`951e36ef993e`).

**Sizes.**

| | Stock (`@ruby/3.4-wasm-wasi` 2.10.1) | Pinned, no OpenSSL | Change |
| --- | ---: | ---: | ---: |
| `ruby.*.wasm.gz` as published (gzip -9) | 9,058,728 | 7,400,615 | -1,658,113 (-18.3%) |
| ruby.wasm uncompressed (Chromium's engine cache since T12) | 30,635,497 | 24,917,993 | -5,717,504 (-18.7%) |
| Engine precache in `sw.js` (ruby, bundle, docs) | 9.51 MB | 7.85 MB | -1.66 MB |
| Code section | 11,691,380 | 7,786,978 | -33.4% |

**Timings.** Interleaved in one session, the same pages and harnesses for both binaries, with the
1-minute load noted. The machine is shared: other agents' work moved the load between 1 and 12.
Chromium 156.0.8078.4 and WebKit 27.2 (Playwright), 4 vCPU. Medians in ms.

| Measure | Load | Stock | No OpenSSL |
| --- | --- | ---: | ---: |
| Chromium, a fresh browser per visit, `/dev/engine`: engine boot (compile, instantiate, require); 4 visits each | 2.9 to 5.3 | 1,069 (38, 407, 424) | 989 (27, 389, 416) |
| Same visits: the first `upstream-fedora-20` schedule, worker ms | 2.9 to 5.3 | 2,413 | 2,409 |
| Same visits: the two later runs | 2.9 to 5.3 | 1,927 | 1,865 |
| Chromium, golden harness, the `upstream-fedora-20` "fresh page" row (ABBA, 3 runs each) | 1.8 to 3.7 | 2,670 (2,728 / 2,670 / 2,643) | 2,523 (2,953 / 2,523 / 2,401) |
| Same row after the restart and the merge (ABBA, 2 runs each) | 6 to 17 | 6,128 / 4,751 | 5,315 / 4,515 |
| Same runs: `fedora-res` in the long-lived worker | 1.8 to 3.7 | 3,549 | 3,408 |
| Chromium desktop, repeat visit with the code cache (`engine-repeat-visit.spec.ts`, `gantt-200`, first schedule; 6 visits each) | 1.4 to 1.8 | 2,238 | 2,210 |
| Same, under a controlled load (three busy loops) | 2.4 to 8.5 | 3,031 | 2,627 |
| Same, spike harness (`wasm-cache-spike.mjs`, 6 s settle): code-cache form; published form | 0.9 to 2.3 | 2,123; 2,603 | 2,207; 2,639 |
| WebKit (Desktop Safari), a fresh browser per visit: boot (compile); 3 visits each | 4.5 to 6.4 | 1,666 (107) | 1,532 (72) |
| Same visits: the first `upstream-fedora-20` schedule | 4.5 to 6.4 | 6,666 | 6,863 |
| iPhone 14 (WebKit), repeat visit (`gantt-200`, the published file): first schedule; boot | 3.6 to 12 | 16,322; 1,950 | 14,324; 1,745 |

**The 0.85 s first-run gap of wave 2 did not come back.** In the golden harness's "fresh page" row
the pinned binary was 0.15 s faster (medians of three interleaved runs each), and in a fresh browser
the first Fedora schedule was the same to 4 ms. Both binaries come from the same toolchain: clang
18.1.2 (wasi-sdk 22, LLVM `26a1d6601d72`), rustc 1.92.0 for wasi-vfs, the same target features
(`mutable-globals nontrapping-fptoint bulk-memory sign-ext reference-types multivalue`), and binaryen
108 through ruby_wasm 2.10.1's packager; the code section shrinks by the OpenSSL code and nothing
else. The wave 2 figures came from a binary built locally from a scratch copy of the recipe
(24,917,147 bytes), not this one, in two rounds under load 3 to 4.

**The repeat visit under heavy load: the load, not the binary.** In the first two alternations of
`engine-repeat-visit.spec.ts` (load 1.6 to 9.7, other agents busy), three of four runs on the pinned
binary were slow on their first repeat visits (2.6 to 3.8 s, boots 0.8 to 1.35 s, at least one boot
long task in each run), while all four stock runs were fast. It did not happen on a quiet machine,
under a controlled load (above), in the spike harness, or in a probe of the warm-up visit, where both
binaries write their first code cache (about 3.3 MB) at about 2.7 s and grow it to about 4.5 MB over
three visits. After a container restart (the T13 branch merged with the dev branch at `f26add56`),
one more alternation ran at load 10.7 to 13.9: the stock binary failed the spec's no-long-task
assertion in its first run (long tasks 2, 0, 2; first schedules 4,589 / 3,406 / 4,081 ms) as the
pinned one did in its first (1, 0, 1; 4,356 / 3,553 / 4,575 ms), and both passed in their second runs
(new 3,110 / 2,538 / 2,479 ms; stock 2,391 / 2,430 / 2,502 ms). So the boot long tasks follow the
machine's load for both binaries; the spec's header already says so, and CI's timing job waits for a
quiet machine (`PERF_MAX_LOAD`).

## 4. Licences of what the new build ships

Every item below ships in the stock binary too; the build removes OpenSSL and adds nothing.
`release/pin.json` lists them as `components` with SPDX expressions, which `scripts/ci/licenses.mjs`
checks, and `release/NOTICE.txt` carries their texts.

| Component | Licence | GPL-2.0 compatible |
| --- | --- | --- |
| CRuby 3.4.1, its extensions and stdlib | Ruby OR BSD-2-Clause. Ruby's LEGAL lists permissive parts: Onigmo BSD-2-Clause, `missing/*` BSD and public domain, `st.c` public domain, MT19937 BSD-3-Clause, digest implementations BSD-style, Unicode data tables. `parse.c` is a Bison/Lrama skeleton under the GPL with the Bison exception, which lets the work take other terms | Yes, under BSD-2-Clause |
| 78 gems packed (`gem-licenses.rb`: 53 default, 23 bundled, js and logger) | MIT, BSD-2-Clause, or Ruby and BSD-2-Clause; every entry of every list is allowed. test-unit 3.6.7 lists Ruby, BSDL, PSFL: its COPYING offers BSDL (the BSD-2-Clause text) or the Ruby licence, and `lib/test/unit/diff.rb` is under that and the PSF licence (Python 2.5's, SPDX Python-2.0); reviewed in the script | Yes |
| js gem 2.10.1 (extension and lib) | MIT | Yes |
| LibYAML 0.2.5 | MIT | Yes |
| zlib 1.3.1 | Zlib | Yes |
| wasi-libc | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT (musl parts MIT) | Yes, under MIT |
| compiler-rt builtins | Apache-2.0 WITH LLVM-exception | Yes: the exception's GPLv2 clause |
| wasi-vfs 0.6.2 (`--vfs` only) | Apache-2.0 WITH LLVM-exception | Yes, as above |
| Rust `core`, `alloc` and the `wasi` crate inside wasi-vfs (`--vfs` only) | MIT OR Apache-2.0; `wasi` Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | Yes, under MIT |
| ~~OpenSSL 3.2.0~~ | Apache-2.0 | Removed |

Build tools that do not ship: ruby_wasm (MIT), binaryen (Apache-2.0), LLVM, the host Ruby.

Not packed since wave 2: rdoc's HTML generator templates (`rdoc/generator/template`, 59 files,
733,686 bytes): darkfish's Lato and Source Code Pro fonts (OFL-1.1), its icons and scripts, and
json_index's scripts. The stock binary ships them. Only rdoc's HTML generator reads them; the engine
never loads rdoc, and `$LOADED_FEATURES` after a full parity run is the same 236 entries, in the
same order, as the stock engine's.

**Licence evidence (2026-12-02).** Each licence was read from the source the recipe pins, or from
the source those pins name:

| Part | Where the version comes from | Licence file read | SHA-256 of what was read |
| --- | --- | --- | --- |
| CRuby 3.4.1 | `inputs.json` `ruby` | `COPYING`, `BSDL`, `LEGAL` in the tarball | tarball `3d385e5d…` (pinned) |
| LibYAML 0.2.5 | `inputs.json` `libyaml` | `License` in the tarball | tarball `c642ae9b…` (pinned) |
| zlib 1.3.1 | `inputs.json` `zlib` | `zlib.h`, `LICENSE` in the tarball | tarball `9a93b2b7…` (pinned) |
| js 2.10.1 | `inputs.json` `js_gem` | the gemspec's `licenses: MIT`; ruby.wasm's MIT `LICENSE` | gem `c5fb88c6…` (pinned) |
| wasi-libc | `wasi-sdk-22.0/VERSION` in the pinned wasi-sdk tarball: `wasi-libc: 9e8c54231924` | `LICENSE`, `LICENSE-MIT`, `libc-top-half/musl/COPYRIGHT`, `libc-bottom-half/cloudlibc/LICENSE` at that commit | `673f577e…`, `23f18e03…`, `f9bc4423…`, `c8b789cf…` |
| compiler-rt builtins | the same `VERSION`: `llvm: 26a1d6601d72`, 18.1.2 (also the binary's producers section) | `compiler-rt/LICENSE.TXT` at that commit | `1a8f1058…` |
| wasi-vfs 0.6.2 | `inputs.json` `wasi_vfs` (release v0.6.2; the zip holds only `libwasi_vfs.a`) | `LICENSE`, `Cargo.toml` (`license = "Apache-2.0 WITH LLVM-exception"`) and `Cargo.lock` at tag v0.6.2 | `268872b9…`, `f3daab27…`, `207b5533…` |
| Rust `core`, `alloc`, `std`; `compiler_builtins` 0.1.160 | the binary's producers section: rustc 1.92.0 (`ded5c06cf`) | `rust-src-1.92.0.tar.xz`, checked against the 1.92.0 channel manifest's `xz_hash`: `library/{core,alloc,std}/Cargo.toml` (`MIT OR Apache-2.0`), `library/compiler-builtins/compiler-builtins/Cargo.toml` and its `LICENSE.txt` | `333d45ee…` (= `xz_hash`) |
| `hashbrown` 0.15.5 | `library/Cargo.lock` in that rust-src | the crate's `Cargo.toml` (`MIT OR Apache-2.0`) | `9229cfe5…` (= the lockfile's checksum) |
| `wasi` 0.11.1+wasi-snapshot-preview1 | wasi-vfs v0.6.2's `Cargo.lock` | the crate's `Cargo.toml` (`Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT`) | `ccf3ec65…` (= the lockfile's checksum) |

Which Rust crates are linked: `libwasi_vfs.a` carries the whole Rust standard library, but the link
keeps only what is used. The stock debug binary's name section (the same `libwasi_vfs.a`) has
functions of `core` (65), `wasi_vfs` (41), `wasi` (41), `compiler_builtins` (27, mostly its libm
port), `alloc` (17), `hashbrown` (12) and `std` (9), and none of `libc`, `miniz_oxide`, `adler2`,
`rustc_demangle`, `std_detect`, `cfg_if`, `dlmalloc` or `unwind`.

The gaps this section listed for T13's finish are closed: `THIRD_PARTY_NOTICES.md` lists compiler-rt
and the Rust parts and no longer OpenSSL, and test-unit 3.6.2 and power_assert 2.0.3 no longer appear
as `/bundle` gems (Ruby's own bundled copies stay in the stdlib tree).

## 5. Blocked here

- **`github.com`** (403 from the egress proxy in wave 1). It hosts the three inputs that are
  published only there:
  - wasi-sdk 22.0 (`WebAssembly/wasi-sdk` releases);
  - libwasi_vfs 0.6.2 (`kateinoigakukun/wasi-vfs` releases; crates.io has only wasi-vfs 0.1.1);
  - the zlib 1.3.1 release asset.

  In wave 2 the release assets downloaded here (`api.github.com` still answers 403). The zlib
  asset matches the hash zlib.net publishes, which `inputs.json` pins. wasi-sdk and wasi-vfs stay
  `null` until they are pinned from the CI workflow's first, fetch-only run.
- **`zlib.net`** answers automated clients with a bot-check page instead of the tarball. The
  Ubuntu toolchain uses the Ubuntu archive's repack of zlib 1.3.1 (`contrib/` removed; the
  library sources are upstream's). `build.sh` refuses a download that does not start like the
  archive it names, so such a page can neither be cached nor have its hash printed.
- No Docker daemon is running, and `ghcr.io` (the ruby.wasm builder image) is not reachable.

## 6. Updating the interpreter

Done for T13's finish (2026-12-02): wasi-sdk's and wasi-vfs's hashes are pinned, the app ships the
CI build, the notices are updated, and `licenses.mjs` has no exception. Still open: the goldens are
to be re-recorded on Ruby 3.4 (the user, ADR-0003 #5), and `test:golden` on Firefox and WebKit is the
nightly workflow's.

To ship a new build (a new Ruby, an input bump, a recipe change):
1. Change the recipe and push. `tests/scripts/ruby-wasm-release.test.ts` fails until the pin
   follows, because the recipe files no longer match the hashes in `pin.json`.
2. ruby-wasm.yml builds it, checks it, runs golden parity on it, and reports that it differs from
   the pinned binary (a notice, not a failure, while the recipe differs from the pinned one).
3. Download that run's `ruby-wasm-no-openssl` artifact, unzip it into an empty directory, and run
   `node engine/ruby-wasm/pin-release.mjs --artifact <dir> --run <run URL> --commit <sha>
   --artifact-digest sha256:<hex>`.
4. If the inputs changed, check `release/NOTICE.txt` and the components in `pin.json` against the
   new sources (section 4), then push. ruby-wasm.yml's next run must find its build the same
   interpreter as the pin.

A decision worth an ADR some day: drop wasi-vfs and ship the stdlib as its own hashed asset,
mounted by the worker's WASI shim, as `run-engine.mjs --fs` does here.
- For: one component fewer; the stdlib could shrink to what the engine loads, a small part of
  the 1,762 files; the build would be byte for byte reproducible (no heap snapshot); and parity
  already holds in this shape.
- Against: it changes `src/engine` and the manifest.
