/**
 * The release folder `node scripts/pack-v3.mjs` writes (REL-PACK; old test/v3/release/pack, deleted in
 * 6b7c53bf). Requirements: the REL-PACK task and the user's release brief of 2026-11-17 (requirements
 * 1–7), E-FIX-2 (INSTALL.md run as written), the user's decision of 2026-11-21 (the amenities ship
 * with Fishball, each also alone), the test restructure (no tests/ in a tarball). Rows that read a
 * release folder skip, saying so, when it is missing (support/release.mjs).
 *
 * Techniques: EP per tarball and per install set, BVA (the tampered byte's offsets), DT (plugin vs
 * library × engines.dsh; lists-the-library × bundled copy; empty store × bundled closure), ST (the
 * checker's damage → undo cycle; a fresh profile → offline block → again → a later add). Levels:
 * unit (the folder read entry by entry), integration (npm pack --dry-run, the checker) and system
 * (DSH's own `dsh plugin add`, offline; DSH is never started).
 */
import { registerArtifactCases } from './release/artifact.mjs'
import { registerCheckCases } from './release/check.mjs'
import { registerDocCases } from './release/docs.mjs'
import { registerInstallCases } from './release/install.mjs'

registerArtifactCases()
// The checker runs before the installs: pnpm may record the local tarballs in the release's store.
registerCheckCases()
registerInstallCases()
registerDocCases()
