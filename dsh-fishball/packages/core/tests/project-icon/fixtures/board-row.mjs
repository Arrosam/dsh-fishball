/**
 * A stand-in for the task board as core's main identity sees it: a row that attaches when `fishballInstance` is provided and
 * says main's drawing at once, and says null when it detaches, so also while the DSH stops (docs/project-icon.md "Main identity
 * to core and the connector", "Clearing"). `config.value`: the drawing, a versioned clear or null; `config.afterMs`: a board
 * slow to open its store, which says it that long after it attached (0: while it attaches).
 */
export const name = 'fbtest-board-row'
export const inject = ['fishballInstance']
export function apply(ctx, { value, afterMs }) {
  const { mainIcon } = ctx.fishballInstance
  const say = () => mainIcon.set(value)
  const slow = afterMs > 0 ? setTimeout(say, afterMs) : say()
  ctx.effect(() => () => { clearTimeout(slow); mainIcon.set(null) })
}
