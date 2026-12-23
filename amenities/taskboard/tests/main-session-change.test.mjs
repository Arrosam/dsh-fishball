// The board follows main's session id (the restart board refusal of 2026-12-22, R2 and R3), over the row's apply with a fake
// core and a fake Cordis context (./row-host.mjs). The bug: after a restart main's id is known only after the board's main
// setup, and no later frame named it. Requirements: whenever `manager.sessionId()` changes (`manager.onSessionChange`,
// which calls its listeners once the new id is answered), every open board reader gets a fresh frame naming it, with no
// board write: the page-stream topic (`{managerSessionId, board}`, both ids) and the fallback SSE (the board view itself).
// Unbinding from the instance withdraws the listener; a rebind follows the new instance only. A core without the member
// binds and works as before (every system row here runs on such a core: ./system/fake-core.mjs offers none).
// Techniques: state transitions (the id: absent, known, replaced; the binding: bound, unbound, rebound), EP (the
// member present or absent). The real restart is core's restart-board-frame-system.test.mjs; the tab is RBR-V (view).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { sseEvents } from 'fishball-test-helpers/sse-wire'
import { settle, untilOrFail } from 'fishball-test-helpers/wait'
import { applyRow, fakeCore, fakeHost } from './row-host.mjs'

/** Test data and harness timing. */
const RBR = Object.freeze({
  origin: 'http://127.0.0.1', page: '/api/fishball/page/events', fallback: '/api/fishball-taskboard/events',
  a: 'session-fishball-fbtest-rbr-a', b: 'session-fishball-fbtest-rbr-b', c: 'session-fishball-fbtest-rbr-c',
  waitMs: 5_000, ok: 200,
})
const { a: A, b: B, c: C } = RBR
/** A session id as a frame carries it: null while core knows no main. */
const wire = (id) => id ?? null
const topicIds = (id) => [wire(id), wire(id)]

/**
 * A core whose main id the case changes (`change`: sessionId() answers it, then each onSessionChange listener is told once)
 * and one open page: `frames` are the [managerSessionId, board.managerSessionId] of each board frame it reads, one when the
 * topic registers and one per onChange, as core's page stream reads it. The page reads on after the board leaves the topic,
 * so a late notification shows. `offers: false`: a core without the member.
 */
function sessionCore(id, { offers = true } = {}) {
  const listeners = new Set()
  const frames = []
  const page = {
    register(_topic, topic) {
      const read = () => { const frame = topic.frame(RBR.origin + RBR.page); frames.push([wire(frame.managerSessionId), wire(frame.board?.managerSessionId)]) }
      read()
      topic.onChange(read)
      return () => {}
    },
  }
  const manager = {
    sessionId: () => id,
    ...(offers ? { onSessionChange(fn) { listeners.add(fn); return () => { listeners.delete(fn) } } } : {}),
  }
  const core = fakeCore({ page }, { manager })
  return Object.assign(core, { frames, listeners, change(next) { id = next; for (const fn of [...listeners]) fn(next) } })
}
/** The row applied over `core`, once its binding finished. */
async function boundRow(t, core) {
  const host = fakeHost()
  host.provide(core.instance)
  await applyRow(t, host)
  await bound(core)
  return host
}
async function bound(core) {
  await untilOrFail(() => core.setups > 0 && core.frames.length > 0, RBR.waitMs, 'the board to bind and register its page topic')
  await settle()
}
/** One open reader of the board's fallback event stream: the managerSessionId of each board view it received. */
async function openFallback(t, host) {
  const abort = new AbortController()
  t.after(() => abort.abort())
  const response = await host.routes.get(RBR.fallback).fetch(new Request(RBR.origin + RBR.fallback, { signal: abort.signal }))
  assert.equal(response.status, RBR.ok, 'the fallback stream opens')
  const ids = []
  const decoder = new TextDecoder()
  const pump = async () => {
    let buffer = ''
    for await (const chunk of response.body) {
      const { data, rest } = sseEvents(buffer + decoder.decode(chunk, { stream: true }))
      buffer = rest
      ids.push(...data.map((text) => wire(JSON.parse(text).managerSessionId)))
    }
  }
  void pump().catch(() => {})
  await untilOrFail(() => ids.length > 0, RBR.waitMs, 'the fallback stream\'s first frame')
  return ids
}

const ID_CHANGES = Object.freeze([
  ['absent, then known (a restart)', undefined, [A]],
  ['known, then absent, then another (a clear)', A, [undefined, B]],
])
for (const [label, start, steps] of ID_CHANGES) {
  caseTest('RBR-ST-01', label, 'after each change of main\'s id the open page and the open fallback stream both get a fresh frame naming it, and the board is not written', async (t) => {
    const core = sessionCore(start)
    const host = await boundRow(t, core)
    const fallback = await openFallback(t, host)
    assert.deepEqual([core.frames.at(-1), fallback.at(-1)], [topicIds(start), wire(start)], 'precondition: the frames before the change')
    const written = host.writes.length
    for (const id of steps) {
      const seen = [core.frames.length, fallback.length]
      core.change(id)
      await settle()
      assert.ok(core.frames.length > seen[0] && fallback.length > seen[1], 'both readers get a fresh frame for ' + id)
      assert.deepEqual([core.frames.at(-1), fallback.at(-1)], [topicIds(id), wire(id)], 'both frames name ' + id)
    }
    assert.equal(host.writes.length, written, 'no board write')
  })
}

/** How a binding ends: core is gone, the row is disposed, or another core replaces it (the board then follows that one). */
const ENDINGS = Object.freeze([
  ['core gone', (host) => host.provide(undefined)],
  ['row disposed', (host) => host.disposeRow()],
  ['core replaced', (host, next) => host.provide(next.instance), true],
])
for (const [label, end, rebinds] of ENDINGS) {
  caseTest('RBR-ST-02', label, 'the unbound core keeps no listener and its later changes reach no reader' + (rebinds ? '; the replacement\'s changes do, naming its own main' : ''), async (t) => {
    const [core, next] = [sessionCore(A), sessionCore(B)]
    const host = await boundRow(t, core)
    assert.ok(core.listeners.size > 0, 'precondition: the bound board listens')
    end(host, next)
    if (rebinds) await bound(next)
    await settle()
    assert.equal(core.listeners.size, 0, 'the listener is withdrawn')
    const seen = [core.frames.length, next.frames.length]
    core.change(C)
    await settle()
    assert.deepEqual([core.frames.length, next.frames.length], seen, 'no frame after the old core\'s change')
    if (!rebinds) return
    next.change(C)
    await settle()
    assert.deepEqual(next.frames.at(-1), topicIds(C), 'the replacement is followed')
  })
}

caseTest('RBR-EP-01', 'core without onSessionChange', 'the board binds once without a warning and its frames name main as before', async (t) => {
  const core = sessionCore(A, { offers: false })
  const host = await boundRow(t, core)
  assert.deepEqual([core.setups, host.warnings], [1, []])
  assert.deepEqual([core.frames.at(-1), (await openFallback(t, host)).at(-1)], [topicIds(A), A])
})
