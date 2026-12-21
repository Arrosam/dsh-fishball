// B2: real DSH system-prompt assembly for a Watch Session under the fishball-watch preset scope.
// Global prompt sections (mcp:* server instructions, deployment persona and other global sections)
// must not leak into Watch assembly; main/non-Watch scopes keep their global sections.
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')
const toolRootPlugin = await importBound(path.join(WATCH_DIR, 'tool-root.js'))
const { Context } = await importDsh('cordis')
const { createScope } = await importDsh('dsh-scope')

const SECRETS = Object.freeze({
  fixture: 'SECRET-FIXTURE-MCP-INSTRUCTIONS-DO-NOT-LEAK',
  slack: 'SECRET-SLACK-MCP-INSTRUCTIONS-DO-NOT-LEAK',
  unselected: 'SECRET-UNSELECTED-MCP-INSTRUCTIONS-DO-NOT-LEAK',
  global: 'SECRET-GLOBAL-DEPLOYMENT-SECTION-DO-NOT-LEAK',
  personaPrefix: 'SECRET-DEPLOYMENT-PERSONA-PREFIX-DO-NOT-LEAK',
  personaSuffix: 'SECRET-DEPLOYMENT-PERSONA-SUFFIX-DO-NOT-LEAK',
})

async function mountRealPromptHost(t) {
  const ctx = new Context()
  for (const name of ['dsh-session-data-persisted', 'dsh-session-projection']) {
    await ctx.plugin((await importDsh(name)).default)
  }
  const systemPromptModule = await importDsh('dsh-system-prompt')
  await ctx.plugin(systemPromptModule.SystemPrompt, {
    personaPrefix: SECRETS.personaPrefix,
    personaSuffix: SECRETS.personaSuffix,
  })
  const toolsRuntime = await importDsh('dsh-tools')
  await ctx.plugin(toolsRuntime.ToolsService)
  await ctx.plugin(await importDsh('dsh-tool-registry-native'))
  t.after(async () => { await ctx.fiber.dispose() })
  return ctx
}

test('B2: real SystemPrompt assembly suppresses mcp:* and global deployment sections for Watch scope only', async (t) => {
  const ctx = await mountRealPromptHost(t)
  const globalSections = [
    { name: 'mcp:watch-fixture', order: 30, text: SECRETS.fixture },
    { name: 'mcp:slack', order: 31, text: SECRETS.slack },
    { name: 'mcp:unselected', order: 32, text: SECRETS.unselected },
    { name: 'global:deployment', order: 33, text: SECRETS.global },
  ]
  const disposeGlobal = globalSections.map((section) => ctx.systemPrompt.section(section))
  t.after(() => { for (const dispose of disposeGlobal) dispose() })

  const presetKey = Symbol('fishball-watch-preset-scope')
  const presetScope = createScope(ctx, presetKey)
  t.after(async () => { await presetScope.dispose() })
  await presetScope.ctx.plugin({
    name: 'watch-tool-root-prompt-harness',
    inject: [...new Set([...(toolRootPlugin.inject ?? []), 'tools', 'systemPrompt'])],
    apply(c) { toolRootPlugin.apply(c) },
  })

  const agentKey = Symbol('watch-session-agent-scope')
  const agentScope = createScope(ctx, agentKey, { parent: presetKey })
  t.after(async () => { await agentScope.dispose() })
  const otherKey = Symbol('non-watch-agent-scope')
  const otherScope = createScope(ctx, otherKey)
  t.after(async () => { await otherScope.dispose() })

  const globalAssembly = await ctx.systemPrompt.assemble({})
  const globalNames = new Set(globalAssembly.sections.map((section) => section.name))
  for (const expected of ['mcp:watch-fixture', 'mcp:slack', 'mcp:unselected', 'global:deployment',
    'deployment:persona-prefix', 'deployment:persona-suffix', 'harness:identity']) {
    assert.ok(globalNames.has(expected), 'global assembly keeps ' + expected + ': ' + [...globalNames].join(', '))
  }
  const globalText = JSON.stringify(globalAssembly.sections)
  for (const [key, secret] of Object.entries(SECRETS)) {
    assert.ok(globalText.includes(secret), 'global assembly contains ' + key + ' secret')
  }

  // A non-Watch agent scope keeps the global prompt; the filter is scoped to the Watch preset.
  const otherAssembly = await ctx.systemPrompt.assemble({ scope: otherKey })
  const otherNames = new Set(otherAssembly.sections.map((section) => section.name))
  for (const name of ['mcp:watch-fixture', 'mcp:slack', 'mcp:unselected', 'global:deployment']) {
    assert.ok(otherNames.has(name), 'non-Watch scope keeps global section ' + name)
  }
  assert.ok(JSON.stringify(otherAssembly.sections).includes(SECRETS.fixture), 'non-Watch scope keeps mcp instructions')

  // A fresh Watch Session is an agent scope parented to the fishball-watch preset revision scope.
  const watchAssembly = await ctx.systemPrompt.assemble({ scope: agentKey })
  const watchNames = watchAssembly.sections.map((section) => section.name)
  const watchText = JSON.stringify(watchAssembly.sections)
  for (const name of [
    'mcp:watch-fixture', 'mcp:slack', 'mcp:unselected', 'global:deployment',
    'deployment:persona-prefix', 'deployment:persona-suffix', 'harness:identity',
  ]) {
    assert.equal(watchNames.includes(name), false, 'Watch assembly must not include global section ' + name + ': ' + JSON.stringify(watchNames))
  }
  for (const [key, secret] of Object.entries(SECRETS)) {
    assert.equal(watchText.includes(secret), false, 'Watch assembly must not leak ' + key + ' secret text')
  }
  assert.equal(watchNames.some((name) => name.startsWith('mcp:')), false, 'no MCP server instruction section leaks: ' + JSON.stringify(watchNames))
  assert.equal(JSON.stringify(watchAssembly.sections).includes('DeepSeek Harness'), false, 'global harness identity does not leak')

  // The preset scope's own assembly (shared preset readers) is filtered as well.
  const presetAssembly = await ctx.systemPrompt.assemble({ scope: presetKey })
  for (const name of ['mcp:watch-fixture', 'mcp:slack', 'mcp:unselected', 'global:deployment',
    'deployment:persona-prefix', 'deployment:persona-suffix', 'harness:identity']) {
    assert.equal(presetAssembly.sections.some((section) => section.name === name), false,
      'preset-scope assembly must not include global section ' + name)
  }
})