/**
 * A stand-in for the task board as core's main identity sees it: a row that attaches when `fishballInstance` is provided and
 * says main's drawing at once, and says null when it detaches, so also while the DSH stops (docs/project-icon.md "Main identity
 * to core and the connector", "Clearing"). `config.value`: the drawing, a versioned clear or null.
 */
export const name = 'fbtest-board-row'
export const inject = ['fishballInstance']
export function apply(ctx, { value }) {
  const { mainIcon } = ctx.fishballInstance
  mainIcon.set(value)
  ctx.effect(() => () => mainIcon.set(null))
}
