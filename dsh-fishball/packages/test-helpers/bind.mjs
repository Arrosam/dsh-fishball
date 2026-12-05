/**
 * Import a repository module bound to the current DSH.
 *
 * A Fishball package imports DSH's own packages (`@deepseek-ai/*`) as peers; in the repository they
 * are not installed, so the module is imported under a `?fbsdk=<version>` URL and a resolve hook
 * resolves every `@deepseek-ai/*` import of that module graph from that installed version. Every other
 * bare specifier (`fishball-shared/*`, `@modelcontextprotocol/client`) resolves normally from the
 * importing file and keeps the tag when it lands inside the repository, so its own DSH imports bind to
 * the same version. The DSH packages themselves are the plain installed modules, the same instances
 * importDsh answers. The hook is dsh-test-support's SdkBinder.
 */
import path from 'node:path'
import { SdkBinder } from 'dsh-test-support/sdk-binder'
import { DSH_VERSION, VERSIONS_DIR } from './dsh.mjs'
import { WORKSPACE_ROOT } from './packages.mjs'

const BIND = Object.freeze({ tag: 'fbsdk' })
const binder = new SdkBinder({ tag: BIND.tag, versionsDir: VERSIONS_DIR, roots: [WORKSPACE_ROOT] })

/**
 * A plugin row module (`{name, apply, Config?, inject?}`) bound to the current DSH, as DSH's loader
 * would load it; fails the case when the file is missing or exports no apply().
 */
export async function rowModule(file) {
  const fs = await import('node:fs')
  if (!fs.existsSync(file)) throw new Error(file + ' does not exist')
  const mod = await importBound(file)
  if (typeof mod.apply !== 'function') throw new Error(file + ' exports no apply()')
  return mod
}

/** Import `file` (an absolute path inside the repository) bound to the current DSH. */
export function importBound(file, version = DSH_VERSION) {
  if (!path.isAbsolute(file)) throw new Error('importBound needs an absolute path: ' + file)
  return binder.import(file, version)
}
