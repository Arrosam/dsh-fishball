/** A traced receiver as Cordis hands it: `ctx` names the calling package and owns effects. */
export function receiverOf(pkg) {
  const effects = new Set()
  const ctx = {
    fiber: { entry: { options: { name: pkg } } },
    effect(fn) { const cleanup = fn(); effects.add(cleanup); return () => { if (effects.delete(cleanup)) cleanup() } },
  }
  return { ctx, unload: () => { for (const cleanup of [...effects]) { effects.delete(cleanup); cleanup() } } }
}
