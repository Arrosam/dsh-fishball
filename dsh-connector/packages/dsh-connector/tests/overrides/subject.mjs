/**
 * The one place that binds the override cases to the modules under test (relayed seam, 2026-12-05):
 *
 * - `src/overrides/index.js`: `createToolOverrides({logger, disabled, timeoutMs})` →
 *   `{service, provide(ctx), list(), run(tool, context, body), close()}`, and `OVERRIDES_API`;
 * - `src/mcp/tools/index.js`: `createCoreTools({…ports, overrides})` → `populate(server, caller)`.
 *
 * Nothing else of either module is read; the cases see the service, `list()` and the core tools'
 * MCP face (a fake server's `tools/list` and `tools/call` handlers).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'
import { linkContractForSourceRun } from 'dsh-connector-test-helpers/runner/links'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { resolveRuntimePackages } from '../pairs/subject.mjs'
import { SUBJECT } from './constants.mjs'

/** `file` bound to `sdk`, with `names` exported. */
async function bound(sdk, file, names) {
  assert.ok(fs.existsSync(file), `${path.relative(REPO, file)} does not exist`)
  linkContractForSourceRun()
  resolveRuntimePackages()
  const mod = await importBound(sdk, file)
  for (const name of names) assert.notEqual(mod[name], undefined, `${path.relative(REPO, file)} exports no ${name}`)
  return mod
}

export const overridesModule = (sdk) => bound(sdk, SUBJECT.overrides, [SUBJECT.overridesFactory, SUBJECT.overridesApi])
export const coreToolsModule = (sdk) => bound(sdk, SUBJECT.coreTools, [SUBJECT.coreToolsFactory])
