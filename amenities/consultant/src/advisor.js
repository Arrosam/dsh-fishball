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

export function apply(ctx) {
  ctx.tools.restrict({ allow: [] })
}
