/**
 * Scratch space and leak sweeps, all dsh-test-support's: `cleanups` (./scope), `tempRoot` and
 * `canonicalTmp` (./temp-dirs: its one guarded recursive delete removes only a folder it made under the
 * canonical OS temp dir), `filesUnder`, `leakHits` and `modeOf` (./leaks).
 */
import { tempRoot as tempRootWith } from 'dsh-test-support/temp-dirs'
import { SCRATCH } from './constants.mjs'

export { canonicalTmp } from 'dsh-test-support/temp-dirs'
export { cleanups } from 'dsh-test-support/scope'
export { filesUnder, leakHits, modeOf } from 'dsh-test-support/leaks'

/** A fresh temp root removed by `scope`'s cleanup, named with the helpers' prefix by default. */
export const tempRoot = (scope, prefix = SCRATCH.prefix) => tempRootWith(scope, prefix)
