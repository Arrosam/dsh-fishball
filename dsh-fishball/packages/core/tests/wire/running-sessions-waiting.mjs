/**
 * The managed sessions of a target now list waiting sessions too (the user's requirement of
 * 2026-11-30, relayed by the lead, "W-B"): `TargetView.runningSessions` holds every managed session
 * that is running (fishball-shared `sessionRunning`) or waiting on the owner (`sessionWaiting`:
 * `pendingInteraction === true`, a question, plan review or permission prompt), in the connector's
 * order, each as `{sessionId, title, state}` with state 'running' or 'waiting'
 * (SEAM_TARGETS.sessionState). Waiting wins over a running flag or running subagents. An idle session
 * is not listed. title is '' when the connector sent none.
 * The triggers, coalescing, `null` off a connection and the watch poll are unchanged
 * (running-sessions.mjs, running-sessions-watch.mjs).
 * Techniques: DT (pendingInteraction × running × runningSubagents → listed / state), EP
 * (pendingInteraction not exactly true, titles), BVA (runningSubagents 0 / 1 under waiting), ST (one
 * session over reads: running → waiting → running → idle; the TargetView snapshot re-emits on a state
 * change only). Levels: unit on `targets/sessions.js` and `createTargets` over the scripted link.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { caseName } from 'fishball-test-helpers/cases'
import { MCP } from '../support/targets-oracle.mjs'
import { linkScope } from './running-sessions-link.mjs'
import { ROW_MS, listed, settle, targetsWorld, unit } from './running-sessions.mjs'

const E = MCP.eventTypes
/** W-B: the entry states (fishball-shared/ui-seam SEAM_TARGETS.sessionState, restated from the requirement). */
const STATE = Object.freeze({ running: 'running', waiting: 'waiting' })
const ABSENT = Symbol('absent')
const W = Object.freeze({ id: 'fbtest-wait', title: 'Waiting for the owner' })

/** A sessions_list summary; ABSENT leaves a field out. */
function summary(id, { running = false, runningSubagents = ABSENT, pendingInteraction = ABSENT, title = W.title } = {}) {
  const s = { sessionId: id, title, workspaceId: null, running }
  if (running === ABSENT) delete s.running
  if (runningSubagents !== ABSENT) s.runningSubagents = runningSubagents
  if (pendingInteraction !== ABSENT) s.pendingInteraction = pendingInteraction
  if (title === ABSENT) delete s.title
  return s
}
const entry = (id, state, title = W.title) => ({ sessionId: id, title, state })
const plain = (list) => JSON.parse(JSON.stringify(list))

/** One unit read answered with `sessions`; answers the kept list. */
async function readOnce(...sessions) {
  const { s, read } = await unit()
  s.connect(); s.answer(0, listed(...sessions)); await settle()
  return read.list()
}

/** DT rows: [label, fields, expected state or null (not listed)]. */
function decisionRows() {
  const rows = []
  for (const pendingInteraction of [true, false, ABSENT]) {
    for (const running of [true, false]) {
      for (const runningSubagents of [0, 2]) {
        const state = pendingInteraction === true ? STATE.waiting : (running || runningSubagents > 0 ? STATE.running : null)
        const label = `pendingInteraction ${pendingInteraction === ABSENT ? 'absent' : pendingInteraction} × running ${running} × runningSubagents ${runningSubagents}`
        rows.push([label, { pendingInteraction, running, runningSubagents }, state])
      }
    }
  }
  return rows
}

export function registerRunningSessionsWaitingCases() {
  const row = (name, fn) => test(caseName('SESSIONS-WAITING', '', name), { timeout: ROW_MS }, fn)

  // ---------------------------------------------------------------- DT pendingInteraction × running × runningSubagents
  for (const [label, fields, state] of decisionRows()) {
    row(`DT ${label} → ${state ?? 'not listed'}`, async () => {
      const list = await readOnce(summary(W.id, fields))
      assert.deepEqual(plain(list), state === null ? [] : [entry(W.id, state)])
    })
  }
  for (const [label, value] of [['"true"', 'true'], ['1', 1], ['null', null], ['an object', {}]]) {
    row(`EP pendingInteraction ${label} (not exactly true) is not waiting: idle → not listed; running → running`, async () => {
      const list = await readOnce(summary('idle', { pendingInteraction: value }), summary('run', { running: true, pendingInteraction: value }))
      assert.deepEqual(plain(list), [entry('run', STATE.running)])
    })
  }
  row('BVA a waiting session is waiting whatever its runningSubagents (0, 1, missing, malformed)', async () => {
    const list = await readOnce(
      summary('a', { pendingInteraction: true, runningSubagents: 0 }), summary('b', { pendingInteraction: true, runningSubagents: 1 }),
      summary('c', { pendingInteraction: true }), summary('d', { pendingInteraction: true, runningSubagents: '1', running: ABSENT }),
    )
    assert.deepEqual(plain(list), ['a', 'b', 'c', 'd'].map((id) => entry(id, STATE.waiting)))
  })
  row('DT a mixed answer: running and waiting listed in the connector\'s order with their states, idle ones left out', async () => {
    const list = await readOnce(
      summary('w1', { pendingInteraction: true }), summary('idle1'), summary('r1', { running: true }),
      summary('sub', { runningSubagents: 2, pendingInteraction: false }), summary('w2', { running: true, runningSubagents: 3, pendingInteraction: true }), summary('idle2', { runningSubagents: 0 }),
    )
    assert.deepEqual(plain(list), [entry('w1', STATE.waiting), entry('r1', STATE.running), entry('sub', STATE.running), entry('w2', STATE.waiting)])
  })
  row('EP entries are exactly {sessionId, title, state}; a missing or non-string title is \'\'', async () => {
    const list = await readOnce(summary('n', { pendingInteraction: true, title: ABSENT }), summary('x', { pendingInteraction: true, title: 7 }), summary('m', { pendingInteraction: true, title: '<b>x</b>' }))
    assert.deepEqual(plain(list), [entry('n', STATE.waiting, ''), entry('x', STATE.waiting, ''), entry('m', STATE.waiting, '<b>x</b>')])
    for (const e of list) assert.deepEqual(Object.keys(e).sort(), ['sessionId', 'state', 'title'], JSON.stringify(e))
  })

  // ---------------------------------------------------------------- ST one session over reads (unit)
  row('ST running → waiting (onChange) → waiting again (none) → running (onChange) → idle (onChange) → waiting from idle (onChange) → gone', async () => {
    const { s, read, changes } = await unit()
    s.connect(); s.answer(0, listed(summary(W.id, { running: true }))); await settle()
    assert.deepEqual(plain(read.list()), [entry(W.id, STATE.running)], 'a running session is not listed as running')
    const first = changes.n
    const steps = [
      [summary(W.id, { running: true, pendingInteraction: true }), [entry(W.id, STATE.waiting)], 1, 'it asks the owner: waiting'],
      [summary(W.id, { running: true, runningSubagents: 1, pendingInteraction: true }), [entry(W.id, STATE.waiting)], 1, 'still waiting: no change'],
      [summary(W.id, { running: true, pendingInteraction: false }), [entry(W.id, STATE.running)], 2, 'answered: running again'],
      [summary(W.id, { running: false, pendingInteraction: false }), [], 3, 'idle: not listed'],
      [summary(W.id, { running: false, pendingInteraction: true }), [entry(W.id, STATE.waiting)], 4, 'a plan review while idle: waiting'],
      [summary('other', { running: false }), [], 5, 'released (gone) and another idle: not listed'],
    ]
    for (const [i, [answer, expected, changed, why]] of steps.entries()) {
      s.page(E.turnFinished); s.answer(i + 1, listed(answer)); await settle()
      assert.deepEqual(plain(read.list()), expected, why)
      assert.equal(changes.n, first + changed, 'onChange count after: ' + why)
    }
  })

  // ---------------------------------------------------------------- ST TargetView (integration over createTargets)
  row('ST TargetView.runningSessions carries the state; a running → waiting change re-emits the snapshot, an equal answer does not', async (t) => {
    const links = []
    await linkScope.run({ links }, async () => {
      const w = await targetsWorld(t, links)
      w.link.connect()
      w.link.answer(0, listed(summary(W.id, { running: true }), summary('idle'))); await settle()
      assert.deepEqual(plain(w.view().runningSessions), [entry(W.id, STATE.running)])
      let count = w.emitted.length
      w.link.page(E.turnFinished); w.link.answer(1, listed(summary(W.id, { running: true, pendingInteraction: true }), summary('idle'))); await settle()
      assert.deepEqual(plain(w.view().runningSessions), [entry(W.id, STATE.waiting)], 'the waiting session is not listed as waiting')
      assert.ok(w.emitted.length > count, 'no snapshot for running → waiting')
      count = w.emitted.length
      w.link.page(E.turnFinished); w.link.answer(2, listed(summary(W.id, { running: true, pendingInteraction: true }), summary('idle'))); await settle()
      assert.equal(w.emitted.length, count, 'an equal waiting answer re-emitted the snapshot')
      w.link.page(E.turnFinished); w.link.answer(3, listed(summary(W.id, { running: false }), summary('idle'))); await settle()
      assert.deepEqual(plain(w.view().runningSessions), [], 'an idle session stayed listed')
      assert.ok(w.emitted.length > count, 'no snapshot for waiting → idle')
      w.link.drop()
      assert.equal(w.view().runningSessions, null)
    })
  })
}
