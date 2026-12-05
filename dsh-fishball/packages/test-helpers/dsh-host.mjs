/**
 * dsh-test-support's in-process DSH host (./dsh-host there) on the current DSH (./runtime), and its
 * scratch tools: `tempRoot(scope, prefix)` and `cleanups(t)` (./temp-dirs, ./scope), with this host's
 * folder prefix as the default (last in, first out, so a host closes before its root is removed).
 */
import { DSH_HOST as HOST, openHost as openHostWith } from 'dsh-test-support/dsh-host'
import { canonicalTmp, tempRoot as tempRootWith } from 'dsh-test-support/temp-dirs'
import { importRuntime } from './runtime.mjs'

export { canonicalTmp }
export { cleanups } from 'dsh-test-support/scope'
export { logText } from 'dsh-test-support/dsh-host'

export const DSH_HOST = Object.freeze({ ...HOST, tempPrefix: 'fbtest-dsh-host-' })

/**
 * Open one host over `root` (an existing folder) on the current DSH.
 * @param {{plugins?: import('dsh-test-support/dsh-host').HostPlugin[]}} [options] - more DSH plugins, loaded after credentials and authorization, in order.
 */
export const openHost = (root, options = {}) => openHostWith(root, { ...options, importPart: importRuntime })

/** A fresh folder under the canonical temp folder, removed by `scope`'s cleanup. */
export const tempRoot = (scope, prefix = DSH_HOST.tempPrefix) => tempRootWith(scope, prefix)
