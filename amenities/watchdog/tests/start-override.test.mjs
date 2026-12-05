/**
 * Watchdog's session_start override (docs/design/connector-tool-override, "Watchdog"; relayed seam:
 * createWatchdog(…).startOverride) over tests/world.mjs. With superviseAllStarts on it is
 * `{tool: 'session_start', stages: {afterManaged}}`, nothing else; off it is undefined. The stage
 * briefs a managed session exactly as watchdog_brief would for call.principal.key: purpose = the
 * trimmed title and message joined by a newline, cut to 500 code points (the last an ellipsis when
 * cut), scope = defaultScope trimmed. Unmanaged, or a refused brief, changes nothing and never throws.
 * Techniques: Decision Table (setting → definition; managed × who manages × existing brief → effect),
 * Boundary Value Analysis (purpose length 499 / 500 / 501 code points, astral and BMP), EP (scope).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE, TOOL } from '../src/constants.js'
import { CONFIG, MS, P, PURPOSE, Q, ROOT, watchdogWorld } from './world.mjs'

const STAGE = 'afterManaged'
const START_TOOL = 'session_start'
const PURPOSE_MAX = 500
const ELLIPSIS = '…'
const NEWLINE = '\n'
const START = Object.freeze({ folder: '/work/login', title: 'Login fix', message: 'Fix the login bug', attachments: Object.freeze([]) })
const NAMES = Object.freeze({ [P]: 'Ops', [Q]: 'Board' })
const on = (extra = {}) => ({ superviseAllStarts: true, ...extra })

/** The stage as the connector runs it after `principal` started a session with `args`. */
function runStage(w, { managed = true, principal = P, args = START } = {}) {
  const call = { tool: START_TOOL, args: structuredClone(args), principal: { key: principal, name: NAMES[principal] }, signal: new AbortController().signal }
  return w.wd.startOverride.stages[STAGE]({ sessionId: ROOT, managed }, call)
}
/** Nothing briefed, claimed or armed. */
const assertUntouched = (w, label) => assert.deepEqual([w.store.get(ROOT), w.claims(), w.timers.pending.size], [undefined, false, 0], label)
/** `count` code points of `ch`. */
const points = (ch, count) => ch.repeat(count)

test('DT: superviseAllStarts on → {tool: session_start, stages: {afterManaged}} with no before, after or replace; off or unset → undefined', async (t) => {
  const w = await watchdogWorld(t, { config: on() })
  const def = w.wd.startOverride
  assert.equal(def.tool, START_TOOL)
  assert.deepEqual(Object.keys(def.stages), [STAGE])
  assert.equal(typeof def.stages[STAGE], 'function')
  for (const hook of ['before', 'after', 'replace']) assert.equal(def[hook], undefined, hook)
  for (const config of [{ superviseAllStarts: false }, {}]) assert.equal((await watchdogWorld(t, { config })).wd.startOverride, undefined, JSON.stringify(config))
})

test('UC: managed → briefed for the calling manager as watchdog_brief would: purpose "<title>\\n<message>", scope defaultScope trimmed; claimed and its patrol armed', async (t) => {
  const w = await watchdogWorld(t, { config: on({ defaultScope: '  tests only  ' }) })
  await runStage(w, { args: { ...START, title: '  ' + START.title + ' ', message: '\t' + START.message + '  ' } })
  const brief = w.store.get(ROOT)
  assert.deepEqual([brief?.principalKey, brief?.purpose, brief?.scope, brief?.paused], [P, START.title + NEWLINE + START.message, 'tests only', false])
  assert.equal(w.claims(), true)
  assert.deepEqual([...w.timers.pending.values()], [CONFIG.minCheckIntervalSeconds * MS])
  // As a watchdog_brief brief: that manager's own tools now see it.
  assert.equal((await w.brief()).code, CODE.conflict)
  assert.equal((await w.call(TOOL.refine, { scope: 'x' })).ok, true)
})

test('EP: defaultScope unset → scope ""; whitespace only → ""', async (t) => {
  for (const config of [on(), on({ defaultScope: '   ' })]) {
    const w = await watchdogWorld(t, { config })
    await runStage(w)
    assert.equal(w.store.get(ROOT)?.scope, '', JSON.stringify(config))
  }
})

// BVA on the joined purpose's length in code points: [label, title, message, expected purpose].
const T = 't'
const astral = '😀'
const LENGTHS = Object.freeze([
  ['499 (max − 1)', T, points('m', PURPOSE_MAX - 3), T + NEWLINE + points('m', PURPOSE_MAX - 3)],
  ['500 (max)', T, points('m', PURPOSE_MAX - 2), T + NEWLINE + points('m', PURPOSE_MAX - 2)],
  ['501 (max + 1)', T, points('m', PURPOSE_MAX - 1), T + NEWLINE + points('m', PURPOSE_MAX - 3) + ELLIPSIS],
  ['500 astral code points (1000 UTF-16 units)', astral, points(astral, PURPOSE_MAX - 2), astral + NEWLINE + points(astral, PURPOSE_MAX - 2)],
  ['501 astral code points', astral, points(astral, PURPOSE_MAX - 1), astral + NEWLINE + points(astral, PURPOSE_MAX - 3) + ELLIPSIS],
  ['a long title alone fills it', points('a', PURPOSE_MAX + 10), 'm', points('a', PURPOSE_MAX - 1) + ELLIPSIS],
  ['padding is trimmed before counting (500 after trim)', '   ' + T, points('m', PURPOSE_MAX - 2) + '   ', T + NEWLINE + points('m', PURPOSE_MAX - 2)],
])
test('BVA: the purpose is cut to 500 code points, its last one an ellipsis, only when longer', async (t) => {
  for (const [label, title, message, expected] of LENGTHS) {
    const w = await watchdogWorld(t, { config: on() })
    await runStage(w, { args: { ...START, title, message } })
    const purpose = w.store.get(ROOT)?.purpose
    assert.equal(purpose, expected, label)
    assert.ok([...purpose].length <= PURPOSE_MAX, label + ': ' + [...purpose].length + ' code points')
  }
})

// DT: the stage changes nothing and resolves: [label, world options, stage options, prepare(w)].
const UNCHANGED = Object.freeze([
  ['managed: false', {}, { managed: false }, undefined],
  ['another principal manages the session (forbidden)', { manager: Q }, {}, undefined],
  ['nobody manages the session (forbidden)', {}, {}, (w) => { w.state.manager = undefined }],
  ['no connector services (forbidden)', {}, {}, (w) => w.disconnect()],
])
test('DT: unmanaged, managed by another, or no services → nothing briefed, claimed or armed; the stage resolves', async (t) => {
  for (const [label, options, stage, prepare] of UNCHANGED) {
    const w = await watchdogWorld(t, { ...options, config: on() })
    prepare?.(w)
    await assert.doesNotReject(runStage(w, stage), label)
    assertUntouched(w, label)
  }
})

test('DT: the manager already briefed the session (conflict) → its brief stays as it was; the stage resolves', async (t) => {
  const w = await watchdogWorld(t, { config: on({ defaultScope: 'other scope' }) })
  assert.equal((await w.brief({ scope: 'mine' })).ok, true)
  const before = structuredClone(w.store.get(ROOT))
  await assert.doesNotReject(runStage(w))
  assert.deepEqual(w.store.get(ROOT), before)
  assert.equal(w.claims(), true)
})

test('DT: a brief of an earlier manager is replaced by the current manager\'s, as watchdog_brief replaces it', async (t) => {
  const w = await watchdogWorld(t, { manager: Q, config: on() })
  assert.equal((await w.brief({}, Q)).ok, true)
  w.state.manager = P
  await runStage(w)
  assert.deepEqual([w.store.get(ROOT)?.principalKey, w.store.get(ROOT)?.purpose], [P, START.title + NEWLINE + START.message])
  assert.notEqual(w.store.get(ROOT)?.purpose, PURPOSE)
  assert.equal(w.claims(), true)
})
