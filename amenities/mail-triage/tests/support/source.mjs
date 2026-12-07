/**
 * The mail-triage code under test, bound to the current DSH.
 *
 * store.js imports `@deepseek-ai/dsh-atomic-write`, a DSH package the host supplies at runtime (a
 * peer, like every `@deepseek-ai/*` import); the repository does not install it, so a plain
 * `import '../src/store.js'` fails to resolve. Every test takes the code through here, so one bound
 * module graph is shared: mixing bound and plain copies would split module state between them.
 */
import { fileURLToPath } from 'node:url'
import { importBound } from 'fishball-test-helpers/bind'

const PACKAGE_ROOT = new URL('../../', import.meta.url)

/** Import a module of the package by its package-relative path (`src/store.js`, `index.js`). */
export const source = (relative) => importBound(fileURLToPath(new URL(relative, PACKAGE_ROOT)))
