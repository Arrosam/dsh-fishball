/**
 * Status-lights system world ops (child side of ../status-lights-system.test.mjs, a booted DSH with core): core's ops
 * plus DSH's own projection read, the session controller's `projections` remote (what the page's refreshProjections
 * asks), and whether the session is in memory, so a case can tell a live read from a cold one. Harness only.
 */
import { ops as coreOps } from '../support/core-world-ext.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export function ops(input) {
  const { ctx } = input
  return {
    ...coreOps(input),
    async projections({ sessionId }) {
      const live = ctx.sessions.get(sessionId) !== undefined
      return { live, read: await ctx.sessionController.projections({ sessionId }, new AbortController().signal) }
    },
  }
}
