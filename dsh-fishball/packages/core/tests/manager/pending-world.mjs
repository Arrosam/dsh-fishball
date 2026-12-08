/**
 * The pending-request reminder's unit world (registration-free; no case here), shared by
 * pending-requests.mjs (PEND, R3 2026-11-30) and pending-notice.mjs (PEND-WN, the wake prompt
 * optimization 2026-12-08): src/manager/pending-requests.js `watchPendingRequests` over a fake agent
 * scope (its 'session/event' listeners), a fake target port answering K1-shaped results, recording
 * notify / logger and, for PEND-WN, the optional ports `cards()`, `targets.toolName(view, rawName)`
 * and `now()` on a fake clock that also stamps every session event's `time`.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { TOOL } from 'fishball-test-helpers/connector-contract/mcp-schema'

/** The requirements' words; the rest is fixture data. */
export const R = Object.freeze({
  entry: path.join(import.meta.dirname, '..', '..', 'src', 'manager', 'pending-requests.js'),
  pluginId: 'fishball-core-pending-requests',
  sessionEvent: 'session/event',
  type: Object.freeze({ turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message' }),
  workSources: Object.freeze(['user', 'fishball-event', 'schedule']),
  nonWorkSources: Object.freeze(['time-context', 'runtime-context', 'compact-checkpoint']),
  notice: 'fishball-notice',
  otherNoticePlugin: 'fishball-heartbeat',
  listLimit: 100,
  kind: Object.freeze({ permission: 'permission request', question: 'question', planReview: 'plan review' }),
  answerTools: Object.freeze(['question_answer', 'approval_answer']),
  askTool: 'ask_user',
  planIntent: 'plan-review',
  reason: Object.freeze({
    completed: { kind: 'completed' },
    stopped: { kind: 'aborted', reason: { kind: 'user' } },
    disposed: { kind: 'aborted', reason: { kind: 'disposed' } },
    hook: { kind: 'aborted', reason: { kind: 'hook', reason: 'fbtest-hook' } },
    parent: { kind: 'aborted', reason: { kind: 'parent' } },
    error: { kind: 'error', error: { message: 'fbtest', code: 'UNKNOWN' } },
    maxTokens: { kind: 'max-tokens' },
  }),
  refused: Object.freeze({ ok: false, code: 'operation-failed' }),
  fault: 'fbtest: injected callTool fault',
  managerSession: 'fbtest-fishball-manager',
  otherSession: 'fbtest-other-session',
  /** The fake clock's first reading (ms); a fixed instant keeps ages exact. */
  clockStart: Date.UTC(2026, 11, 8, 0, 0, 0),
  waitMs: 5000, pollMs: 10, quietMs: 150,
})
export const T = Object.freeze({ timeout: 30000 })

export const target = (letter, { state = SEAM_TARGETS.state.connected, name = 'FBTEST-DSH-' + letter.toUpperCase() } = {}) => Object.freeze({
  targetId: 't-' + letter.repeat(16), endpointEpoch: 'e-' + letter.repeat(16), name, serverName: name, kind: SEAM_TARGETS.kind.remote, state,
})
export const A = target('a')
export const B = target('b')

let made = 0
/**
 * A live request descriptor (K1 `descriptor`) of `kind`: 'permission', 'question' or 'plan'.
 * `fields` override descriptor members (at, toolName, delegate, questions, …).
 */
export function request(kind, fields = {}) {
  made += 1
  const approvalId = (kind === 'permission' ? 'apr_' : 'qst_') + String(made).padStart(32, '0')
  const base = { approvalId, offerId: approvalId + '.r1', prompt: 'FBTEST prompt ' + made, choices: [], title: 'x', at: 0, toolName: 'bash', callId: null, reason: '', quotes: [] }
  if (kind === 'permission') return { ...base, kind: 'approval', ...fields }
  const intent = kind === 'plan' ? { intent: { kind: R.planIntent, approve: 'Approve' } } : {}
  return { ...base, kind: 'question', questions: [{ id: 'q' + made, question: 'FBTEST question?', ...intent }], ...fields }
}
export const session = (id, title) => ({ sessionId: id, title, workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: true })
/** One target A with one session 'fbtest-s1' holding `approvals`. */
export const onePlan = (approvals = [request('permission')], title = 'FBTEST session one') => ({ [A.targetId]: { sessions: [{ session: session('fbtest-s1', title), approvals }] } })

/**
 * The fake world: `plan` maps targetId → {sessions: [{session, approvals | refused | throws}], refused?, throws?}.
 * Returns the module's inputs and the recordings. `w.clock.now` is the fake clock (ms); `w.cards` the
 * open cards the `cards()` port answers (questions.list() shape).
 */
export function worldOf(views, plan = {}) {
  const calls = []
  const notified = []
  const warnings = []
  const listeners = new Set()
  const managerSession = { id: R.managerSession }
  const notifyState = { failures: 0 }
  const clock = { now: R.clockStart }
  const targets = {
    list: () => ({ version: SEAM_TARGETS.snapshotVersion, targets: views.map((v) => ({ ...v })) }),
    async callTool(source, name, args) {
      calls.push({ targetId: source?.targetId, endpointEpoch: source?.endpointEpoch, name, args: structuredClone(args) })
      const p = plan[source?.targetId] ?? { sessions: [] }
      if (name === TOOL.sessionsList) {
        if (p.throws) throw new Error(R.fault)
        if (p.refused) return R.refused
        return { ok: true, sessions: p.sessions.map((s) => s.session) }
      }
      if (name === TOOL.approvalsList) {
        const s = p.sessions.find((x) => x.session.sessionId === args?.sessionId)
        if (s?.throws) throw new Error(R.fault)
        if (s?.refused) return R.refused
        return { ok: true, approvals: structuredClone(s?.approvals ?? []) }
      }
      return { ok: true }
    },
  }
  const agentCtx = {
    on(name, fn) {
      assert.equal(name, R.sessionEvent, 'subscribed to ' + name)
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
  let seq = 0
  const emit = (subject, type, data) => { seq += 1; for (const fn of [...listeners]) fn(subject, { type, seq, time: clock.now, data }) }
  const world = {
    calls, notified, warnings, notifyState, listeners, managerSession, clock, cards: [],
    agentCtx, agent: { id: R.managerSession, session: managerSession }, targets,
    async notify(input) {
      notified.push(structuredClone(input))
      if (notifyState.failures > 0) { notifyState.failures -= 1; throw new Error(R.fault) }
      return { ok: true }
    },
    logger: { warn: (...args) => warnings.push(args), info() {}, debug() {}, error: (...args) => warnings.push(args) },
    /**
     * One turn of `subject` (default the manager's session) admitting messages of `kinds` (a source kind
     * or a whole source), ended with `reason`. turn/start is stamped with the clock's current reading.
     * Answers the turn/end seq.
     */
    turn(kinds, reason = R.reason.completed, subject = managerSession) {
      emit(subject, R.type.turnStart, { turn: seq })
      for (const kind of kinds) emit(subject, R.type.userMessage, { id: 'm' + seq, role: 'user', source: typeof kind === 'string' ? { kind } : kind, content: [] })
      emit(subject, R.type.turnEnd, { turn: seq, reason })
      return seq
    },
    /** Harness wait: until `count` notify calls, then a quiet spell (a negative oracle needs it too). */
    async settle(count = 0) {
      if (count > 0) await until(() => notified.length >= count, R.waitMs, R.pollMs)
      await sleep(R.quietMs)
    },
  }
  return world
}

let mod
/**
 * The world with the module watching it. `ports` chooses the optional PEND-WN ports: `cards` (true:
 * answer `w.cards`), `now` (true: the fake clock), `toolName` (a function (view, rawName)); omitted
 * ports are not passed, as before the optimization.
 */
export async function watched(views, plan, ports = {}) {
  mod ??= await importBound(R.entry)
  const w = worldOf(views, plan)
  const targets = ports.toolName ? { ...w.targets, toolName: ports.toolName } : w.targets
  mod.watchPendingRequests({
    agentCtx: w.agentCtx, agent: w.agent, targets, notify: w.notify, logger: w.logger,
    ...(ports.cards ? { cards: () => w.cards } : {}),
    ...(ports.now ? { now: () => w.clock.now } : {}),
  })
  return w
}
