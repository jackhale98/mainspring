<!-- SPDX-License-Identifier: GPL-2.0-or-later -->

# Merge fixtures

Three-way merge cases kept as whole files: `base.tjp`, `ours.tjp`, `theirs.tjp` and the clean
`merged.tjp` the merge must produce. Bytes are significant (`.gitattributes` marks the folder `-text`).

- `shared-fix`: nightly 2026-12-10, "merged plans schedule" (`FIDELITY_SEED=28`, shard 0/4, seed
  1130184382, four edit-API intents per side). Ours renames `test.docs` to `Say \"hi\"`, theirs
  renames its parent `test`; both also draw `removeAttr note` on `test.docs.api.infra`, which
  removes its body note and its supplement's note and so fixes one of the base's two
  `attr_overwrite` warnings. The merge is right (both renames, the common removal once); the
  property's bound counted the common fix twice (`src/lib/tjp/merge/common-testing.ts`).
