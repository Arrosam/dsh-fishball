/**
 * L06 core world ops: the L00 world's real DSH/core/wake-queue/task-session setup plus calls to core's
 * board-only taskSessions.stopActivity / archiveTask as the board producer, from the root/harness context or
 * another plugin's row. Also a registry stand-in (through DSH's workspaceRegistry service) that records
 * archiveSession arguments and can delegate, omit the archive or throw, and a model hold for the next request.
 */
import { ops as l00Ops } from '../l00/world.mjs'
import { L00 } from '../l00/names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
export { prepare, ready } from '../l00/world.mjs'

const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failure = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 400) })
const REGISTRY = Object.freeze({ pass: 'pass', omit: 'omit', throw: 'throw', restore: 'restore' })
const state = { rows: {}, archiveCalls: [], saved: null, hidden: [] }

export function ops(input) {
  const { ctx, model } = input
  const base = l00Ops(input)
  async function callerRow(name, key) {
    if (!state.rows[key]) state.rows[key] = loadCaller(await rootContext(ctx), name)
    return (await state.rows[key]).instance
  }
  const instanceOf = async (via) => {
    if (via === 'board') return callerRow(L00.board, 'board')
    if (via === 'foreign') return callerRow('fbtest-l06-foreign', 'foreign')
    return ctx.get('fishballInstance')
  }
  async function invoke(memberName, via, taskId) {
    try {
      const instance = await instanceOf(via)
      const member = instance?.taskSessions?.[memberName]
      if (typeof member !== 'function') return { missing: true }
      const value = await member.call(instance.taskSessions, taskId)
      return { value: clone(value) }
    } catch (error) { return { error: failure(error) } }
  }
  return {
    ...base,
    l06StopActivity({ taskId, via = 'board' } = {}) { return invoke('stopActivity', via, taskId) },
    l06ArchiveTask({ taskId, via = 'board' } = {}) { return invoke('archiveTask', via, taskId) },
    /** The board producer's taskCards.withdrawTask(taskId). */
    async l06WithdrawTask({ taskId, via = 'board' } = {}) {
      try {
        const instance = await instanceOf(via)
        const member = instance?.taskCards?.withdrawTask
        if (typeof member !== 'function') return { missing: true }
        return { value: clone(await member.call(instance.taskCards, taskId)) }
      } catch (error) { return { error: failure(error) } }
    },
    /** Hold this session's `at`-th upcoming conversation model request until DSH's release op. */
    l06HoldNextModel({ sessionId, at = 1 } = {}) {
      (model.holdNth ??= new Map()).set(sessionId, { at, seen: 0 })
      return true
    },
    l06BoardCallerReady() { return Boolean(ctx.get('fishballInstance')?.taskSessions) },
    /** Replace DSH workspaceRegistry.archiveSession with a recording stand-in: delegate, omit, throw, or restore. */
    l06Registry({ mode = REGISTRY.pass } = {}) {
      const reg = ctx.workspaceRegistry ?? ctx.get('workspaceRegistry')
      if (!reg) return { ok: false, error: 'no workspaceRegistry' }
      if (mode === REGISTRY.restore) {
        if (state.saved === null) return { ok: true, restored: false }
        const { hadOwn, own, method } = state.saved
        if (hadOwn) Object.defineProperty(reg, 'archiveSession', own)
        else { delete reg.archiveSession; void method }
        state.saved = null
        return { ok: true, restored: true }
      }
      if (state.saved === null) {
        state.saved = {
          hadOwn: Object.hasOwn(reg, 'archiveSession'),
          own: Object.getOwnPropertyDescriptor(reg, 'archiveSession'),
          method: reg.archiveSession,
        }
      }
      const original = state.saved.method
      const handler = async function (sessionId, options) {
        state.archiveCalls.push({ sessionId, options: clone(options), at: Date.now(), mode })
        if (mode === REGISTRY.omit) return undefined
        if (mode === REGISTRY.throw) throw Object.assign(new Error('fbtest l06 archive failed'), { code: 'fbtest-l06-archive-failed' })
        return original.call(reg, sessionId, options)
      }
      try { Object.defineProperty(reg, 'archiveSession', { configurable: true, writable: true, value: handler }); return { ok: true, patched: reg.archiveSession === handler } }
      catch (error) { return { ok: false, error: failure(error) } }
    },
    /** Temporarily hide the workspaceRegistry service from the root/extension/core-main contexts (no registry case). */
    async l06HideRegistry({ hidden = true } = {}) {
      if (hidden) {
        const root = await rootContext(ctx)
        const entries = [...ctx.loader.entries()]
        const mainRow = entries.find((e) => e.options?.name === 'fishball-core/main')
        const targets = [...new Set([root, ctx, mainRow?.fiber?.ctx, mainRow?.ctx].filter((t) => t !== undefined && t !== null))]
        for (const target of targets) {
          if (state.hidden.some((entry) => entry.target === target)) continue
          const own = Object.getOwnPropertyDescriptor(target, 'workspaceRegistry')
          const hadOwn = Object.hasOwn(target, 'workspaceRegistry')
          const ownGet = Object.getOwnPropertyDescriptor(target, 'get')
          const hadGet = Object.hasOwn(target, 'get')
          const originalGet = target.get
          try {
            Object.defineProperty(target, 'workspaceRegistry', { configurable: true, writable: true, value: undefined })
            if (typeof originalGet === 'function') Object.defineProperty(target, 'get', { configurable: true, writable: true, value: function (name, ...rest) { return name === 'workspaceRegistry' ? undefined : originalGet.call(this, name, ...rest) } })
            state.hidden.push({ target, hadOwn, own, hadGet, ownGet })
          } catch { /* a target refusing the override is skipped */ }
        }
        return { ok: true, hidden: state.hidden.length, rootHas: root.workspaceRegistry !== undefined, rootGetHas: root.get?.('workspaceRegistry') !== undefined, coreHas: mainRow?.fiber?.ctx?.workspaceRegistry !== undefined, coreGetHas: mainRow?.fiber?.ctx?.get?.('workspaceRegistry') !== undefined }
      }
      for (const entry of state.hidden.splice(0)) {
        if (entry.hadOwn) Object.defineProperty(entry.target, 'workspaceRegistry', entry.own)
        else delete entry.target.workspaceRegistry
        if (entry.hadGet) Object.defineProperty(entry.target, 'get', entry.ownGet)
        else delete entry.target.get
      }
      return { ok: true, hidden: 0 }
    },
    l06ArchiveCalls() { return clone(state.archiveCalls) },
    l06ArchiveCallsClear() { state.archiveCalls = []; return true },
    l06Rows: () => [...ctx.loader.entries()].map((e) => ({ name: e.options?.name ?? null, id: e.id ?? null })),
  }
}
