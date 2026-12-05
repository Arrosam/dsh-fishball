// The shim moved to dsh-test-support (shared with the connector and instance helpers); kept here for
// existing imports, with the small page tools only Fishball's pages use.
export * from 'dsh-test-support/react-shim'
export { deferred } from 'dsh-test-support/wait'

/** A disposer that runs `fn` once, however often it is called. */
export function idempotent(fn) {
  let done = false
  return () => { if (done) return; done = true; fn() }
}

/**
 * The disposer of an effect's result, as Cordis's `ctx.effect` takes it: a function, an iterable of
 * functions (disposed in reverse order), or nothing. Idempotent.
 */
export function effectDisposer(effect) {
  if (typeof effect === 'function') return idempotent(effect)
  if (effect && typeof effect[Symbol.iterator] === 'function') { const all = [...effect]; return idempotent(() => { for (const fn of all.reverse()) fn?.() }) }
  return () => {}
}
