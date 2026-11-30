/**
 * Test-only worker extension for the SESSION-PRESETS system rows (presets-cases.mjs):
 * - `overlayRows()`: fixture presets declared as DSH declares any preset (a `@deepseek-ai/dsh-agent-preset`
 *   row): one with a name, a description, an enabled row and a disabled row; one bare (no name, no
 *   description); one whose only plugin cannot load (DSH reports it broken);
 * - `ops()`: read-only views of DSH's own preset registry (the requirement's source: list(), defaultId,
 *   compositionInventory()) and of the preset a session records, as oracles; and
 *   dshConnectorSessions.start called as a plugin would. No connector module is imported.
 */
import { PRESETS_SYS as S } from './presets-constants.mjs'

export function overlayRows() {
  const row = (preset, plugins, extra = {}) => ({ id: S.rowPrefix + preset, name: S.dsh.presetPackage, config: { id: preset, order: S.order, plugins, ...extra } })
  return [
    row(S.preset.named, [{ id: S.rowPrefix + 'time', name: S.dsh.timePackage }, { id: S.rowPrefix + 'ask-off', name: S.dsh.askPackage, disabled: true }], { name: S.named.name, description: S.named.description }),
    row(S.preset.bare, [{ id: S.rowPrefix + 'bare-time', name: S.dsh.timePackage }]),
    row(S.preset.broken, [{ id: S.rowPrefix + 'missing', name: S.dsh.missingPackage }]),
  ]
}

export function ops({ ctx, agentOf, plain, errorInfo }) {
  return {
    /** DSH's preset roster as the registry answers it (list(), defaultId, compositionInventory()). */
    async presetRoster() {
      const registry = ctx.get(S.dsh.registry)
      return plain({ list: await registry.list(), defaultId: registry.defaultId, inventory: await registry.compositionInventory() })
    },
    /** The preset a session records (DSH's own reading of its log), or null. */
    async sessionPreset({ sessionId }) {
      const agent = await agentOf(sessionId)
      return ctx.get(S.dsh.registry).presetForSession(agent.session) ?? null
    },
    /** dshConnectorSessions.start for `principalKey` with `args` and no afterManaged, as a plugin calls it. */
    async presetServiceStart({ principalKey, args }) {
      try { return { value: plain(await ctx.get(S.dsh.connectorSessions).start({ principalKey, args })) } } catch (e) { return { threw: errorInfo(e) } }
    },
  }
}
