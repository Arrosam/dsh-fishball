/**
 * The one place that binds the name-shadowing cases to the modules under test (ARCH §2.6, §3; the
 * implementation's composition note relayed by the lead, 2026-12-10):
 *
 * - `src/contrib/index.js`: `createContributions(ports)` → `{service, provide, list, call, shadows}`, where
 *   `shadows` is `{register(ctx, def), exposed(name), call(name, args, context, options), rows()}` (no service);
 * - `src/overrides/index.js`: `createToolOverrides({contributions})` → `{service, provide(ctx), list()}`;
 * - `src/mcp/tools/index.js`: `createCoreTools({…ports, contributions})` → `populate(server, caller)`.
 *
 * The cases see the two services as plugins do, `list()` (the owner view) and the core tools' MCP face (a fake
 * server's `tools/list` and `tools/call` handlers); nothing else of these modules is read.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { resolveRuntimePackages } from '../pairs/subject.mjs'
import { SUBJECT } from './constants.mjs'

/** `file` bound to `sdk`, with `name` exported. */
async function bound(sdk, file, name) {
  assert.ok(fs.existsSync(file), `${path.relative(REPO, file)} does not exist`)
  resolveRuntimePackages()
  const mod = await importBound(sdk, file)
  assert.equal(typeof mod[name], 'function', `${path.relative(REPO, file)} exports no ${name}`)
  return mod[name]
}

/** The three factories bound to `sdk`. */
export async function factories(sdk) {
  const [createContributions, createToolOverrides, createCoreTools] = await Promise.all([
    bound(sdk, SUBJECT.contributions, SUBJECT.contributionsFactory),
    bound(sdk, SUBJECT.overrides, SUBJECT.overridesFactory),
    bound(sdk, SUBJECT.coreTools, SUBJECT.coreToolsFactory),
  ])
  return { createContributions, createToolOverrides, createCoreTools }
}
