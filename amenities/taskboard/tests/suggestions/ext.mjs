/**
 * World ops of the next-steps rows over ../system/ext.mjs: the main session's model, a failing board write, an older board,
 * and DSH's own archive events. The fake core keeps the archive set itself, so here it tells of a change as DSH's workspace
 * registry does (dsh-workspace Events): `session-archived` after the set changed, `session-unarchiving` before.
 */
import { ops as baseOps } from '../system/ext.mjs'
import { FAKE_CORE, STORE } from '../system/constants.mjs'

const ARCHIVE = Object.freeze({ archived: 'workspace/session-archived', unarchiving: 'workspace/session-unarchiving' })

function announceArchive(ctx) {
  const archived = globalThis[FAKE_CORE.stateKey]?.ps1?.archived
  if (!archived) return
  const set = Set.prototype
  archived.add = (sessionId) => {
    const known = archived.has(sessionId)
    set.add.call(archived, sessionId)
    if (!known) void ctx.parallel(ARCHIVE.archived, { sessionId })
    return archived
  }
  archived.delete = (sessionId) => {
    if (archived.has(sessionId)) void ctx.parallel(ARCHIVE.unarchiving, { sessionId })
    return set.delete.call(archived, sessionId)
  }
}

export const ops = (input) => {
  const { ctx, world } = input
  const board = () => ctx.storage.domain.get(STORE.domain).global
  announceArchive(ctx)
  return {
    ...baseOps(input),
    /** The owner restores a session from DSH's own list: the listeners settle first, then the archive set changes, untold. */
    async sugNativeUnarchive({ sessionId }) {
      await ctx.parallel(ARCHIVE.unarchiving, { sessionId })
      return Set.prototype.delete.call(globalThis[FAKE_CORE.stateKey].ps1.archived, sessionId)
    },
    /** The session's own model choice, as DSH's model picker records it. */
    async sugSelectModel({ sessionId, selection }) {
      const { model } = await world.agentOf(sessionId)
      model.select(selection)
      return model.current()
    },
    /** Whether the session has a live Agent in this process. */
    sugLive: ({ sessionId }) => ctx.agents.get(sessionId) !== undefined,
    /** From now on every write of the board's storage rejects (a disk failure). */
    sugFailWrites() {
      Object.defineProperty(board(), 'set', { configurable: true, value: async () => { throw new Error('fbtest disk full') } })
      return true
    },
    /** The stored board as saved before next steps existed: no `suggestions` record. Answers whether it had one. */
    async sugStrip() {
      const { suggestions, ...older } = board().get()
      await board().set(older)
      return suggestions !== undefined
    },
  }
}
