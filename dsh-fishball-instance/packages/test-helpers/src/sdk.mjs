/**
 * Per-SDK module loading. A repository module imported through importBound(version, file) runs on
 * THAT installed SDK: a resolve hook carries the `?fbsdk=<version>` tag to every import inside the
 * repository and resolves `@deepseek-ai/*` specifiers from that version's node_modules. Any other
 * bare specifier resolves normally from the importing file and keeps the tag when it lands inside
 * the repository. So one test process can hold the same module bound to two SDKs side by side. The
 * hook is dsh-test-support's SdkBinder; its roots are this repository plus any sibling checkout an
 * integration package binds (`bindRoot`).
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { FRONTEND, frontendAssetsIn } from 'dsh-test-support/primitives'
import { SdkBinder } from 'dsh-test-support/sdk-binder'
import { REPO, SDK } from './constants.mjs'

const binder = new SdkBinder({ tag: SDK.versionTag, versionsDir: SDK.versionsDir, roots: [REPO] })

/** Let modules under `dir` (a sibling checkout) be bound to an SDK too. */
export const bindRoot = (dir) => binder.addRoot(dir)

export const sdkRoot = (version) => binder.sdkRoot(version)
/** The installed node_modules folder of one SDK version. */
export const runtimeOf = (version) => path.join(sdkRoot(version), SDK.nodeModules)

/** Import a file (absolute path, in this repository or a bound root) bound to one installed SDK version. */
export const importBound = (version, file) => binder.import(file, version)

/** Import one installed SDK package's public entry (`<pkg>/lib/index.js`) for `version`. */
export function importSdk(version, pkg, entry = SDK.entry) {
  return import(pathToFileURL(path.join(runtimeOf(version), pkg, entry)).href)
}

/** The SDK's own Cordis `Context` class. */
export async function cordisOf(version) {
  return (await import(pathToFileURL(path.join(runtimeOf(version), SDK.cordisEntry)).href)).Context
}

/** The SDK's built web frontend assets folder (DSH's own browser bundle). */
export const frontendAssetsOf = (version) => frontendAssetsIn(path.join(runtimeOf(version), SDK.scope, FRONTEND.package))
