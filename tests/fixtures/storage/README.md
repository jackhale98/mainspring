# Storage fixtures

Small plans whose bytes matter, for the storage tests (phase-4.md 13.1, 13.2, 16.1; T20's recipe, made in
T5 and T20). Each schedules with no error in the wasm engine (`src/lib/storage/fixtures.engine.test.ts`). The
files are byte-exact inputs: `.gitattributes` marks them `-text` and `.prettierignore` leaves them
alone, so no line end or encoding is ever changed for them.

| Folder          | Bytes                                                                                                                     | For                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `bom-crlf/`     | `plan.tjp` starts with a UTF-8 byte order mark and every line ends in CRLF                                                | A round trip keeps both byte for byte (ADR-0003 #1)                                                          |
| `invalid-utf8/` | `notes.tji` (included by `plan.tjp`) has the byte `0xE9` (Latin-1 "é") in a comment                                       | `lossy` on read; never rewritten while unchanged; Export and Save to… say it gets replacement characters (18.11) |
| `nested/`       | `plan.tjp` includes `people/team.tji` and `work/phase1/tasks.tji`; `notes.txt` is not a plan file                         | Three files in nested folders (7.4): read, written and imported with their paths; other files never touched |
| `several/`      | `alpha.tjp` and `beta.tjp`, two plans in one folder                                                                       | The "which plan?" question, remembered per location (18.22)                                                   |
| `unused/`       | `plan.tjp` (no include), `other.tjp` (a second plan) and `old.tji` (included by nothing)                                  | "New file…"'s switcher: the plan and `old.tji` (Not included) are listed, `other.tjp` is not                   |

## Two-device scenario (`two-device/`, 16.1)

`base/` is the three-file plan both devices open (`plan.tjp` includes `people/team.tji` and
`work/phase1/tasks.tji`). Each side folder holds only the file it changes, `work/phase1/tasks.tji`,
and is laid over `base/` by the test (`src/lib/storage/two-device.fixtures.engine.test.ts`). Task `x`
is edited on both devices, and task `t` is deleted on one side.

| Folder             | What it is                                                                                  | For                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `base/`            | The three-file plan: `x` (3d, ana) and `t` (1d, ben)                                        | The shared starting point; schedules with no error                     |
| `disjoint-a/`      | Device A: `x` effort 5d                                                                     | Half of the clean merge (16.1 step 2)                                  |
| `disjoint-b/`      | Device B: `x` allocate ben, and a new task `y` (depends on `x`)                             | The other half; with `disjoint-a/` it merges with no conflict         |
| `disjoint-merged/` | The expected merge of `disjoint-a/` and `disjoint-b/`                                       | The oracle text for 16.1 step 4 (schedules with no error)              |
| `conflict-a/`      | Device A: `x` effort 5d                                                                     | Half of the conflict case: with `conflict-b/` one attribute conflict on `x` effort (step 5) |
| `conflict-b/`      | Device B: `x` effort 2d                                                                     | The other half of the conflict case                                    |
| `blocked-a/`       | Device A: deletes task `t`                                                                  | Half of the blocked case (step 6); schedules alone                     |
| `blocked-b/`       | Device B: `x` gets `depends t`                                                              | The other half; the merge with `blocked-a/` is an engine error (the test checks it) |

The blocked merge is not a fixture: it has a dangling `depends t`, so it must not schedule. The
spec makes it at run time from the two sides.

Each side's `tasks.tji` differs from `base/` only by its edit: no comment of its own, which would be a
second edit at the top of the file and turn the disjoint pair into a conflict.
`src/lib/storage/two-device.fixtures.test.ts` checks the pairs with the real merge.
