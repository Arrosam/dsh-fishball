/**
 * TURN-CUT (the lead, 2026-12-24; the live run of 8b5cfa7e6, item 7): a managed session whose turn a stop, a restart or a crash of
 * its DSH cut is told to its manager once, after the next start: one turn-finished {outcome: 'stopped', stop: {kind, message}} whose
 * message says that it was interrupted and did not finish. Nothing else is told anew, however often DSH restarts. When the turn was
 * waiting on a request, the message also says that the request is closed: nobody can answer it any more.
 *
 * Level: system, a real DSH process with the real connector row and a paired stock MCP client. Measured on 2026-12-24 (DSH
 * 0.3.0-rc.2): on a normal stop the connector is gone before the turn ends, so the stored log alone tells it: `turn/end`
 * {aborted, disposed} when the running step listens to the abort, no end at all when it does not, or after a kill.
 * Techniques: DT (how DSH stopped x what the session was doing), state transitions (cut -> told -> restarted again; row reloaded).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ENV, K1, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { connect, eventually, fresh, handOver, okCall, paired, userSession } from 'dsh-connector-test-helpers/connector-world/steps'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import {
  A, answer, asked, callsWith, listed, managed, pending, principal, qAnswer, questioned, reconnect, step, tok, world as requestsWorld,
} from 'dsh-connector-test-helpers/connector-world/interactions'
import { FIXTURE, IX, REFUSAL } from 'dsh-connector-test-helpers/connector-world/interactions-constants'

const { TOOL, EVENT_TYPE, TURN_OUTCOME } = K1
const ID = 'TURN-CUT'
const OPTIONS = Object.freeze({ timeout: 300_000 })
/** How long nothing more may come. */
const QUIET_MS = 4_000
/** The MCP endpoint limits how often a client asks: the inbox is read once a second at most. */
const READ_MS = 1_000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Where the connector keeps which turn of a managed session runs (the lead): the optional `turn` of its record. An older version kept none. */
const MARKER = Object.freeze({ folder: path.join('dsh_connector_routing', 'managed'), field: 'turn' })

const extension = path.join(import.meta.dirname, 'interrupted-turns-extension.mjs')
/** One DSH with a paired manager; answers {w, client(), restart(how, whileDown)}. */
async function world(t, sdk, label) {
  const w = await scenario(sdk, 'cut-' + label, { env: { [ENV.extension]: extension } })
  t.after(() => w.dsh.stop().catch(() => {}))
  const principal = await paired(t, w)
  let { client } = principal
  const x = {
    w, principal, client: () => client,
    /** DSH ends (`how`: 'stop' normally, 'kill' at once) and starts again on the same home. */
    async restart(how = 'stop', whileDown) {
      if (how === 'kill') {
        process.kill((await w.call('info')).pid, 'SIGKILL')
        assert.ok(await eventually(() => w.dsh.exited), 'harness: killed')
      } else await w.dsh.stop()
      await whileDown?.(w.home)
      await w.restart()
      client = await connect(t, w, { id: principal.id, value: principal.made.value })
    },
    /** Every pending event of the manager. */
    async events() {
      const out = []
      let cursor
      for (;;) {
        const page = await okCall(client, TOOL.inboxPoll, cursor === undefined ? {} : { cursor })
        out.push(...page.events)
        if (!page.hasMore) return out
        cursor = page.nextCursor
      }
    },
    /** The turn-finished events of `sessionId`, short: 'completed', or 'stopped <kind>'. */
    async told(sessionId, events) {
      return (events ?? await x.events()).filter((event) => event.type === EVENT_TYPE.turnFinished && event.sourceSessionId === sessionId)
    },
    async ackAll() {
      const receipts = (await x.events()).map(({ eventId, payloadDigest }) => ({ eventId, payloadDigest }))
      if (receipts.length > 0) await okCall(client, TOOL.inboxAck, { receipts })
    },
    /** A session the manager started, its first turn ended and told. */
    async started() {
      const { sessionId } = await okCall(client, TOOL.sessionStart, { folder: await w.call('folder', { name: fresh('fbtest-cut') }), title: 'fbtest cut', message: 'fbtest first', attachments: [] })
      assert.ok(await eventually(async () => (await x.told(sessionId)).length === 1), 'harness: the first turn is told')
      return sessionId
    },
    message: (sessionId) => okCall(client, TOOL.sessionMessage, { sessionId, message: 'fbtest next', attachments: [] }),
    /** Its next turn runs and stays running. */
    async runs(sessionId, { deaf } = {}) {
      await w.call('gate', { sessionId, deaf })
      await x.message(sessionId)
      assert.ok(await eventually(() => w.call('gated', { sessionId })), 'harness: the turn runs')
    },
  }
  return x
}
/** Waits until `check()`, which reads the inbox, holds; answers its last value. */
async function reads(check, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const value = await check()
    if (value || Date.now() > end) return value
    await sleep(READ_MS)
  }
}
const short = (events) => events.map(({ payload }) => payload.outcome + (payload.stop ? ' ' + payload.stop.kind : ''))
function assertInterrupted(events, where) {
  assert.equal(events.length, 1, where + ': told once: ' + JSON.stringify(events.map(({ payload }) => payload)))
  const [{ payload }] = events
  assert.equal(payload.outcome, TURN_OUTCOME.stopped, where)
  assert.ok(typeof payload.stop?.kind === 'string' && payload.stop.kind !== '', where + ': stop.kind')
  assert.match(payload.stop.message, /interrupted/, where)
  assert.match(payload.stop.message, /did not finish/, where)
  assert.equal(payload.finalMessage, undefined, where + ': no final message')
}

const row = (sdk, name, title, fn) => test(caseName(sdk, ID, name, title), OPTIONS, fn)

/** What a session is doing when DSH stops: `prepare(x)` answers its id. Each is told nothing after the restart. */
const NOT_TOLD = Object.freeze({
  'handed over, never ran since': async (x) => { const { sessionId } = await userSession(x.w); await handOver(x.w, sessionId, x.principal.principalKey); return sessionId },
  'its last turn completed': (x) => x.started(),
  'its last turn failed': async (x) => {
    const id = await x.started()
    await x.w.call('failNext', { sessionId: id, code: 'QUOTA' })
    await x.message(id)
    assert.ok(await reads(async () => (await x.told(id)).length === 2), 'harness: the failure is told')
    return id
  },
  'its last turn was stopped by the owner': async (x) => {
    const id = await x.started()
    await x.runs(id)
    await x.w.call('userStop', { sessionId: id })
    assert.ok(await reads(async () => (await x.told(id)).length === 2), 'harness: the stop is told')
    return id
  },
  'its last turn was stopped by its manager': async (x) => {
    const id = await x.started()
    await x.runs(id)
    await okCall(x.client(), TOOL.sessionStop, { sessionId: id, reason: 'fbtest stop' })
    assert.ok(await eventually(async () => (await x.w.call('agentStatus', { sessionId: id })) === 'idle'), 'harness: stopped')
    await sleep(1_000)
    return id
  },
  'running, but released by its manager': async (x) => { const id = await x.started(); await x.runs(id); await okCall(x.client(), TOOL.sessionRelease, { sessionId: id, reason: 'fbtest release' }); return id },
  'running, but taken back by the owner': async (x) => {
    const id = await x.started()
    await x.runs(id)
    const out = await x.w.service(SURFACE.service.handover, 'takeBack', id)
    assert.equal(out.value?.ok, true, JSON.stringify(out))
    return id
  },
})

export function registerInterruptedTurnCases(sdk) {
  for (const how of ['stop', 'kill']) row(sdk, 'DT ' + how, 'DSH ends by a ' + how + ' while two managed sessions run (one step listens to the abort, one does not), others do not: after the restart each of the two is told interrupted once, no other anything; after a second and a third restart nothing new', async (t) => {
    const x = await world(t, sdk, how)
    const quiet = {}
    for (const [name, prepare] of Object.entries(NOT_TOLD)) quiet[name] = await prepare(x)
    const cut = { 'a step that listens': await x.started(), 'a step that does not': await x.started() }
    await sleep(1_000)
    await x.ackAll()
    await x.runs(cut['a step that listens'])
    await x.runs(cut['a step that does not'], { deaf: true })
    await x.restart(how)
    await reads(async () => { const events = await x.events(); return (await Promise.all(Object.values(cut).map((id) => x.told(id, events)))).every((told) => told.length > 0) })
    await sleep(QUIET_MS)
    const events = await x.events()
    for (const [name, id] of Object.entries(cut)) await t.test('told: ' + name, async () => assertInterrupted(await x.told(id, events), name))
    for (const [name, id] of Object.entries(quiet)) await t.test('not told: ' + name, async () => assert.deepEqual(short(await x.told(id, events)), []))
    for (const next of ['second', 'third']) await t.test('nothing new after the ' + next + ' restart', async () => {
      await x.restart()
      await sleep(QUIET_MS)
      const now = await x.events()
      assert.deepEqual(now.map(({ eventId }) => eventId), events.map(({ eventId }) => eventId), 'the same events')
      for (const [name, id] of Object.entries(cut)) assertInterrupted(await x.told(id, now), name)
    })
  })

  row(sdk, 'EP subagent', 'a session whose own turn ended while its subagent runs, DSH stopped then: neither the subagent\'s cut turn nor the session is told anything, also after another restart', async (t) => {
    const x = await world(t, sdk, 'subagent')
    const root = await x.started()
    await x.ackAll()
    await x.w.call('gate', { sessionId: root })
    await x.message(root)
    assert.ok(await eventually(() => x.w.call('gated', { sessionId: root })), 'harness: the root runs')
    const child = await x.w.call('spawnHeld', { parentId: root })
    assert.ok(await eventually(() => x.w.call('modelHeld', { sessionId: child })), 'harness: the subagent runs')
    await x.w.call('ungate', { sessionId: root })
    assert.equal(await x.w.call('waitIdle', { sessionId: root }), 'idle')
    for (const next of ['first', 'second']) {
      await x.restart()
      await sleep(QUIET_MS)
      assert.deepEqual(short(await x.told(child)), [], 'the subagent, ' + next + ' restart')
      assert.deepEqual(short(await x.told(root)), [], 'the root, ' + next + ' restart')
    }
  })

  row(sdk, 'ST row reload', 'only the connector row is reloaded while a turn runs: nothing is told then; the turn\'s real end is told once as completed; nothing new after a restart', async (t) => {
    const x = await world(t, sdk, 'reload')
    const id = await x.started()
    await x.ackAll()
    await x.runs(id)
    await x.w.call('reloadRow', { id: SURFACE.rowId })
    assert.ok(await eventually(async () => (await x.w.call('services', { names: [SURFACE.service.handover] }))[SURFACE.service.handover].present), 'harness: the row is back')
    await sleep(QUIET_MS)
    assert.equal(await x.w.call('agentStatus', { sessionId: id }), 'running', 'harness: the turn goes on')
    assert.deepEqual(short(await x.told(id)), [], 'while it runs')
    await x.w.call('ungate', { sessionId: id })
    await reads(async () => (await x.told(id)).length > 0)
    await sleep(QUIET_MS)
    assert.deepEqual(short(await x.told(id)), ['completed'], 'its real end')
    await x.restart()
    await sleep(QUIET_MS)
    assert.deepEqual(short(await x.told(id)), ['completed'], 'after a restart')
  })

  row(sdk, 'ST row reload, then a stop', 'the connector row is reloaded while a turn runs and DSH stops during that same turn: told interrupted once', async (t) => {
    const x = await world(t, sdk, 'reload-stop')
    const id = await x.started()
    await x.ackAll()
    await x.runs(id)
    await x.w.call('reloadRow', { id: SURFACE.rowId })
    assert.ok(await eventually(async () => (await x.w.call('services', { names: [SURFACE.service.handover] }))[SURFACE.service.handover].present), 'harness: the row is back')
    await sleep(QUIET_MS)
    assert.equal(await x.w.call('agentStatus', { sessionId: id }), 'running', 'harness: the turn goes on')
    await x.restart()
    await reads(async () => (await x.told(id)).length > 0)
    await sleep(QUIET_MS)
    assertInterrupted(await x.told(id), 'after the restart')
  })

  row(sdk, 'ST handed over while it runs', 'the owner hands over a session whose turn runs, and DSH stops during that turn: told interrupted once', async (t) => {
    const x = await world(t, sdk, 'handover')
    const { sessionId } = await userSession(x.w)
    await x.w.call('gate', { sessionId })
    await x.w.call('ownerSays', { sessionId, text: 'fbtest own words' })
    assert.ok(await eventually(() => x.w.call('gated', { sessionId })), 'harness: its turn runs')
    await handOver(x.w, sessionId, x.principal.principalKey)
    await sleep(1_000)
    await x.restart()
    await reads(async () => (await x.told(sessionId)).length > 0)
    await sleep(QUIET_MS)
    assertInterrupted(await x.told(sessionId), 'after the restart')
  })

  row(sdk, 'ST closed while DSH runs', 'DSH closes one session\'s agent during its turn and runs on: told interrupted at once; nothing more after a restart', async (t) => {
    const x = await world(t, sdk, 'closed')
    const id = await x.started()
    await x.ackAll()
    await x.runs(id)
    assert.equal(await x.w.call('closeAgent', { sessionId: id }), true, 'harness: closed')
    await reads(async () => (await x.told(id)).length > 0)
    await sleep(QUIET_MS)
    assertInterrupted(await x.told(id), 'at once')
    await x.restart()
    await sleep(QUIET_MS)
    assertInterrupted(await x.told(id), 'after a restart')
  })

  row(sdk, 'EP first start after the update', 'the stored connector data are an older version\'s, which kept nothing about running turns: a turn a kill cut before is not told; one cut after that start is', async (t) => {
    const x = await world(t, sdk, 'update')
    const [old, next] = [await x.started(), await x.started()]
    await x.ackAll()
    await x.runs(old)
    let removed = 0
    await x.restart('kill', (home) => { removed = stripped(home) })
    assert.ok(removed > 0, 'harness: the running turn is kept in the managed session\'s record')
    await sleep(QUIET_MS)
    assert.deepEqual(short(await x.told(old)), [], 'cut before the update')
    await x.runs(next)
    await x.restart()
    await reads(async () => (await x.told(next)).length > 0)
    await sleep(QUIET_MS)
    assertInterrupted(await x.told(next), 'cut after it')
    assert.deepEqual(short(await x.told(old)), [], 'the old one, still')
  })

  for (const how of ['stop', 'kill']) row(sdk, 'DT waiting on a request, ' + how, 'DSH ends by a ' + how + ' while three managed sessions wait: on a permission request their manager had read and acked, on one it had never read, on a question it had read and acked → after the restart each is told interrupted once, after its request in the box, the message also saying that the request is closed; approvals_list lists nothing; answering the old offer is refused as expired', async (t) => {
    const w = await requestsWorld(sdk, 'cut-request-' + how)
    t.after(() => w.dsh.stop().catch(() => {}))
    let p = await principal(t, w)
    const read = await asked(w, p, await managed(w, p))
    const question = await questioned(w, p, await managed(w, p, IX.preset.ask))
    const receipts = (await pending(p.client)).map(({ eventId, payloadDigest }) => ({ eventId, payloadDigest }))
    await okCall(p.client, TOOL.inboxAck, { receipts })
    const unread = { sid: await managed(w, p), text: tok('unread') }
    await w.call('driveStart', { sessionId: unread.sid, text: tok('user'), script: [step(IX.fixture.askTool, { text: unread.text }, tok('call')), [{ text: 'done' }]] })
    assert.ok(await eventually(async () => (await callsWith(w, unread.text, unread.sid)).length === 1), 'harness: its call asks')
    await sleep(1_000)
    if (how === 'kill') {
      process.kill((await w.call('info')).pid, 'SIGKILL')
      assert.ok(await eventually(() => w.dsh.exited), 'harness: killed')
    }
    await w.restart()
    p = await reconnect(t, w, p)
    const told = (events, sid) => events.filter((event) => event.type === EVENT_TYPE.turnFinished && event.sourceSessionId === sid)
    await reads(async () => { const events = await pending(p.client); return [read, question, unread].every(({ sid }) => told(events, sid).length > 0) })
    await sleep(QUIET_MS)
    const events = await pending(p.client)
    const offered = events.find((event) => event.type === EVENT_TYPE.permission && event.sourceSessionId === unread.sid)
    assert.ok(offered, 'the request nobody had read is still in the box')
    Object.assign(unread, { event: offered, d: offered.payload, offer: offered.offer })
    for (const [name, request] of Object.entries({ 'a permission request, read and acked': read, 'a permission request, never read': unread, 'a question, read and acked': question })) await t.test(name, async () => {
      const its = told(events, request.sid)
      assertInterrupted(its, name)
      assert.match(its[0].payload.stop.message, /request/)
      assert.match(its[0].payload.stop.message, /closed/)
      assert.ok(its[0].sequence > request.event.sequence, 'after the request: ' + its[0].sequence + ' > ' + request.event.sequence)
      assert.deepEqual(await listed(p, request.sid), [], 'nothing is pending')
      const late = request === question ? await qAnswer(p, request, { answers: FIXTURE.answer.blue }) : await answer(p, request, A.allow())
      assert.deepEqual([late.ok, late.code], [false, REFUSAL.expired], JSON.stringify(late))
    })
  })
}

/** Removes the marker of every managed session, as an older version left its records; answers how many there were. */
function stripped(home) {
  let removed = 0
  for (const entry of fs.readdirSync(home, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.parentPath.endsWith(MARKER.folder)) continue
    const file = path.join(entry.parentPath, entry.name)
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
    // The record itself, or the storage's envelope around it.
    for (const record of [stored, ...Object.values(stored)]) if (record !== null && typeof record === 'object' && Object.hasOwn(record, MARKER.field)) { delete record[MARKER.field]; removed += 1 }
    fs.writeFileSync(file, JSON.stringify(stored))
  }
  return removed
}
