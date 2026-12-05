/**
 * fishball-shared's `./notify-transport`: best-effort Fishball sidebar notices over embed-UI, never a
 * wake or a chat message (NT-R, relayed by the lead 2026-12-05). Black box: the module is imported by
 * its published name (`fishball-shared/notify-transport`) and driven through a tiny fake targets port
 * (it records every callTool and answers scripted outcomes; no network, no timers). Failures are
 * asynchronous, so every observation is read after `settle()`. Every expected value is in
 * constants.mjs with its source. Each business rule is one labelled table assertion (../support/table.mjs): the mismatching rows must be none.
 *
 * - NT-UC-01: NOTIFY_TOOL's value and the factory;
 * - NT-DT-01: kind × state × epoch → destinations (hosted parent alone, else every connected view);
 * - NT-EP-01: the exact call per destination (source keys, tool, {message, important});
 * - NT-EP-02: no eligible destination → no call and no failure;
 * - NT-DT-02: callTool result / rejection / throwing list() → onFailure's code, never message text;
 * - NT-EP-03: dispatch answers undefined at once and nothing escapes (throwing or omitted onFailure);
 * - NT-ST-01: no retry, and nothing sent to an endpoint that becomes eligible after the dispatch;
 * - NT-BVA-01: clipping at 3999 / 4000 / 4001 code points, BMP and astral, and 1,000,000 chars;
 * - NT-EP-04: one clip per dispatch: every destination receives the same text.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { settle } from 'fishball-test-helpers/wait'
import * as subject from 'fishball-shared/notify-transport'
import { assertTable } from '../support/table.mjs'
import {
  CALL_SHAPE, CLIPPING, DESTINATIONS, FAILURES, LATER, NEVER_THROWS, NO_DESTINATION, NOTIFY_TOOL, ONE_REMOTE, PENDING, SHARED_CLIP,
  SUCCESS, resolves, rejects,
} from './constants.mjs'

const FUNCTION = 'function'
const ESCAPE_EVENTS = Object.freeze(['unhandledRejection', 'uncaughtException'])
const TAIL_CODE_POINTS = 3
const NOTICE = Object.freeze({ message: 'fbtest notice', important: false })
const REFUSED = resolves(Object.freeze({ ok: false, code: 'FBTEST_REFUSED' }))

/** A promise playing a scripted outcome: resolve, reject or stay pending. */
function play(outcome) {
  if (outcome === PENDING) return new Promise(() => {})
  return 'reject' in outcome ? Promise.reject(outcome.reject) : Promise.resolve(outcome.resolve)
}

/**
 * The fake targets port. `world.views` may be replaced between steps (a later list); `answer`
 * overrides list()'s answer; `listThrows` makes list() throw it. Records callTool calls.
 */
function fakeWorld({ views, answer, listThrows, outcome = SUCCESS, onFailure = 'records' } = {}) {
  const world = { views, calls: [], failures: [] }
  world.targets = {
    list() {
      if (listThrows !== undefined) throw listThrows
      return answer !== undefined || world.views === undefined ? answer : { targets: world.views }
    },
    callTool(source, tool, args) {
      world.calls.push({ source, tool, args })
      return play(outcome)
    },
  }
  const handlers = {
    records: (code) => { world.failures.push(code) },
    throws: (code) => { world.failures.push(code); throw new Error(code) },
  }
  world.dispatch = subject.createNotifyTransport(onFailure === 'omitted' ? { targets: world.targets } : { targets: world.targets, onFailure: handlers[onFailure] })
  return world
}

/** Dispatch once and let failures settle. */
async function dispatched(world, notice = NOTICE) {
  world.dispatch(notice)
  await settle()
  return world
}

const sortedIds = (calls) => calls.map((call) => call.source?.targetId).sort()
/** A message as its size and tail (a 1,000,000-char diff would be unreadable), plus exact equality. */
const summary = (text) => (typeof text === 'string' ? { codePoints: [...text].length, utf16Units: text.length, tail: [...text].slice(-TAIL_CODE_POINTS).join('') } : typeof text)

export function registerNotifyTransportCases() {
  // ================================================================ NT-UC-01: the module
  caseTest('NT-UC-01', 'exports', `NOTIFY_TOOL is '${NOTIFY_TOOL}' and createNotifyTransport is a function`, () => {
    assert.equal(subject.NOTIFY_TOOL, NOTIFY_TOOL)
    assert.equal(typeof subject.createNotifyTransport, FUNCTION)
  })

  // ================================================================ NT-DT-01: destinations
  caseTest('NT-DT-01', 'destinations', 'a listed parent alone (whatever its state), else every connected view; a non-string epoch is skipped', () =>
    assertTable(DESTINATIONS, async (row) => sortedIds((await dispatched(fakeWorld({ views: row.views }))).calls)))

  // ================================================================ NT-EP-01: the call
  caseTest('NT-EP-01', 'call shape', `one callTool({targetId, endpointEpoch}, '${NOTIFY_TOOL}', {message, important}) per destination`, () =>
    assertTable(CALL_SHAPE, async (row) => (await dispatched(fakeWorld({ views: row.views }), row.notice)).calls, (row) =>
      row.views.map((v) => ({ source: { targetId: v.targetId, endpointEpoch: v.endpointEpoch }, tool: NOTIFY_TOOL, args: { ...row.notice } }))))

  // ================================================================ NT-EP-02: nobody to tell
  caseTest('NT-EP-02', 'no destination', 'no eligible destination → callTool is never called and nothing fails', () =>
    assertTable(NO_DESTINATION, async (row) => {
      const world = await dispatched(fakeWorld({ answer: row.list }))
      return { calls: world.calls.length, failures: world.failures }
    }, () => ({ calls: 0, failures: [] })))

  // ================================================================ NT-DT-02: failure codes
  caseTest('NT-DT-02', 'failure codes', 'ok !== true → onFailure(result?.code); rejection / throwing list() → String(code ?? name ?? typeof), never the message', () =>
    assertTable(FAILURES, async (row) => (await dispatched(fakeWorld({ views: ONE_REMOTE, outcome: row.outcome, listThrows: row.listThrows }))).failures))

  // ================================================================ NT-EP-03: never throws
  caseTest('NT-EP-03', 'never throws', 'dispatch answers undefined at once, never throws, and no rejection or exception escapes', () =>
    assertTable(NEVER_THROWS, async (row) => {
      const escaped = []
      const record = (error) => { escaped.push(error?.name ?? typeof error) }
      for (const event of ESCAPE_EVENTS) process.on(event, record)
      try {
        const world = fakeWorld({ views: ONE_REMOTE, outcome: row.outcome, listThrows: row.listThrows, onFailure: row.onFailure })
        let returned
        let threw = false
        try {
          returned = world.dispatch(NOTICE)
        } catch {
          threw = true
        }
        await settle()
        return { returned: typeof returned, threw, escaped }
      } finally {
        for (const event of ESCAPE_EVENTS) process.off(event, record)
      }
    }, () => ({ returned: 'undefined', threw: false, escaped: [] })))

  // ================================================================ NT-ST-01: no retry, no late delivery
  const transitions = [
    { label: 'callTool resolves {ok: false} → one call, never repeated', views: ONE_REMOTE, outcome: REFUSED, expected: { calls: 1, failures: ['FBTEST_REFUSED'] } },
    { label: 'callTool rejects → one call, never repeated', views: ONE_REMOTE, outcome: rejects({ code: 'FBTEST_DOWN' }), expected: { calls: 1, failures: ['FBTEST_DOWN'] } },
    { label: 'callTool never settles → one call', views: ONE_REMOTE, outcome: PENDING, expected: { calls: 1, failures: [] } },
    { label: 'two failing dispatches → one call and one failure each', views: ONE_REMOTE, outcome: REFUSED, again: true, expected: { calls: 2, failures: ['FBTEST_REFUSED', 'FBTEST_REFUSED'] } },
    { label: 'epoch missing at dispatch, supplied afterwards → never sent', views: LATER.noEpoch, later: LATER.connected, expected: { calls: 0, failures: [] } },
    { label: 'connecting at dispatch, connected afterwards → never sent', views: LATER.connecting, later: LATER.connected, expected: { calls: 0, failures: [] } },
  ].map((row) => Object.freeze(row))
  caseTest('NT-ST-01', 'no retry', 'one call per destination per dispatch, never a retry; an endpoint eligible only after the dispatch gets nothing', () =>
    assertTable(transitions, async (row) => {
      const world = await dispatched(fakeWorld({ views: row.views, outcome: row.outcome }))
      if (row.later) world.views = row.later
      if (row.again) world.dispatch(NOTICE)
      await settle()
      return { calls: world.calls.length, failures: world.failures }
    }))

  // ================================================================ NT-BVA-01 / NT-EP-04: clipping
  caseTest('NT-BVA-01', 'clipping', 'at most 4000 code points as is; longer → first 3999 code points + … (never half a surrogate pair)', () =>
    assertTable(CLIPPING, async (row) => {
      const [call] = (await dispatched(fakeWorld({ views: ONE_REMOTE }), { message: row.message, important: false })).calls
      return { ...summary(call?.args?.message), exact: call?.args?.message === row.expected }
    }, (row) => ({ ...summary(row.expected), exact: true })))
  caseTest('NT-EP-04', 'one clip', 'a long message is clipped once: every destination receives the same text', async () => {
    const world = await dispatched(fakeWorld({ views: SHARED_CLIP.views }), { message: SHARED_CLIP.message, important: true })
    assert.equal(world.calls.length, SHARED_CLIP.views.length)
    assert.deepEqual([...new Set(world.calls.map((call) => call.args.message))].map((text) => text === SHARED_CLIP.expected), [true])
  })
}
