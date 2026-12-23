/**
 * World ops of the next-steps rows over ../system/ext.mjs: the main session's model, a failing board write, an older board,
 * and DSH's own archive events. The fake core keeps the archive set itself, so here it tells of a change as DSH's workspace
 * registry does (dsh-workspace Events): `session-archived` after the set changed, `session-unarchiving` before.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import { ops as baseOps } from '../system/ext.mjs'
import { FAKE_CORE, STORE } from '../system/constants.mjs'
import { SUG_ENV } from './names.mjs'

/** DSH's workspace registry: `env` set boots a host whose archive cannot be read until the op sugArchiveReadable. */
const REGISTRY = Object.freeze({ package: 'dsh-workspace', service: 'workspaceRegistry', member: 'archivedSessionIds', env: SUG_ENV.archiveUnreadable })
let archiveRead = () => { throw new Error('fbtest workspace registry not ready') }

/** Before DSH boots: the registry's archive member as a case sets it (DSH itself reads its state, not this member). */
export async function prepare() {
  if (!process.env[REGISTRY.env]) return
  const { WorkspaceRegistry } = await importRuntime(REGISTRY.package)
  Object.defineProperty(WorkspaceRegistry.prototype, REGISTRY.member, { configurable: true, get: () => archiveRead() })
}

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
    /** While `broken`, asking the live session for its model throws. */
    async sugBreakModel({ sessionId, broken }) {
      const { model } = await world.agentOf(sessionId)
      if (broken) Object.defineProperty(model, 'current', { configurable: true, value: () => { throw new Error('fbtest session not readable') } })
      else delete model.current
      return true
    },
    /** The archive becomes readable and names `sessionIds`, in DSH's registry and in core; Cordis then tells `times` times. */
    sugArchiveReadable({ sessionIds, times }) {
      archiveRead = () => [...sessionIds]
      for (const id of sessionIds) Set.prototype.add.call(globalThis[FAKE_CORE.stateKey].ps1.archived, id)
      for (let i = 0; i < times; i++) ctx.emit(ctx, 'internal/service', REGISTRY.service, ctx.get(REGISTRY.service))
      return true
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
