/**
 * One cleanup stack per node:test case, run last in first out from a single `t.after`, so a host
 * closes before the peer it talks to stops and before its temp folder is removed. Every cleanup runs;
 * the first error is rethrown.
 */
export function cleanups(t) {
  const stack = []
  t.after(async () => {
    const errors = []
    for (const fn of stack.reverse()) { try { await fn() } catch (error) { errors.push(error) } }
    if (errors.length > 0) throw errors[0]
  })
  return { defer: (fn) => { stack.push(fn) } }
}
