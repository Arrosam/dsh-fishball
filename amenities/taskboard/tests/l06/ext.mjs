/**
 * L06 task board world ops: the C07 ops (fake core call switches, S04 scripts, bridge counts) plus the L06
 * fake core's stopActivity/archiveTask switches, recorded calls, unified event log (with the stored board's
 * closing journal and task row at each call), and the board port's standing.
 */
import { ops as c07Ops } from '../c07/ext.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { s04State } from '../s04/fake-core-sessions.mjs'
import { L06_BOARD as B } from './names.mjs'

const S = () => coreState[B.stateKey]
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))

export const ops = (input) => {
  const { ctx } = input
  // Share a read-only snapshot of the board's stored document with the fake core row (same child process).
  globalThis.__l06BoardDoc = () => { try { return clone(ctx.storage.domain.get(B.boardDomain).global.get()) } catch { return null } }
  return {
    ...c07Ops(input),
    /** Set the stopActivity / archiveTask member shape (`member`) and answer script (`answer`); omitted parts unchanged. */
    l06Set({ stop, archive } = {}) {
      const s = S()
      if (stop !== undefined) {
        if (stop.member !== undefined) s.stop.member = stop.member
        if (stop.answer !== undefined) s.stop.answer = stop.answer
      }
      if (archive !== undefined) {
        if (archive.member !== undefined) s.archive.member = archive.member
        if (archive.answer !== undefined) s.archive.answer = archive.answer
      }
      return true
    },
    /** Back to the default: both members present answering ok, every held answer let go. */
    l06Reset() {
      const s = S()
      s.stop = { member: B.memberKind.present, answer: { kind: B.answer.ok } }
      s.archive = { member: B.memberKind.present, answer: { kind: B.answer.ok } }
      for (const release of s.holds.splice(0)) release()
      return true
    },
    l06Events: ({ from = 0 } = {}) => S().events.slice(from),
    l06EventCount: () => S().events.length,
    l06Held: () => S().holds.length,
    l06Release() { const go = S().holds.splice(0); for (const release of go) release(); return go.length },
    l06InputCalls: ({ from = 0 } = {}) => (s04State().inputCalls ?? []).slice(from),
    l06Standing({ taskId }) {
      const port = s04State().port
      return clone(port?.taskStanding?.(taskId) ?? null)
    },
    l06Bound({ taskId }) { return s04State().port?.taskSessionIdFor?.(taskId) ?? null },
    /** Bind a real DSH task Session through the board's stand-in port and expose that port to the fake core's guard. */
    async l06BindTaskSession({ taskId, sessionId }) {
      const port = s04State().port
      if (!port) return null
      coreState.taskPort = port
      return clone(await port.bindTaskSession({ taskId, taskSessionId: sessionId }))
    },
    l06BoardDoc() {
      try { return clone(ctx.storage.domain.get(B.boardDomain).global.get()) } catch { return null }
    },
  }
}
