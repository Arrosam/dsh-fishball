/**
 * Disposers as Cordis takes them from an effect: `idempotent(fn)` runs `fn` at most once however often
 * it is called; `effectDisposer(effect)` turns an effect's result (a function, an iterable of functions
 * disposed in reverse order, or nothing) into one idempotent disposer.
 */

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
