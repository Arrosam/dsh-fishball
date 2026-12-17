/** Exercise core's real manager composition, not a hand-ordered pair of providers. */
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { packageByName, WORKSPACE_ROOT } from 'fishball-test-helpers/packages'
import { installLoader, loadCaller } from '../manager/traced-receiver.mjs'
import { executeTool, ManagerHostWorld, openHost, openSdk } from '../manager/ptc-host.mjs'
import { CONTRACT } from './constants.mjs'
import { childBase, skModules } from './harness.mjs'

export const CORE = packageByName('fishball-core')
const HOST = Object.freeze({
  agent: 'dsh-agent', loader: 'dsh-tool-skill', caller: 'fbtest-standard-skills', main: './main',
  preStep: 'agent/pre-step', enter: 'enter', catalog: 'skill-catalog', skill: 'skill',
  scratch: path.join(WORKSPACE_ROOT, '.runtime', 'skill-fixtures'),
  copy: Object.freeze(['src', 'contracts', 'package.json']),
})

// Link probes and mutation attempts must never endanger the checkout. Keep the disposable
// package under the workspace so its peers resolve through the normal SDK binder.
export async function packageCopy(t) {
  await mkdir(HOST.scratch, { recursive: true })
  const dir = await mkdtemp(path.join(HOST.scratch, CORE.name))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const part of HOST.copy) await cp(path.join(CORE.abs, part), path.join(dir, part), { recursive: true })
  return dir
}

// The native model catalog is a pre-step message, not a system prompt section.
export async function catalogs(agent) {
  const messages = []
  const input = { agent, messages, signal: new AbortController().signal }
  const decision = await agent.dispatch.waterfall(HOST.preStep, input, async () => ({ kind: HOST.enter, messages }))
  return decision.messages.filter(({ source }) => source.kind === HOST.catalog)
}

export async function invokeSkill(agent, name) {
  return (await executeTool(agent, HOST.skill, { name }, ManagerHostWorld.callBudgetMs)).result
}

/** The scoped skill harness's home and SDK, with DSH's session host for real resume and prompts.
 * Only the core row registers Fishball providers. No host filesystem skill roots are mounted. */
export async function combined(t, { dirs, packageDir = CORE.abs } = {}) {
  dirs ??= await childBase(t)
  const { home } = dirs
  const sdk = await openSdk(t)
  const { registry } = await skModules()
  const { assembleContextFor } = await sdk.host(HOST.agent)
  const main = await importBound(path.join(packageDir, CORE.manifest.exports[HOST.main]))
  const { ctx, close } = await openHost(sdk, home)
  t.after(close)
  await installLoader(ctx)
  await ctx.plugin(registry.SkillRegistry).await()
  await ctx.plugin(await sdk.host(HOST.loader), {}).await()

  async function mount() {
    const row = ctx.plugin(main, {})
    await row.await()
    const { instance: { manager } } = await loadCaller(ctx, HOST.caller)
    const agent = ctx.agents.get(await manager.ensureSession())
    assert.ok(agent, 'expected a live manager')
    const execute = (name, args) => {
      const tool = ctx.tools.get(name, agent)
      assert.ok(tool, 'missing manager tool: ' + name)
      return tool.execute(args, { agent, signal: new AbortController().signal })
    }
    return {
      agent,
      dispose: () => row.dispose(),
      call: (op, args = {}) => execute(CONTRACT.tool[op], args),
      // The host can discover and load providers independently of the model-facing loader.
      snapshot: () => ctx.skills.snapshot({ scope: agent }),
      load: (name) => ctx.skills.get(name, { scope: agent }),
      prompt: () => agent.ctx.systemPrompt.assemble(assembleContextFor(agent)),
    }
  }
  return { ctx, mount, dirs }
}
