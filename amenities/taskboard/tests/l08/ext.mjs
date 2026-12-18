/**
 * L08 task board world ops: the C07 ops (fake core call switches, S04 scripts, bridge counts) plus the L08 fake
 * core's reopen member switch, recorded calls, held answers and the stored board snapshots it reads.
 */
import { ops as c07Ops } from '../c07/ext.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { s04State } from '../s04/fake-core-sessions.mjs'
import { FAKE_CORE, STORE } from '../system/constants.mjs'
import { L08_BOARD as B } from './names.mjs'

const S = () => coreState[B.stateKey]
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const domain = (ctx) => ctx.storage.domain.get(STORE.domain)

export const ops = (input) => {
  const { ctx } = input
  globalThis.__l08BoardDoc = () => {
    try { return clone(domain(ctx).global.get()) } catch { return null }
  }
  return {
    ...c07Ops(input),
    l08Set({ member, answer } = {}) {
      const s = S()
      if (member !== undefined) s.reopen.member = member
      if (answer !== undefined) s.reopen.answer = answer
      return true
    },
    l08Reset() {
      const s = S()
      s.reopen = { member: B.member.present, answer: { kind: B.answer.ok } }
      for (const release of s.holds.splice(0)) release()
      return true
    },
    l08Calls: ({ from = 0 } = {}) => S().calls.slice(from),
    l08CallCount: () => S().calls.length,
    l08Held: () => S().holds.length,
    l08Release() { const go = S().holds.splice(0); go.forEach((release) => release()); return go.length },
    l08BoardDoc() { return globalThis.__l08BoardDoc() },
    l08Standing({ taskId }) {
      const port = s04State().port
      return clone(port?.taskStanding?.(taskId) ?? null)
    },
    l08Bound({ taskId }) { return s04State().port?.taskSessionIdFor?.(taskId) ?? null },
    /** Expose the board's held task port to the fake core's task-lane enqueueForTask (the S04 fake keeps it in s04State). */
    l08SyncPort() {
      coreState.taskPort = s04State().port ?? null
      return Boolean(coreState.taskPort)
    },
    /** Emit core's boardQueue.onTaskTurnEnd fact for a task Session turn (B05; outcome 'stopped' is the owner's Stop). */
    l08TaskTurnEnd({ taskId, sessionId, outcome = 'stopped', admitted = [] } = {}) {
      const s = S()
      const now = Date.now()
      const fact = { taskId, sessionId, turn: ++s.taskTurnSeq, seq: ++s.taskTurnSeq, startedAtMs: now - 1000, endedAtMs: now, outcome, admitted }
      for (const fn of [...s.taskTurnEnds]) fn(structuredClone(fact))
      return { fact, listeners: s.taskTurnEnds.size }
    },
    l08TaskTurnListeners: () => S().taskTurnEnds.size,
    async l08SeedClosing({ taskId } = {}) {
      const store = domain(ctx)
      const doc = store.global.get()
      const task = doc?.tasks?.find((item) => item.id === taskId) ?? null
      if (!task) return { ok: false, error: 'no task ' + taskId }
      const closing = {
        taskId, step: false, overtaken: false, sessions: [], phase: 'closing', source: 'owner-drop',
        taskSessionId: task.taskSessionId ?? null, generation: task.generation ?? 1, at: Date.now(),
      }
      const revision = (doc.revision ?? 0) + 1
      await store.global.set({ ...doc, closing, revision })
      coreState.api.targetsChanged()
      return { ok: true, revision, closing }
    },
    async l08ClearClosing() {
      const store = domain(ctx)
      const doc = store.global.get()
      const revision = (doc.revision ?? 0) + 1
      await store.global.set({ ...doc, closing: null, revision })
      coreState.api.targetsChanged()
      return { ok: true, revision }
    },
  }
}
