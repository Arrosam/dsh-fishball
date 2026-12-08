/**
 * Deep-freeze assertions for frozen vocabularies and contract objects.
 *
 * FrozenObjectHelper reports every reachable object that is not frozen (`a.b`, arrays as `a[0]`);
 * functions are leaves it does not judge. FrozenDataHelper is the stricter "data only" variant: a
 * function anywhere is reported too, then the common walk runs. `deepFreeze` makes shared test data
 * pass them, so a case that mutates fixture data shared with other cases fails at once.
 */
import assert from 'node:assert/strict'

export const FROZEN = Object.freeze({ functionMark: ' (a function)', notFrozen: ' is not deeply frozen' })

export class FrozenObjectHelper {
  /** Paths of every object reachable from `value` (named `at`) that is not frozen. */
  unfrozen(value, at) {
    if (value === null || typeof value !== 'object') return []
    const own = Object.isFrozen(value) ? [] : [at]
    return [...own, ...Object.entries(value).flatMap(([key, child]) => this.unfrozen(child, Array.isArray(value) ? `${at}[${key}]` : `${at}.${key}`))]
  }

  assertDeepFrozen(value, name) { assert.deepEqual(this.unfrozen(value, name), [], name + FROZEN.notFrozen) }
}

export class FrozenDataHelper extends FrozenObjectHelper {
  unfrozen(value, at) { return typeof value === 'function' ? [at + FROZEN.functionMark] : super.unfrozen(value, at) }
}

/** Ready instances: `frozenObjects` (functions allowed) and `frozenData` (no function anywhere). */
export const frozenObjects = new FrozenObjectHelper()
export const frozenData = new FrozenDataHelper()

/**
 * Freezes `value` and every object reachable from it, in place, and answers it. An already frozen
 * object is still walked (it may hold unfrozen children); `seen` stops a cycle.
 */
export function deepFreeze(value) {
  // One argument only, so `array.map(deepFreeze)` is safe; the walk keeps its own `seen` set.
  const seen = new WeakSet()
  const walk = (node) => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    Object.freeze(node)
    for (const child of Object.values(node)) walk(child)
  }
  walk(value)
  return value
}
