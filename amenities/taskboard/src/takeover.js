/**
 * Taking over DSH's native /goal (goal-takeover.md) and the two launch gates.
 *
 * What rc.3 allows a plugin to do, and what this row does:
 * - The native round driver (`goal-round-driver`, the only thing that wakes a session for a goal)
 *   and the Web Goal bar (`ui-goal`) are root rows: this package's bundle patch disables both.
 * - `/goal` and the goal tools are also mounted inside agent presets, whose rows a bundle patch
 *   cannot address one by one (a preset's plugin list is one config value). So in every agent's
 *   own scope this row shadows `/goal` with a stand-in that points to the task board, denies the
 *   three goal tools, and blanks their `tool:goal` guidance.
 * - The `goal` service itself stays: preset rows inject it, and removing it would leave those
 *   presets pending and refuse every new agent. Without its driver nothing it records can run.
 *   Owner RPC writes to goal records therefore remain possible; this is reported, not hidden.
 * The goal gate is evaluated, not assumed: the loader must show both rows disabled, and each agent
 * must resolve `/goal` to the stand-in and none of the goal tools. The human-first gate holds
 * only on an agent loop whose admission order was verified (HOST.verifiedLoop).
 */
import { createRequire } from 'node:module'
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands/brand'
import { GOAL, HOST } from './constants.js'

export const MISSING = Object.freeze({
  loader: 'the plugin loader is not visible, so the native Goal rows cannot be checked',
  driver: 'the native Goal round driver is still enabled',
  bar: 'the Web Goal bar is still enabled',
  command: 'an agent still resolves /goal to the native command',
  tools: 'an agent still has a native goal tool',
  loop: (version) => 'the agent loop ' + version + ' is not the version whose human-first admission order was verified',
})

/**
 * What still keeps native Goal reachable. Each native row must be found and disabled: a row that is
 * absent, renamed or enabled is not proof (it may run elsewhere or under another id).
 */
export function nativeRows(ctx) {
  const loader = ctx.get(HOST.loader)
  if (typeof loader?.entries !== 'function') return { missing: [MISSING.loader] }
  const entries = [...loader.entries()]
  const missing = []
  for (const [key, name] of Object.entries(HOST.goalRows)) {
    const rows = entries.filter((entry) => entry.options?.name === name)
    if (rows.length === 0 || rows.some((entry) => !entry.disabled)) missing.push(MISSING[key])
  }
  return { missing }
}

/**
 * The installed agent loop's version, read once. The loop is not this row's peer, so it is found
 * beside one that is (both live in the running DSH's own node_modules).
 */
export function loopVersion(ctx) {
  // Resolved both from the composition's base (the profile DSH loads rows from) and beside this
  // row's own peer; a plugin-local copy could answer for itself, so the two must agree.
  const read = (from) => { try { return createRequire(from)(HOST.loopManifest).version } catch { return undefined } }
  let peer
  try { peer = import.meta.resolve(HOST.loopAnchor) } catch { return undefined }
  const versions = [ctx.baseUrl, peer].filter(Boolean).map(read)
  return versions.length > 0 && versions.every((version) => version !== undefined && version === versions[0]) ? versions[0] : undefined
}

/**
 * Shadow the native Goal entry points in one agent's scope. Returns what failed to be shadowed.
 * @param agentCtx - the agent's own scoped context (removed with the agent).
 */
export function shadowGoal(agentCtx, agent) {
  const missing = []
  try {
    agentCtx.commands.register({
      definitionId: CommandDefinitionId(GOAL.definitionId), name: GOAL.command, description: GOAL.description,
      input: { hint: GOAL.hint },
      handler: () => ({ kind: 'success', text: GOAL.answer }),
    })
  } catch { /* checked below */ }
  const present = GOAL.tools.filter((name) => agentCtx.tools.get(name, agent) !== undefined)
  if (present.length > 0) {
    try { agentCtx.tools.restrict({ deny: present }) } catch { /* checked below */ }
  }
  try { agentCtx.systemPrompt.section({ name: HOST.goalSection, order: agentCtx.systemPrompt.getSectionOrder('TOOL_GOAL'), text: '' }) } catch { /* only guidance */ }
  if (agentCtx.commands.find(agent, GOAL.command)?.definitionId !== GOAL.definitionId) missing.push(MISSING.command)
  if (GOAL.tools.some((name) => agentCtx.tools.get(name, agent) !== undefined)) missing.push(MISSING.tools)
  return missing
}