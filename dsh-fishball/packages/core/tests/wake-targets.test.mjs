import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { storageContext } from './identity/storage.mjs'

const load = (file) => importBound(resolve(import.meta.dirname, '../src/wake-queue', file))
const { openWakeStore } = await load('store.js')
const { createWakeQueue } = await load('queue.js')
const { buildWakeMessage } = await load('message.js')

const MAIN = Object.freeze({ kind: 'main' })
const A = Object.freeze({ kind: 'task', sessionId: 'session-A' })
const B = Object.freeze({ kind: 'task', sessionId: 'session-B' })
const WAKE = Object.freeze({ origin: 'plugin', source: 'board', key: 'same', wake: true, summary: 'ready' })
const REF = Object.freeze({ targetId: 'connector-only' })
const ADMIT = 'admitted'
const INVALID = { code: 'wake-invalid' }
const UNAVAILABLE = { code: 'wake-unavailable' }
const CONFLICT = 'wake-conflict'
const SECOND = 'second'
const STAMP = 1_800_000_000_000
const NO_DELAY = 0
const event = (target, key = WAKE.key) => ({ ...WAKE, target, key, payloadRef: { ...REF } })
const pair = () => [event(A), event(B)]
const identity = ({ target, source, key, seq }) => ({ target, source, key, seq })
const seqs = (records) => records.map(({ seq }) => seq)

// Recreate the entire DSH storage stack: no queue, domain or JSON backend cache survives.
async function fixture(t) {
  const dirs = new TempDirsHelper()
  const root = dirs.make('fbtest-q01-')
  let ctx, queue
  async function close() {
    try { await queue?.close() } finally { await ctx?.fiber.dispose() }
    ctx = queue = undefined
  }
  t.after(async () => {
    try { await close() } finally { await dirs.remove(root) }
  })
  async function reopen() {
    await close()
    const storage = await storageContext(root)
    ctx = storage.ctx
    const store = await openWakeStore(ctx, storage.helpers)
    queue = createWakeQueue({ store, now: () => STAMP, delaySeconds: () => NO_DELAY })
    return { store, queue, a: queue.forTarget(A), b: queue.forTarget(B), reopen }
  }
  return reopen()
}

function expectRecords(records, target, keys = [WAKE.key]) {
  assert.deepEqual(records.map(({ target, source, key, payloadRef }) => ({ target, source, key, payloadRef })),
    keys.map((key) => ({ target, source: WAKE.source, key, payloadRef: REF })))
  assert.ok(seqs(records).every(Number.isSafeInteger))
}

function claim(port, target, keys) {
  const { messageId } = port.take()
  const members = port.members(messageId)
  expectRecords(members, target, keys)
  const items = decodeWakeSource(buildWakeMessage(messageId, members))
  assert.ok(port.ownsCopy(messageId, items))
  return { messageId, items, members: members.map(identity) }
}

function snapshot(port, copy) {
  const { messageId, members, items } = copy
  return structuredClone({
    messageId, members, owns: port.ownsCopy(messageId, items),
    pending: port.pending().map(identity), continuation: port.awaitingRequest() ?? null,
  })
}

async function admitA(t) {
  const world = await fixture(t)
  const { queue, a, b } = world
  await queue.enqueue(pair())
  expectRecords(a.pending(), A)
  expectRecords(b.pending(), B)
  assert.equal(queue.take(), null)
  const pendingB = structuredClone(b.pending())
  const copy = claim(a, A)
  const { messageId, items } = copy
  assert.deepEqual(b.members(messageId), [])
  assert.equal(b.ownsCopy(messageId, items), false)
  assert.deepEqual(b.pending(), pendingB)
  await a.settle(messageId, ADMIT)
  assert.deepEqual(a.pending(), [])
  assert.deepEqual(b.pending(), pendingB)
  return { ...world, copy, pendingB }
}

test('Q01-1: after admission and a cold reopen, B alone can claim board/same', async (t) => {
  const { a, copy, pendingB, reopen } = await admitA(t)
  const before = { a: snapshot(a, copy), b: pendingB.map(identity) }
  const next = await reopen()
  assert.equal(next.queue.take(), null)
  assert.equal(next.a.take(), null)
  assert.ok(next.a.ownsCopy(copy.messageId, copy.items))
  assert.equal(next.b.ownsCopy(copy.messageId, copy.items), false)
  assert.deepEqual(next.b.pending().map(identity), before.b)
  const other = claim(next.b, B)
  assert.deepEqual(other.members, before.b)
  assert.equal(next.b.take(), null)
  const after = { a: snapshot(next.a, copy), b: snapshot(next.b, other) }
  t.diagnostic('Q01-1 ' + JSON.stringify({ before, after }))
})

test('Q01-2: identical retries deduplicate; conflicts cannot replace a record or commit a prefix', async (t) => {
  const { copy, reopen } = await admitA(t)
  const { queue, a, b } = await reopen()
  const state = () => structuredClone([queue.pending(), a.pending(), b.pending()])
  const original = state()
  expectRecords(b.pending(), B)
  const evidence = () => ({ a: snapshot(a, copy), b: b.pending().map(identity) })
  const before = evidence()
  const conflicts = []
  await queue.enqueue(pair())
  assert.deepEqual(state(), original)
  for (const target of [A, B]) {
    const changed = { ...event(target), summary: 'changed' }
    await assert.rejects(async () => queue.enqueue([event(MAIN, SECOND), changed]), (error) => {
      conflicts.push({ target, code: error.code })
      return error.code === CONFLICT
    })
    assert.deepEqual(state(), original)
    assert.ok(a.ownsCopy(copy.messageId, copy.items))
  }
  // Retry the originals again on disk: a failed write must not change the terminal fingerprint either.
  const next = await reopen()
  await next.queue.enqueue(pair())
  assert.equal(next.queue.take(), null)
  assert.equal(next.a.take(), null)
  const after = { a: snapshot(next.a, copy), b: next.b.pending().map(identity) }
  assert.deepEqual(after, before)
  t.diagnostic('Q01-2 ' + JSON.stringify({ before, conflicts, after }))
})

function admit(port, { sessionId }, { messageId, members }) {
  return port.settle(messageId, ADMIT, seqs(members), [], { messageId, sessionId })
}

test('Q01-3: concurrent admissions keep their own members and only B resumes after finishing A', async (t) => {
  const { queue, a, b, reopen } = await fixture(t)
  await queue.enqueue([...pair(), event(B, SECOND), event(A, SECOND)])
  const keys = [WAKE.key, SECOND]
  const first = claim(a, A, keys)
  const second = claim(b, B, keys)
  await Promise.all([admit(a, A, first), admit(b, B, second)])
  const before = { a: snapshot(a, first), b: snapshot(b, second) }
  for (const [state, target] of [[before.a, A], [before.b, B]]) {
    assert.equal(state.owns, true)
    assert.deepEqual(state.pending, [])
    assert.equal(state.continuation.messageId, state.messageId)
    assert.equal(state.continuation.sessionId, target.sessionId)
  }
  assert.equal(queue.awaitingRequest(), undefined)
  await a.finishRequest(second.messageId)
  assert.deepEqual(b.awaitingRequest(), before.b.continuation)
  await a.finishRequest(first.messageId)
  const next = await reopen()
  const after = { a: snapshot(next.a, first), b: snapshot(next.b, second) }
  assert.deepEqual(after, { a: { ...before.a, continuation: null }, b: before.b })
  assert.equal(next.queue.awaitingRequest(), undefined)
  assert.equal(next.a.ownsCopy(second.messageId, second.items), false)
  assert.equal(next.b.ownsCopy(first.messageId, first.items), false)
  t.diagnostic('Q01-3 ' + JSON.stringify({ before, after }))
})

test('Q01: omitted and explicit main agree; discard uses the captured destination, not connector targetId', async (t) => {
  const { queue, a, b, reopen } = await fixture(t)
  await queue.enqueue({ ...WAKE, payloadRef: REF })
  const target = { ...A }
  const port = queue.forTarget(target)
  const independent = { ...event(B), summary: 'different task content' }
  const write = queue.enqueue([event(MAIN), event(target), independent])
  target.sessionId = B.sessionId
  await write
  expectRecords(queue.pending(), MAIN)
  expectRecords(port.pending(), A)
  expectRecords(b.pending(), B)
  const { source, key } = WAKE
  const destination = { ...A }
  const discard = queue.discard([{ target: destination, source, key }])
  destination.sessionId = B.sessionId
  await discard
  assert.deepEqual(a.pending(), [])
  const next = await reopen()
  assert.equal(next.a.take(), null)
  const main = claim(next.queue, MAIN)
  expectRecords(next.queue.forTarget(MAIN).members(main.messageId), MAIN)
  assert.deepEqual(next.b.pending().map(({ summary }) => summary), [independent.summary])
  claim(next.b, B)
})

test('Q01: malformed destinations fail closed, including after a valid batch prefix', async (t) => {
  const { queue, a, b } = await fixture(t)
  const invalid = [null, A.sessionId, {}, { kind: 'worker' }, { kind: 'task' },
    ...['', ' ', false].map((sessionId) => ({ kind: 'task', sessionId }))]
  for (const target of invalid) {
    assert.throws(() => queue.forTarget(target), INVALID)
    await assert.rejects(async () => queue.enqueue([event(B), event(target)]), INVALID)
    await assert.rejects(async () => queue.discard([{ target, source: WAKE.source, key: WAKE.key }]), INVALID)
  }
  for (const port of [queue, a, b]) assert.deepEqual(port.pending(), [])
})

test('Q01: a foreign port cannot release or settle a claim even with its exact sequence', async (t) => {
  const { queue, a, b, reopen } = await fixture(t)
  await queue.enqueue(pair())
  const first = claim(a, A)
  const other = claim(b, B)
  const ids = seqs(first.members)
  assert.deepEqual(await b.restore(first.messageId, ids), [])
  assert.equal(await b.settle(first.messageId, ADMIT, ids), null)
  assert.deepEqual(a.members(first.messageId).map(identity), first.members)
  await a.restore(first.messageId, ids)
  assert.deepEqual(a.members(first.messageId), [])
  assert.deepEqual(claim(a, A).members, first.members)
  assert.deepEqual(b.members(other.messageId).map(identity), other.members)
  assert.equal(b.take(), null)
  const next = await reopen()
  assert.deepEqual(claim(next.a, A).members, first.members)
  assert.deepEqual(claim(next.b, B).members, other.members)
})

test('Q01: failed projections survive independently; replay and acknowledgement are scoped', async (t) => {
  const { queue, a, b, reopen } = await fixture(t)
  // The source is unavailable at admission. Only the queue can recover its work on the next open.
  const source = { origin: WAKE.origin, isCurrent: () => true }
  queue.registerSource({ ...source, async settle() { throw new Error('source unavailable') } })
  await queue.enqueue(pair())
  const first = claim(a, A)
  const second = claim(b, B)
  await a.settle(first.messageId, ADMIT)
  await b.settle(second.messageId, ADMIT)
  const next = await reopen()
  const outcomes = (port) => port.unapplied().map(({ target, messageId, outcome, members }) =>
    ({ target, messageId, outcome, members: members.map(identity) }))
  const expected = (target, { messageId, members }) => [{ target, messageId, outcome: ADMIT, members }]
  assert.deepEqual(outcomes(next.queue), [])
  assert.deepEqual(outcomes(next.a), expected(A, first))
  await next.a.applied(second.messageId)
  assert.deepEqual(outcomes(next.b), expected(B, second))
  const projected = []
  next.queue.registerSource({ ...source, async settle(record) { projected.push(identity(record)) } })
  await next.a.replayOutcomes()
  assert.deepEqual(projected, first.members)
  assert.deepEqual(outcomes(next.a), [])
  assert.deepEqual(outcomes(next.b), expected(B, second))
  await next.b.replayOutcomes()
  assert.deepEqual(projected, [...first.members, ...second.members])
  const final = await reopen()
  assert.deepEqual(final.a.unapplied(), [])
  assert.deepEqual(final.b.unapplied(), [])
})

// Only corrupt a private copy, so a rejected commit cannot change the fixture by reference.
async function rejectCorruption(store, corrupt) {
  let submitted = false
  await assert.rejects(async () => store.commit((original) => {
    const state = structuredClone(original)
    corrupt(state)
    submitted = true
    return { state, value: null }
  }), UNAVAILABLE)
  assert.ok(submitted)
}

test('Q01: storage refuses a pending sequence duplicated across task targets', async (t) => {
  const { store, queue, a, b, reopen } = await fixture(t)
  await queue.enqueue(pair())
  const pending = ({ a, b }) => [a.pending().map(identity), b.pending().map(identity)]
  const before = pending({ a, b })
  await rejectCorruption(store, ({ pending: [first, second] }) => {
    assert.notDeepEqual(first.target, second.target)
    assert.notEqual(first.seq, second.seq)
    second.seq = first.seq
  })
  assert.deepEqual(pending(await reopen()), before)
})

test('Q01: storage refuses a task continuation relabeled as main', async (t) => {
  const { store, queue, a, reopen } = await fixture(t)
  await queue.enqueue(event(A))
  const copy = claim(a, A)
  await admit(a, A, copy)
  const before = snapshot(a, copy)
  assert.equal(before.continuation.sessionId, A.sessionId)
  await rejectCorruption(store, ({ awaitingRequests: [entry] }) => {
    assert.deepEqual(entry.target, A)
    assert.equal(entry.request.messageId, copy.messageId)
    entry.target = MAIN
  })
  const next = await reopen()
  assert.equal(next.queue.awaitingRequest(), undefined)
  assert.deepEqual(snapshot(next.a, copy), before)
})

test('Q01: references from a reopened pending list cannot rewrite or redirect the stored wake', async (t) => {
  const { queue, reopen } = await fixture(t)
  await queue.enqueue(event(A))
  const next = await reopen()
  const [record] = next.a.pending()
  const original = structuredClone(record)
  // This checks queue state whether the API freezes the view or returns a defensive copy.
  Reflect.set(record, 'key', SECOND)
  Reflect.set(record.target, 'sessionId', B.sessionId)
  assert.deepEqual(next.a.pending(), [original])
  assert.deepEqual(next.b.pending(), [])
  await next.queue.enqueue(event(B))
  const final = await reopen()
  assert.deepEqual(final.a.pending(), [original])
  claim(final.a, A)
  claim(final.b, B)
})
