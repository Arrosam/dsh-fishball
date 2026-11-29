/**
 * Test-only worker extension for the RUNNING-SUBAGENTS system rows: drives DSH's own subagent
 * runtime and job registry, never a connector part. A held child is a real local subagent
 * (ctx.subagents.startActivation, so it enters its parent's subagentCatalog) whose model request
 * the fake model holds, so its agent stays running until the case releases it.
 */
import { randomUUID } from 'node:crypto'
import { RUNSUB } from './running-subagents-constants.mjs'

export function ops({ ctx, model, agentOf }) {
  const holds = (model.holds ??= new Map())
  const children = new Map()
  const jobs = new Map()
  const release = (sessionId) => { const resume = holds.get(sessionId); holds.delete(sessionId); resume?.() }
  return {
    /** The next model request of `sessionId` waits until releaseHeld. */
    holdModel({ sessionId }) { holds.set(sessionId, null); return true },
    modelHeld: ({ sessionId }) => typeof holds.get(sessionId) === 'function',
    releaseHeld({ sessionId }) { release(sessionId); return true },
    /** DSH's live agent status of a session (null: no live agent). */
    agentStatus: ({ sessionId }) => ctx.agents.get(sessionId)?.status ?? null,
    /** A subagent of `parentId` whose first model request is held; its id. */
    async spawnHeld({ parentId }) {
      const childId = randomUUID()
      holds.set(childId, null)
      try {
        const activation = await ctx.subagents.startActivation({
          ...RUNSUB.child, childId, parent: await agentOf(parentId), signal: new AbortController().signal,
          prompt: [{ type: RUNSUB.textBlock, text: RUNSUB.child.label }],
        })
        children.set(childId, activation.result)
        return childId
      } catch (error) {
        release(childId)
        throw error
      }
    },
    /** Lets a held child answer and waits for its activation to settle. */
    async finishHeld({ childId }) {
      release(childId)
      try { await children.get(childId) } finally { children.delete(childId) }
      return true
    },
    /** A running background job owned by `sessionId` (DSH's job registry); its id. */
    startJob({ sessionId }) {
      let settle
      const done = new Promise((resolve) => { settle = resolve })
      const id = ctx.get('jobs').start({
        kind: RUNSUB.job.kind, label: RUNSUB.job.label, owner: sessionId,
        run: () => ({ cancel: () => settle({ status: RUNSUB.job.killed }), done }),
      })
      jobs.set(id, settle)
      return id
    },
    jobStatus: ({ sessionId, jobId }) => ctx.get('jobs').list(sessionId).find((j) => j.id === jobId)?.status ?? null,
    finishJob({ jobId }) { jobs.get(jobId)?.({ status: RUNSUB.job.completed }); jobs.delete(jobId); return true },
  }
}
