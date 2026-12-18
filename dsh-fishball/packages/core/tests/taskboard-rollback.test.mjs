import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { STATE, TARGETS } from '../contracts/constants.js'
import { CORE, DSH, EVENT_TYPE, SOURCE, TOOL, WAIT, keyOf } from './events/constants.mjs'
import { eventually, makeEvent, newRoot, openWorld, removeRoot } from './events/world.mjs'
import { NOTICE_WORLD as NOTICES } from './manager/notice-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

const BOARD = Object.freeze({ pluginId: 'fishball-taskboard', types: ['work-lifecycle', 'work-arm-request'] })
const FIXTURE = Object.freeze({
  eventNumbers: { mailbox: 9200, pending: 9210, message: 9220 },
  home: 'fbtest-taskboard-rollback', extension: path.join(import.meta.dirname, 'manager', 'notice-world.mjs'),
  guarded: 'guarded-v2', unguarded: 'unguarded-v1', mail: 'pending-mail',
  receipt: { duplicate: 'duplicate', queued: 'queued' },
})
const options = { timeout: WAIT.testMs }
const receiptOf = ({ eventId, payloadDigest }) => ({ eventId, payloadDigest })

const oldEvents = (base) => BOARD.types.map((type, i) => makeEvent(type, base + i, { payload: { sessionId: 'fbtest-taskboard-work' } }))

async function seedOpenLedger(world, events) {
  const table = world.ctx.storageDomain.get(CORE.ledger.domain).table(CORE.ledger.table)
  for (const { marker, ...event } of events) {
    const key = keyOf(TARGETS.key.kind.event, SOURCE.a, event.eventId)
    // Before rollback these receipts could be pending without waking or being acked. Write the
    // historical rows at rest, not through the intake whose rollback behavior is under test.
    await table.put(key, {
      key, eventId: event.eventId, event: { ...event, source: SOURCE.a }, sequence: event.sequence,
      state: STATE.open, attempt: randomUUID(), acked: false,
    })
  }
}

const eventTurns = async (world) => (await world.sessionLog()).filter(({ type }) => type === DSH.turnStart).length

async function assertNoRetiredDelivery(world, retired) {
  const inbox = [...world.agent.inbox.nextTurn, ...world.agent.inbox.nextStep]
  for (const { marker } of retired) {
    assert.equal(JSON.stringify(inbox).includes(marker), false, marker + ' is queued in the inbox')
    assert.deepEqual(await world.admissions(marker), [], marker + ' became a user/message')
    assert.deepEqual(world.modelRequestsWith(marker), [], marker + ' reached the model')
  }
}

test('Task Board rollback: retired mailbox and previously quiet ledger events are acked without delivery or wake', options, async (t) => {
  const root = await newRoot()
  let world
  t.after(async () => { try { await world?.close() } finally { await removeRoot(root) } })
  const open = () => openWorld(root, { secondTarget: true })
  const mailboxOnly = oldEvents(FIXTURE.eventNumbers.mailbox)
  const previouslyQuiet = oldEvents(FIXTURE.eventNumbers.pending)
  const retired = [...previouslyQuiet, ...mailboxOnly]
  world = await open()
  await seedOpenLedger(world, previouslyQuiet)
  const { link, second } = world
  await world.close()
  world = undefined
  // The connector kept these across restart: A has the replay of its open rows; B has unseen rows.
  link.publishAll(previouslyQuiet)
  second.publishAll(mailboxOnly)

  world = await open()
  await world.settle()
  await assertNoRetiredDelivery(world, retired)
  assert.equal(await eventTurns(world), 0, 'retired events woke Fishball on recovery')
  for (const [target, events] of [[world.link, previouslyQuiet], [world.second, mailboxOnly]]) {
    assert.ok(target.calls.some(({ name }) => name === TOOL.inboxPoll), 'startup never polled the connector')
    const receipts = target.calls.filter(({ name }) => name === TOOL.inboxAck).flatMap(({ args }) => args.receipts)
    assert.deepEqual(receipts, events.map(receiptOf), 'expected original receipts on their originating target only')
    assert.ok(events.every(({ eventId }) => target.acked(eventId)), 'the connector did not accept every original receipt')
  }

  const message = makeEvent(EVENT_TYPE.message, FIXTURE.eventNumbers.message)
  world.second.publish(message)
  await eventually(() => world.modelRequestsWith(message.marker).length > 0, 'ordinary connector message reaches Fishball')
  await world.settle()
  assert.equal((await world.admissions(message.marker)).length, 1)
  assert.equal(await eventTurns(world), 1, 'only the ordinary connector message should wake Fishball')
  await assertNoRetiredDelivery(world, retired)
})

const notice = (pluginId, label) => ({ pluginId, dedupeKey: pluginId + ':' + label, text: 'FBTEST notice ' + label, wake: true })
const guarded = notice(BOARD.pluginId, FIXTURE.guarded)
const unguarded = notice(BOARD.pluginId, FIXTURE.unguarded)
const mail = notice(NOTICES.mail.pluginId, FIXTURE.mail)

const pendingNotice = (input, fields = {}) => ({ notice: { ...input, ...fields }, id: randomUUID() })

async function noticeWorld(t, rows) {
  const home = newHome(FIXTURE.home)
  let child
  t.after(async () => { try { await child?.stop() } finally { removeHome(home, FIXTURE.home) } })
  async function boot() {
    child = await bootCore(home, { extension: FIXTURE.extension, profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 } } })
    return (await child.call('ensure')).id
  }
  const journal = rows.map(({ notice, id }) => JSON.stringify({ ...notice, state: NOTICES.state.pending, notificationId: id, message: { id } }))
  await writeFile(path.join(home, NOTICES.journal), journal.join('\n') + '\n', { mode: NOTICES.fileMode })
  const sessionId = await boot()
  assert.ok(sessionId, 'manager session was not created')
  return {
    call: (op, args) => child.call(op, args),
    async restartWith(...rows) {
      // Seed pending journal rows only: the crash cut before any inbox handoff.
      for (const row of rows) await child.call('seedJournalNotice', { ...row, sessionId, cut: NOTICES.cut.journalOnly })
      await child.kill()
      assert.equal(child.exited?.signal, 'SIGKILL')
      assert.equal(await boot(), sessionId, 'restart opened a different manager session')
    },
    async snapshot() {
      await child.call('noticeWaitIdle', { sessionId })
      return child.call('noticeSnapshot', { sessionId })
    },
  }
}

function assertNoticeDelivery({ turns, admissions, pending, insertions }, expectedTurns, ...rows) {
  const delivered = rows.map(({ notice: { pluginId, text }, id }) => ({ pluginId, text, id }))
  assert.equal(turns, expectedTurns, 'unexpected manager wake count')
  assert.deepEqual(admissions, delivered, 'unexpected notice admission in Fishball')
  assert.deepEqual(insertions, delivered, 'unexpected inbox handoff in Fishball')
  assert.deepEqual(pending, [], 'a notice was left in the manager inbox')
}

// F02 (DESIGN §41.3): a pending pre-queue mail row is a trace of the removed mail triage, not a policy-gated notice:
// it is never handed off at recovery, and its producer cannot submit it again (wake-invalid, R4).
test('Task Board rollback: guarded pending v2 notices never hand off; unguarded recovers as before; a pending mail row never recovers', options, async (t) => {
  const retired = pendingNotice(guarded, { guarded: true })
  const pendingMail = pendingNotice(mail)
  // All pre-queue rows must exist before the one-time journal import.
  const legacy = pendingNotice(unguarded)
  const world = await noticeWorld(t, [retired, legacy])
  await world.restartWith(pendingMail)
  assertNoticeDelivery(await world.snapshot(), 0)

  await assert.rejects(world.call('managerNotify', mail), (error) => error.info?.code === NOTICES.refusal.invalid)
  assertNoticeDelivery(await world.snapshot(), 0)

  await world.restartWith()
  await world.call('registerBoardSource', BOARD)
  await eventually(async () => (await world.snapshot()).turns === 1, 'board source recovers unguarded wake')
  const recovered = await world.snapshot()
  assert.ok(recovered.insertions[0]?.id)
  legacy.id = recovered.insertions[0].id
  assertNoticeDelivery(await world.snapshot(), 1, legacy)
  assert.deepEqual(await world.call('managerNotify', guarded), { status: FIXTURE.receipt.duplicate })
  assertNoticeDelivery(await world.snapshot(), 1, legacy)
})
