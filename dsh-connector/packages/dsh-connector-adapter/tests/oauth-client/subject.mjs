/**
 * The one place that binds these cases to the code under test, and the in-process DSH host they run
 * in. Shared with the adapter suite, which builds on `openHost`, `tempRoot` and the leak sweep.
 *
 * - `libraryModule(sdk)`: `packages/dsh-connector-adapter/src/oauth-client.js` (C-WIRE-2, R-ARCH-08 strict), bound to `sdk` (the
 *   `?dshsdk=` tag of dsh-connector-test-helpers/sdk), with the relayed exports required. A missing
 *   module fails the case with a message that names the owning task.
 * - `mcpSdk(sdk)`: the MCP SDK `@modelcontextprotocol/client` 2.2.0 installed with that SDK. The caller
 *   hands it to the library, so the library takes no package edge.
 * - `openHost(sdk, root, {tools})`: a cordis Context of that SDK with the real `dsh-credentials-local`
 *   (file `<root>/.credentials.yaml`, watched as DSH watches it), `dsh-authorization`, and optionally
 *   `dsh-system-prompt` and `dsh-tools`. A logger exporter records every line.
 *
 * Nothing here reads or imitates the code under test. Observation is public only: the credential
 * store, the authorization seam, the fake connector's records, the logger and the files on disk.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { openHost as openHostWith } from 'dsh-test-support/dsh-host'
import { canonicalTmp, tempRoot as tempRootWith } from 'dsh-test-support/temp-dirs'
import { INSTANCE } from 'dsh-connector-test-helpers/legacy'
import { importInstance, importSdk } from 'dsh-connector-test-helpers/sdk'
import { DSH, FIXTURE, LIBRARY, SDK } from './constants.mjs'

// Scratch folders and the leak sweep are dsh-test-support's; re-exported for the adapter suite.
export { canonicalTmp }
export { cleanups } from 'dsh-test-support/scope'
export { filesUnder, leakHits, modeOf } from 'dsh-test-support/leaks'

/** Imports a repository module bound to `sdk` (its `@deepseek-ai/*` imports resolve to that SDK). */
export function importBound(sdk, file) {
  return importInstance(sdk, path.relative(INSTANCE.dir, file))
}

/** A module the brief relays, imported once per SDK, with its named exports required. */
export async function requireModule(sdk, { entry, exports, task }) {
  assert.ok(fs.existsSync(entry), `${path.relative(process.cwd(), entry)} does not exist yet (owned by ${task})`)
  const mod = await importBound(sdk, entry)
  for (const name of exports) assert.notEqual(mod[name], undefined, `${path.basename(entry)} exports no ${name}`)
  return mod
}

export const libraryModule = (sdk) => requireModule(sdk, LIBRARY)

/** The MCP client SDK installed with `sdk` (the one both hosts ship). */
export const mcpSdk = (sdk) => import(pathToFileURL(path.join(SDK.versionsDir, sdk, SDK.nodeModules, SDK.mcpClient.name, SDK.mcpClient.entry)).href)

/** DSH's packages of `sdk` by name without their scope (dsh-test-support's host imports them through this). */
const importPart = (sdk) => (name) => importSdk(sdk, DSH.scope + name)

/**
 * One in-process DSH host over `root` (dsh-test-support's openHost on `sdk`). `tools: true` adds the
 * system prompt and the tool registry (the adapter registers its sign-in tool there and the stock MCP
 * client its tools); `parts` also holds DSH's MCP client.
 */
export async function openHost(sdk, root, { tools = false } = {}) {
  const host = await openHostWith(root, { importPart: importPart(sdk), plugins: tools ? DSH.toolPlugins : [], parts: [DSH.mcpClient] })
  // The registry's module namespace carries its Cordis injection declaration.
  if (tools) await host.ctx.plugin(await importPart(sdk)(DSH.nativeRegistry)).await()
  return host
}

/** A fresh temp root removed by `scope`'s cleanup (dsh-test-support's guarded delete). */
export const tempRoot = (scope, prefix = FIXTURE.tempPrefix) => tempRootWith(scope, prefix)

/**
 * The temp HOME to sweep as well (R-SEC-02: no secret in any home file), only when it is a dedicated
 * directory below the canonical temp dir, never the temp dir itself, so a shared TMPDIR's unrelated
 * trees are not swept.
 */
export function sweepableHome() {
  const home = process.env.HOME
  const base = canonicalTmp()
  return home !== undefined && home.startsWith(base + path.sep) ? [home] : []
}

export { logText } from 'dsh-test-support/dsh-host'
