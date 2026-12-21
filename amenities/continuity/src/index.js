import { followCore } from 'fishball-shared/instance-follower'
import { renderFullState, renderNewBriefs, renderSpaceIndex } from './context.js'
import { loadOpsState, resolveRuntime } from './sources.js'

export const name = 'dsh-fishball-continuity'
export const inject = []
export const SERVICE = 'fishballContinuity'

export const CONTEXT_NAMES = Object.freeze({
  fullState: 'dsh-fishball-continuity:full-state',
  spaceIndex: 'dsh-fishball-continuity:space-index',
  projectBriefs: 'dsh-fishball-continuity:project-briefs',
})

const SETTLED_ATTEMPTS = new Set(['assistant/message', 'assistant/attempt'])
const completedCompaction = event => event?.type === 'compaction/end' && event.data?.error === undefined

/**
 * Same journal replay semantics as fishball-taskboard's memo reminder: a
 * restart between compaction and the next admitted attempt recovers pending;
 * any later settled model attempt proves that reminder was already spent.
 */
export function pendingCompactionSeq(session) {
  const events = session.snapshotEvents()
  const boundary = events.findLast(event => completedCompaction(event) || SETTLED_ATTEMPTS.has(event.type))
  return boundary !== undefined && completedCompaction(boundary) ? boundary.seq : undefined
}

/**
 * Bind to Fishball's public instance follower, contribute only inside the
 * manager setup scope, and never touch fishball-core/node_modules.
 */
export function apply(ctx, config = {}) {
  const runtime = resolveRuntime(ctx, config)
  ctx.provide(SERVICE, Object.freeze({ name, pendingCompactionSeq }))
  const logger = ctx.logger?.(name)
  followCore(ctx, (instance) => {
    const { manager } = instance
    return manager.registerSetup(name, (agentCtx, live) => {
      const prompt = agentCtx.systemPrompt
      let pending = pendingCompactionSeq(live.session)
      let initial = true
      const seen = new Map()
      const pendingSeen = new Map()

      prompt.context({
        name: CONTEXT_NAMES.fullState,
        order: 219,
        required: true,
        interpolate: false,
        text: (assembly) => {
          if (pending === undefined || assembly?.signal?.aborted === true) return ''
          try { return renderFullState(loadOpsState(runtime), { compactionSeq: pending, limits: runtime.limits }) }
          catch (error) {
            return `[fishball-continuity:full-state unavailable: ${error instanceof Error ? error.message : String(error)}；请用 taskboard_read 与 read 回读原文。]`
          }
        },
      })

      prompt.context({
        name: CONTEXT_NAMES.spaceIndex,
        order: 221,
        required: true,
        interpolate: false,
        text: (assembly) => {
          if (assembly?.signal?.aborted === true) return ''
          try { return renderSpaceIndex(loadOpsState(runtime), runtime.limits) }
          catch { return '' }
        },
      })

      prompt.context({
        name: CONTEXT_NAMES.projectBriefs,
        order: 222,
        required: true,
        interpolate: false,
        text: (assembly) => {
          if ((pending === undefined && !initial) || assembly?.signal?.aborted === true) return ''
          try {
            const rendered = renderNewBriefs(loadOpsState(runtime), seen, runtime.limits)
            for (const item of rendered.delivered) {
              pendingSeen.set(item.key, Math.max(pendingSeen.get(item.key) ?? 0, item.revision))
            }
            return rendered.text
          } catch { return '' }
        },
      })

      agentCtx.on('session/event', (session, event) => {
        if (session !== live.session) return
        if (completedCompaction(event)) pending = event.seq
      })
      agentCtx.on('agent/assistant-stream', ({ agent, frame }) => {
        if (agent !== live || frame?.type !== 'start') return
        pending = undefined
        initial = false
        for (const [key, revision] of pendingSeen) seen.set(key, Math.max(seen.get(key) ?? 0, revision))
        pendingSeen.clear()
      })
    })
  }, () => logger?.warn?.('fishball-core-missing: dsh-fishball-continuity is idle until a compatible fishball-core is available'))
}

export { SegmentCompactionEngine, selectCompactableRangeByTurns } from './engine.js'
export * from './budget.js'
export * from './errors.js'
export * from './context.js'
