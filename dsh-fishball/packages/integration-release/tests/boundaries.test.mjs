/**
 * Package boundaries across every Fishball package (old test/v3/contract/package-boundaries; its entry
 * files were deleted in 6b7c53bf). Requirements: R-ARCH-08, R-BND-01, F-UI (R-FB-14, R-ARCH-10),
 * REMOVE-V2b, SHELVE-BOARD's code half, docs/testing/README.md (2026-11-22); constants.mjs quotes each.
 * One process observes every package once (support/scan.mjs) for all three areas.
 * Techniques: EP per package or library module; levels: unit (manifests, npm pack listings, specifiers
 * and tokens of shipped JS) and integration (DSH's own bundle inspection).
 */
import { registerDependencyCases } from './boundaries/dependencies.mjs'
import { registerLibraryCases } from './boundaries/library.mjs'
import { registerShippingCases } from './boundaries/shipping.mjs'

registerLibraryCases()
registerDependencyCases()
registerShippingCases()
