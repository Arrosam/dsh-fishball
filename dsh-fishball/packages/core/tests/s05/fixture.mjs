/**
 * S05 parent-side harness shared by ../s05-*.test.mjs: one throwaway DSH home per case with core booted (the board's
 * own row disabled, its task port stood in by ./world.mjs), hard restarts over the same home, and observation helpers
 * over DSH's Session persistence/logs and the scripted model's requests. Timing here is harness budget only.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from '../support/core-world.mjs'
import { S05_WORLD as S } from './names.mjs'

export { S }
export const S05_HARNESS = Object.freeze({
  label: 'fbtest-s05',
  extension: path.join(import.meta.dirname, 'world.mjs'),
  boardOff: Object.freeze({ id: 'fishball-taskboard', disabled: true }),
  quietWindowSeconds: 0,
})
export const TEST_OPTIONS = Object.freeze({ timeout: 300_000 })

export const short = () => randomUUID().slice(0, 8)
export const marker = (label) => 's05:' + label + ':' + short()
export const json = (value) => JSON.stringify(value)
export const countIn = (haystack, needle) => String(haystack ?? '').split(needle).length - 1
export const briefOf = (taskId, mark) => [{ type: S.textBlock, text: 'Fishball task ' + taskId + ': S05 brief ' + mark }]

/** One isolated DSH home and its current child; t.after stops it and removes the home. */
export async function setup(t, { quietWindowSeconds = S05_HARNESS.quietWindowSeconds, profile = {} } = {}) {
  const home = newHome(S05_HARNESS.label)
  const state = {
    home, h: null,
    profileConfig: { wake: { quietWindowSeconds }, ...profile },
    async boot() {
      state.h = await bootCore(home, { extension: S05_HARNESS.extension, overlay: [S05_HARNESS.boardOff], profileConfig: state.profileConfig })
      return state.h
    },
    async hardRestart() {
      assert.ok(state.h, 'harness: a world is running')
      await state.h.kill()
      state.h = null
      return state.boot()
    },
    call: (op, args) => state.h.call(op, args),
  }
  t.after(async () => {
    try { await state.h?.stop().catch(() => {}) } finally { removeHome(home, S05_HARNESS.label) }
  })
  await state.boot()
  return state
}

export const logOf = (state, sessionId) => state.call('logEvents', { sessionId })
export const requestsOf = (state, sessionId, from = 0) => state.call('requests', { sessionId, from })
export const liveSessions = (state) => state.call('sessions')

export async function waitFor(predicate, label, ms = S.budget.waitMs) {
  let last
  const ok = await until(async () => { last = await predicate(); return Boolean(last) }, ms, S.budget.pollMs)
  assert.ok(ok, label + (last === undefined ? '' : ': last=' + json(last)))
  return last
}

/** Waits until a Session's durable log satisfies predicate; answers the events read. */
export function waitLog(state, sessionId, predicate, label, ms) {
  return waitFor(async () => { const events = await logOf(state, sessionId); return predicate(events) ? events : undefined }, label, ms)
}

export const userMessages = (events) => events.filter((event) => event.type === S.userMessage)
/** The Session's own input messages, excluding DSH's runtime-context snapshot. */
export const ordinaryUsers = (events) => userMessages(events).filter((event) => event.data?.source?.kind !== 'runtime-context')
export const textOf = (content) => (Array.isArray(content) ? content.map((block) => block?.text ?? '').join('\n') : '')
export const dataText = (event) => textOf(event?.data?.content)
export const briefAdmissions = (events, taskId) => userMessages(events).filter((event) => event.data?.id === S.briefPrefix + taskId
  && event.data?.source?.kind === S.briefKind && event.data?.source?.taskId === taskId)
export const briefAdmissionCount = (events, taskId) => briefAdmissions(events, taskId).length
export const userMessagesWith = (events, needle) => userMessages(events).filter((event) => dataText(event).includes(needle))
export const turnStarts = (events) => events.filter((event) => event.type === S.turnStart).length
export const turnEndsAfter = (events, seq) => events.filter((event) => event.type === S.turnEnd && event.seq > seq)
export const assistantProgressAfter = (events, seq) => events.filter((event) => event.seq > seq
  && (event.type === S.assistantMessage || event.type === S.assistantAttempt
    || (event.type === S.turnEnd && event.data?.reason?.kind !== S.turnInterrupted)))

/** One task Session created as the board creates it, with a unique brief mark; answers {taskId, sessionId, briefMark}. */
export async function createTask(state, label, extra = {}) {
  const taskId = 't_s05_' + label + '_' + short()
  const briefMark = marker('brief-' + label)
  const out = await state.call('s05CreateTask', { taskId, brief: briefOf(taskId, briefMark), ...extra })
  assert.equal(out?.ok, true, 'harness: task Session of ' + taskId + ' created: ' + json(out))
  const events = await logOf(state, out.sessionId)
  assert.equal(briefAdmissionCount(events, taskId), 1, 'precondition: brief admitted once for ' + taskId)
  assert.equal(briefAdmissions(events, taskId)[0].data.content[0].text.includes(briefMark), true, 'precondition: brief carries its mark')
  return { taskId, sessionId: out.sessionId, briefMark }
}

/** One board-origin wake input for the stand-in board row (test data). */
export const boardEvent = (key, extra = {}) => ({
  source: S.board, key, wake: true, summary: 'Task board: test fact ' + key, payloadRef: { key }, ...extra,
})

/** The main manager Session created once so main's turns and requests can be observed. */
export async function ensureMain(state) {
  const out = await state.call('ensure')
  assert.equal(typeof out?.id, 'string', 'harness: manager session exists: ' + json(out))
  return out.id
}

/** Main's durable turns, user messages and model requests as a comparable snapshot. */
export async function mainSnapshot(state, mainId) {
  const events = await logOf(state, mainId)
  return {
    turns: turnStarts(events),
    userMessages: userMessages(events).length,
    requests: (await requestsOf(state, mainId)).length,
  }
}

/** Main gained no turn, user message or model request since before. */
export async function assertMainUntouched(state, mainId, before, where) {
  const after = await mainSnapshot(state, mainId)
  assert.deepEqual(after, before, where + ': main gained no turn/message/request: before=' + json(before) + ' after=' + json(after))
}
