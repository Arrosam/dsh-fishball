/**
 * L07 core world ops (child side of ../l07.test.mjs): the L03/L00 real-DSH world (core plus its real storage, wake
 * queue, driver, task Sessions, Agents, scheduler, session persistence and workspace archive registry; the real board
 * stays off) plus the controls for the board-only taskSessions.reopen member:
 * - l07Reopen: call fishballInstance.taskSessions.reopen by a traced row (the board producer or another plugin), a
 *   detached member, or core's service seen from the harness context;
 * - l07SpyInstall/l07SpyCalls: an observing spy on DSH workspaceRegistry.unarchiveSession (each call goes on to the
 *   real registry unchanged);
 * - l07FailMode: failure injection at DSH's unarchiveSession or agents.resume boundary only (real, throw, missing),
 *   so the missing-log and resume-failure partitions are tested without faking DSH resume/unarchive/persistence;
 * - l07SetModel: save core's own model setting (the same DSH settings service the owner's page uses);
 * - l07Calls/l07Mark/l07Control: the reasoning provider's per-request selection records and DSH's own no-effort
 *   control request (the model's default effort), as in S07;
 * - l07MoveSessionLog/l07RestoreSessionLog: move the isolated sample's on-disk Session log away and back;
 * - l07PersistedSessions/l07Live: DSH's persisted Session headers and live Agent ids.
 * Harness only; nothing of core's reopen behaviour is faked.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { ops as l03Ops } from '../l03/world.mjs'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import * as CONTRACTS from '../../contracts/constants.js'
import { L07 } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 400) })
const controlPrefix = 'fbtest-l07-control-'
const { createUserMessage } = await importRuntime(CORE_WORLD.llm)

export function ops(input) {
  const { ctx, model, world } = input
  const base = l03Ops(input)
  const rows = new Map()
  const rowOf = (name) => { if (!rows.has(name)) rows.set(name, rootContext(ctx).then((root) => loadCaller(root, name))); return rows.get(name) }
  const state = { real: {}, spy: [], spyCalls: [], moves: new Map() }
  const records = () => model.s07?.calls ?? []
  const callsOf = (sessionId, from = 0) => records().slice(from).filter((call) => call.sessionId === sessionId)
    .map(({ provider, model: id, effort }) => ({ provider, model: id, effort }))

  const registry = () => ctx.get('workspaceRegistry')
  const agents = () => ctx.get('agents')

  return {
    ...base,
    /** taskSessions.reopen(request) by caller reached how: {value} resolved, {error} rejected/threw, {missing}. */
    async l07Reopen({ caller = L07.board, how = 'member', request }) {
      const member = how === 'root' ? ctx.get(CORE_WORLD.services.instance)?.[L07.member] : (await rowOf(caller)).instance[L07.member]
      const method = member?.[L07.method]
      if (typeof method !== 'function') return { missing: true }
      try {
        const value = how === 'detached' ? await method(request) : await member[L07.method](request)
        return { value: clone(value) }
      } catch (error) { return { error: failureOf(error) } }
    },
    /** Observing spy on the real workspaceRegistry.unarchiveSession: record sessionId then call the real one. */
    l07SpyInstall() {
      const reg = registry()
      if (!reg || typeof reg.unarchiveSession !== 'function') return { present: false }
      if (!state.real.unarchive) state.real.unarchive = reg.unarchiveSession.bind(reg)
      const real = state.real.unarchive
      reg.unarchiveSession = function spiedUnarchive(sessionId, ...rest) {
        state.spyCalls.push({ sessionId, argCount: arguments.length, at: Date.now() })
        return real(sessionId, ...rest)
      }
      return { present: true }
    },
    l07SpyCalls: ({ from = 0 } = {}) => state.spyCalls.slice(from),
    l07SpyReset() { state.spyCalls = []; return true },
    /**
     * Failure injection at DSH's boundaries only: {boundary: 'real'|'unarchive'|'resume', mode: 'real'|'throw'|'missing'}.
     * Restores the real method for that boundary when mode is real.
     */
    l07FailMode({ boundary, mode = L07.failMode.real }) {
      const restore = (key, holder) => {
        if (!state.real[key]) return false
        if (state.real[key].own) holder[state.real[key].name] = state.real[key].value
        else delete holder[state.real[key].name]
        delete state.real[key]
        return true
      }
      if (boundary === L07.boundary.real) {
        restore('unarchive', registry())
        restore('resume', agents())
        return true
      }
      if (boundary === L07.boundary.unarchive) {
        const reg = registry()
        if (!reg) return { present: false }
        if (!state.real.unarchive) {
          const own = Object.hasOwn(reg, 'unarchiveSession')
          state.real.unarchive = { own, name: 'unarchiveSession', value: reg.unarchiveSession }
        }
        if (mode === L07.failMode.real) { restore('unarchive', reg); return { restored: true } }
        if (mode === L07.failMode.throw) reg.unarchiveSession = async () => { throw Object.assign(new Error('fbtest l07 unarchive failed'), { name: 'Error' }) }
        else if (mode === L07.failMode.missing) reg.unarchiveSession = undefined
        else return { unknownMode: mode }
        return { patched: mode }
      }
      if (boundary === L07.boundary.resume) {
        const a = agents()
        if (!a) return { present: false }
        if (!state.real.resume) {
          const own = Object.hasOwn(a, 'resume')
          state.real.resume = { own, name: 'resume', value: a.resume }
        }
        if (mode === L07.failMode.real) { restore('resume', a); return { restored: true } }
        if (mode === L07.failMode.throw) a.resume = async () => { throw Object.assign(new Error('fbtest l07 resume failed'), { name: 'Error' }) }
        else if (mode === L07.failMode.missing) a.resume = undefined
        else return { unknownMode: mode }
        return { patched: mode }
      }
      return { unknownBoundary: boundary }
    },
    /** Saves core's own model setting ({provider, model, reasoningEffort?}); answers the saved value. */
    async l07SetModel({ value }) {
      const namespace = CONTRACTS.FISHBALL_MODEL.settingsNamespace
      const settingPath = [...CONTRACTS.FISHBALL_MODEL.path]
      await ctx.settings.mutate(namespace, [value === undefined ? { op: 'unset', path: settingPath } : { op: 'set', path: settingPath, value }])
      const row = ctx.settings.describe().find((d) => String(d.ns) === namespace)
      return row?.value?.[CONTRACTS.FISHBALL_MODEL.path[0]] ?? null
    },
    /** The record index now (a `from` for l07Calls). */
    l07Mark: () => records().length,
    /** The provider/model/effort of sessionId's conversation requests from global record index from. */
    l07Calls: ({ sessionId, from = 0 }) => callsOf(sessionId, from),
    /** DSH's own no-effort control request for {provider, model}: the selection it reached the adapter with. */
    async l07Control({ provider, model: id }) {
      const prepared = await ctx.llm.prepareCall({ provider, model: id })
      const sessionId = controlPrefix + randomUUID()
      const from = records().length
      const message = createUserMessage({ content: [{ type: 'text', text: 'fbtest l07 control' }], source: { kind: 'user' } })
      for await (const _chunk of prepared.stream({ ...prepared.config, messages: [message], sessionId })) { /* drained */ }
      return callsOf(sessionId, from)[0] ?? null
    },
    /** DSH's persisted Session headers now: id, preset, cwd, whether it has a parent. */
    async l07PersistedSessions() {
      const list = await ctx.sessionPersistence.list()
      return list.map((snap) => ({
        id: snap.header?.id ?? null, agentPreset: snap.header?.agentPreset ?? null, cwd: snap.header?.cwd ?? null,
        hasParent: Object.hasOwn(snap.header ?? {}, 'parentSession'),
      }))
    },
    l07Live: () => ctx.agents.list().map((agent) => agent.session.id),
    l07LiveOf: ({ sessionId }) => Boolean(ctx.agents.get(sessionId)),
    /** Moves the original Session's on-disk jsonl log file(s) out of DSH's Session root (isolated sample only). */
    async l07MoveSessionLog({ sessionId }) {
      const root = world.home
      const found = []
      const walk = async (dir, depth) => {
        if (depth > 8) return
        let entries
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return }
        for (const entry of entries) {
          if (entry.name === 'node_modules' || entry.name === '.fbtest-l07-moved') continue
          const full = path.join(dir, entry.name)
          if (entry.isSymbolicLink()) continue
          if (entry.isDirectory()) await walk(full, depth + 1)
          else if (entry.isFile() && full.includes(sessionId) && /\.jsonl(\.zstd?)?$/.test(entry.name)) found.push(full)
        }
      }
      await walk(root, 0)
      const backupDir = path.join(root, '.fbtest-l07-moved')
      await fs.promises.mkdir(backupDir, { recursive: true })
      const moves = found.map((from) => {
        const to = path.join(backupDir, randomUUID() + '-' + path.basename(from))
        fs.renameSync(from, to)
        return { from, to }
      })
      state.moves.set(sessionId, moves)
      return { found: found.length, moved: moves.length, moves }
    },
    l07RestoreSessionLog({ sessionId }) {
      const moves = state.moves.get(sessionId) ?? []
      let restored = 0
      for (const { from, to } of moves) {
        fs.mkdirSync(path.dirname(from), { recursive: true })
        fs.renameSync(to, from)
        restored += 1
      }
      state.moves.delete(sessionId)
      return { restored }
    },
    l07SessionLogPresent({ sessionId }) {
      let found = false
      const root = world.home
      const stack = [root]
      let visited = 0
      while (stack.length && visited < 20_000) {
        const dir = stack.pop()
        visited += 1
        let entries
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
        for (const entry of entries) {
          if (entry.name === 'node_modules' || entry.name === '.fbtest-l07-moved') continue
          const full = path.join(dir, entry.name)
          if (entry.isSymbolicLink()) continue
          if (entry.isDirectory()) stack.push(full)
          else if (entry.isFile() && full.includes(sessionId) && /\.jsonl(\.zstd?)?$/.test(entry.name)) found = true
        }
      }
      return found
    },
  }
}