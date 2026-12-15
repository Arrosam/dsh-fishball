/**
 * The consultant preset's only plugin (cordis.patch.yml `preset-fishball-consultant`). The preset has
 * no tool plugins, and this hides every tool the consultant subagent would otherwise inherit from the
 * host (global tools such as working_directory). Fishball's manager tools are registered on the
 * manager Agent's own scope, which a spawned child does not inherit, so they are never visible.
 * Restricting with an empty allow list is DSH's scoped tool restriction (dsh-tools restrict): it
 * applies to every Agent bound to this preset and lasts as long as the preset revision.
 */
export const name = 'fishball-consultant-advisor'
export const inject = ['tools']

// A deployment executor can supply its own tools (PTC advertises run_code even with no
// definitions). Own both model visibility and raw dispatch at the consultant preset scope.
const TOOL_DENIAL = 'The advisory-only consultant cannot execute tools.'
const ADVISORY_EXECUTOR = Object.freeze({
  describe() { return { schemas: [], knownNames: [] } },
  async execute() { throw new Error(TOOL_DENIAL) },
})

export function apply(ctx) {
  ctx.tools.restrict({ allow: [] })
  ctx.tools.setExecutor(ADVISORY_EXECUTOR)
}
