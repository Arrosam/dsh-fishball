/**
 * The running managed sessions of a target keep a session whose subagents still run (requirement
 * relayed by the lead 2026-11-29, branch running-indicator-subagents): the sidebar's "Running
 * sessions" list must show a managed session as in progress while its root turn OR any of its
 * subagents runs, matching DSH's own spinner. The connector adds to each `sessions_list` summary
 * an integer `runningSubagents` (direct subagents running). Rules under test:
 * - a session is listed iff `running === true` OR (`Number.isInteger(runningSubagents)` and
 *   `runningSubagents > 0`);
 * - a malformed `runningSubagents` (missing, negative, non-integer, string, NaN, boolean, null)
 *   counts as 0, so an older connector (no field) behaves as before: only `running: true`;
 * - each kept entry is still exactly `{sessionId, title}` (`runningSubagents` does not leak);
 * - one session across reads: running,0 → idle,1 (still listed: the reported bug) → idle,0
 *   (removed); onChange / the targets snapshot fire on a change of the listed set only.
 * The triggers, coalescing, `null` off a connection and the watch poll are unchanged and covered by
 * running-sessions.mjs / running-sessions-watch.mjs.
 * Techniques: DT (running × runningSubagents), BVA (-1 / 0 / 1 / 2, 0.5), EP (malformed kinds,
 * many), ST (one session over successive reads). Levels: unit on `targets/sessions.js` over the
 * scripted link, and `createTargets` over the same scripted link (no network).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { caseName } from 'fishball-test-helpers/cases'
import { MCP } from '../support/targets-oracle.mjs'
import { linkScope } from './running-sessions-link.mjs'
import { ROW_MS, listed, session, settle, targetsWorld, unit } from './running-sessions.mjs'

const E = MCP.eventTypes
const SUB = Object.freeze({
  id: 'fbtest-sub',
  title: 'Delegated review',
  /** BVA around the "> 0" edge and EP "many". */
  below: -1,
  none: 0,
  one: 1,
  two: 2,
  many: 7,
  huge: Number.MAX_SAFE_INTEGER,
  /** Malformed counts: each counts as 0. */
  malformed: Object.freeze([
    ['negative', -1], // SUB.below
    ['fraction', 0.5],
    ['non-integer above 1', 1.5],
    ['numeric string', '1'],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['boolean true', true],
    ['null', null],
    ['object', { n: 1 }],
  ]),
  /** Non-true `running` values the existing filter already treats as not running. */
  notRunning: Object.freeze([['false', false], ['absent', undefined], ['string "yes"', 'yes']]),
})
const MISSING = Symbol('missing')

/** A sessions_list summary with `runningSubagents` set, or without the field for MISSING. */
function summary(running, runningSubagents, id = SUB.id) {
  const s = session(id, running, SUB.title)
  if (running === undefined) delete s.running
  if (runningSubagents !== MISSING) s.runningSubagents = runningSubagents
  return s
}
// W-B (2026-11-30): each entry is {sessionId, title, state}; a session kept by its subagents is running.
const KEPT = Object.freeze([{ sessionId: SUB.id, title: SUB.title, state: 'running' }])
const plain = (list) => JSON.parse(JSON.stringify(list))

/** One unit read answered with `sessions`; returns the kept list. */
async function readOnce(...sessions) {
  const { s, read } = await unit()
  s.connect(); s.answer(0, listed(...sessions)); await settle()
  return read.list()
}

/** The decision table: [label, running, runningSubagents, listed]. */
function decisionRows() {
  const rows = []
  const counts = [['missing', MISSING], ['0', SUB.none], ['1', SUB.one], ['2', SUB.two], ['many', SUB.many], ['MAX_SAFE_INTEGER', SUB.huge], ...SUB.malformed]
  const positive = new Set([SUB.one, SUB.two, SUB.many, SUB.huge])
  for (const [countLabel, count] of counts) {
    rows.push([`running true × runningSubagents ${countLabel}`, true, count, true])
    for (const [runLabel, running] of SUB.notRunning) {
      // Only a positive integer keeps a session that is not running itself.
      rows.push([`running ${runLabel} × runningSubagents ${countLabel}`, running, count, positive.has(count)])
    }
  }
  return rows
}

export function registerRunningSessionsSubagentsCases() {
  const row = (name, fn) => test(caseName('SESSIONS-SUBAGENTS', '', name), { timeout: ROW_MS }, fn)

  // ---------------------------------------------------------------- DT running × runningSubagents (BVA, EP)
  for (const [label, running, count, kept] of decisionRows()) {
    row(`DT ${label} → ${kept ? 'listed' : 'not listed'}`, async () => {
      const list = await readOnce(summary(running, count))
      assert.deepEqual(plain(list), kept ? KEPT : [])
    })
  }
  row('DT kept entries are exactly {sessionId, title, state}: runningSubagents does not leak', async () => {
    const list = await readOnce(summary(false, SUB.many, 'a'), summary(true, SUB.one, 'b'), summary(true, MISSING, 'c'))
    assert.deepEqual(list.map((x) => x.sessionId), ['a', 'b', 'c'])
    for (const entry of list) assert.deepEqual(Object.keys(entry).sort(), ['sessionId', 'state', 'title'], JSON.stringify(entry))
  })
  row('DT a mixed answer keeps the rule per session, in answer order', async () => {
    const list = await readOnce(
      summary(true, SUB.none, 'root'), summary(false, SUB.one, 'sub'), summary(false, SUB.none, 'idle'),
      summary(false, MISSING, 'old'), summary(false, SUB.below, 'neg'), summary(false, SUB.two, 'subs'),
    )
    assert.deepEqual(list.map((x) => x.sessionId), ['root', 'sub', 'subs'])
  })
  row('EP an older connector (no runningSubagents anywhere): only running true is listed', async () => {
    const list = await readOnce(summary(true, MISSING, 'a'), summary(false, MISSING, 'b'), summary(undefined, MISSING, 'c'))
    assert.deepEqual(list.map((x) => x.sessionId), ['a'])
  })

  // ---------------------------------------------------------------- ST one session over successive reads (unit)
  row('ST running,0 → idle,1 stays listed (no onChange) → idle,0 leaves (onChange) → idle,1 returns (onChange)', async () => {
    const { s, read, changes } = await unit()
    s.connect(); s.answer(0, listed(summary(true, SUB.none))); await settle()
    assert.deepEqual(plain(read.list()), KEPT, 'a running session is not listed')
    const first = changes.n
    const steps = [
      [summary(false, SUB.one), KEPT, 0, 'root finished, one subagent running: dropped (the reported bug)'],
      [summary(false, SUB.many), KEPT, 0, 'more subagents running: dropped'],
      [summary(true, SUB.many), KEPT, 0, 'root running again with subagents: dropped'],
      [summary(false, SUB.none), [], 1, 'nothing running: still listed'],
      [summary(false, SUB.none), [], 1, 'an equal empty answer: listed again'],
      [summary(false, SUB.one), KEPT, 2, 'a subagent running again: not listed'],
      [summary(false, MISSING), [], 3, 'the field gone (older connector): still listed'],
    ]
    for (const [i, [answer, expected, changed, why]] of steps.entries()) {
      s.page(E.turnFinished); s.answer(i + 1, listed(answer)); await settle()
      assert.deepEqual(plain(read.list()), expected, why)
      assert.equal(changes.n, first + changed, 'onChange count after: ' + why)
    }
  })

  // ---------------------------------------------------------------- ST TargetView (integration over createTargets)
  row('ST TargetView.runningSessions keeps a session while a subagent runs; the snapshot re-emits on a change only', async (t) => {
    const links = []
    await linkScope.run({ links }, async () => {
      const w = await targetsWorld(t, links)
      w.link.connect()
      const before = w.emitted.length
      w.link.answer(0, listed(summary(true, SUB.none))); await settle()
      assert.deepEqual(plain(w.view().runningSessions), KEPT)
      assert.ok(w.emitted.length > before, 'no snapshot for the first list')
      let count = w.emitted.length
      w.link.page(E.turnFinished); w.link.answer(1, listed(summary(false, SUB.one))); await settle()
      assert.deepEqual(plain(w.view().runningSessions), KEPT, 'a session with a running subagent left the view')
      assert.equal(w.emitted.length, count, 'an unchanged listed set re-emitted the snapshot')
      w.link.page(E.turnFinished); w.link.answer(2, listed(summary(false, SUB.none))); await settle()
      assert.deepEqual(plain(w.view().runningSessions), [], 'a session with nothing running stayed')
      assert.ok(w.emitted.length > count, 'no snapshot for the removal')
      count = w.emitted.length
      w.link.page(E.turnFinished); w.link.answer(3, listed(summary(false, SUB.none))); await settle()
      assert.equal(w.emitted.length, count, 'an equal empty answer re-emitted the snapshot')
      w.link.page(E.turnFinished); w.link.answer(4, listed(summary(false, SUB.two))); await settle()
      assert.deepEqual(plain(w.view().runningSessions), KEPT, 'a running subagent did not bring the session back')
      assert.ok(w.emitted.length > count, 'no snapshot for the return')
    })
  })
}
