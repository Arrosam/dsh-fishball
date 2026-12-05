/**
 * Binding a module graph to one installed DSH version.
 *
 * A product module imports DSH's own packages (`@deepseek-ai/*`) as peers; in the repository they are
 * not installed, so the module is imported under a `?<tag>=<version>` URL and one resolve hook
 * (node:module registerHooks) resolves every DSH import of that graph from that version's folder
 * (`<versionsDir>/<version>`, where Node then finds that version's own node_modules). Every other bare
 * specifier resolves normally from the importing file and keeps the tag when it lands inside one of the
 * binder's roots, so its own DSH imports bind to the same version. Two versions can live side by side
 * in one process.
 *
 * Variation is by subclass: `fromSdk(specifier)` says which imports DSH answers; a side that also
 * takes runtime packages from DSH (e.g. zod) overrides it and calls super.
 */
import { registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const BINDER = Object.freeze({ nodeScheme: 'node:', dshScope: '@deepseek-ai/', manifest: 'package.json' })

const folderUrl = (dir) => pathToFileURL(path.resolve(dir) + path.sep).href

export class SdkBinder {
  #roots
  #hooked = false

  /**
   * @param options.tag - the URL query name that carries the version.
   * @param options.versionsDir - the folder holding one folder per installed DSH version.
   * @param options.roots - folders whose modules carry the tag on (the repository).
   */
  constructor({ tag, versionsDir, roots }) {
    this.tag = tag
    this.versionsDir = versionsDir
    this.#roots = roots.map(folderUrl)
  }

  /** Let modules under `dir` (a sibling checkout) be bound too. */
  addRoot(dir) {
    const url = folderUrl(dir)
    if (!this.#roots.includes(url)) this.#roots.push(url)
  }

  /** The folder of one installed version. */
  sdkRoot(version) { return path.join(this.versionsDir, version) }

  /** Whether DSH answers `specifier`: its own scope. */
  fromSdk(specifier) { return specifier.startsWith(BINDER.dshScope) }

  /** The version a module URL inside a root was bound to, or undefined. */
  versionOf(url) { return this.#inRoots(url) ? new URL(url).searchParams.get(this.tag) ?? undefined : undefined }

  /** `file` (an absolute path) as a URL bound to `version`, for loaders that take a URL. */
  url(file, version) {
    this.#install()
    return this.#tagged(pathToFileURL(file).href, version)
  }

  /** Import `file` (an absolute path) bound to `version`. */
  import(file, version) { return import(this.url(file, version)) }

  #inRoots(url) { return this.#roots.some((root) => url?.startsWith(root)) }

  #tagged(url, version) {
    const next = new URL(url)
    next.searchParams.set(this.tag, version)
    return next.href
  }

  // One hook per binder, registered on first use (a suite that never binds a module adds none).
  #install() {
    if (this.#hooked) return
    this.#hooked = true
    registerHooks({
      resolve: (specifier, context, nextResolve) => {
        const version = this.versionOf(context.parentURL)
        if (version === undefined || specifier.startsWith(BINDER.nodeScheme)) return nextResolve(specifier, context)
        if (!this.fromSdk(specifier)) {
          const resolved = nextResolve(specifier, context)
          return this.#inRoots(resolved.url) ? { ...resolved, url: this.#tagged(resolved.url, version) } : resolved
        }
        // A parent inside the version folder makes Node find that version's own copy.
        return nextResolve(specifier, { ...context, parentURL: pathToFileURL(path.join(this.sdkRoot(version), BINDER.manifest)).href })
      },
    })
  }
}
