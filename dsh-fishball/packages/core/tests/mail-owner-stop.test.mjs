import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { noticeProducers } from './manager/notice-producers.mjs'
import { MAIL_WAKE_WINDOW, assertMailAcceptance } from './manager/mail-acceptance.mjs'
import { MAIL_WORLD as F } from './manager/mail-wake-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

// Requirement R1: an owner Stop of a Fishball manager turn holds mail wakes; a later message FROM THE OWNER
// clears it; a message that is not from the owner does not. One predicate decides "owner" (mail wake and direct reply).
const TEST = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'mail-owner-world.mjs'),
  home: 'fbtest-mail-owner-stop', timeout: 120_000, settleMs: 10_000, pollMs: 25,
  stopped: { kind: 'aborted', reason: { kind: 'user' } },
  // ASSUMPTION (confirm in stage 2): a cancel reason that is not the owner's Stop.
  otherCancel: { kind: 'system' },
})
const options = { timeout: TEST.timeout }
const mail = (suffix) => ({ pluginId: F.pluginId, dedupeKey: F.pluginId + ':' + suffix, text: 'FBTEST owner-stop mail ' + suffix, wake: true })

/**
 * Principal shapes of a user/message source (equivalence partitions) and whether each is the owner.
 * ASSUMPTION (confirm in stage 2): DSH marks the owner's chat message `{ kind: 'user' }` with no principal (the history
 * fixtures and direct-reply call that shape "owner"); any principal object is somebody else. The 'principal kind owner'
 * row is the other candidate shape (`principal.kind === 'owner'`): set its `owner` flag from the builder's hand-off notes.
 */
const SHAPES = Object.freeze([
  { name: 'principal omitted', source: { kind: 'user' }, owner: true },
  { name: 'agent principal', source: { kind: 'user', rpcId: 'rpc-2', principal: { kind: 'agent', id: 'other' } }, owner: false },
  { name: 'principal kind owner', source: { kind: 'user', principal: { kind: 'owner' } }, owner: false /* TBD stage 2 */ },
  { name: 'principal kind user', source: { kind: 'user', principal: { kind: 'user', id: 'someone' } }, owner: false },
  { name: 'empty principal object', source: { kind: 'user', principal: {} }, owner: false },
  { name: 'schedule source', source: { kind: 'schedule' }, owner: false },
])
const OWNER = SHAPES[0].source
const AGENT = SHAPES[1].source

async function fixture(t) {
  const home = newHome(TEST.home)
  let child
  let sessionId
  t.after(async () => { try { await child?.stop() } finally { removeHome(home, TEST.home) } })
  async function boot() {
    child = await bootCore(home, { ...noticeProducers(F.pluginId), extension: TEST.extension, profileConfig: { ...NATIVE_MANAGER, wake: MAIL_WAKE_WINDOW } })
    const { id } = await child.call('ensure')
    if (sessionId !== undefined) assert.equal(id, sessionId)
    sessionId = id
    await child.call('mailPolicy', { value: F.modes.allow })
  }
  await boot()
  const session = (op, args) => child.call(op, { sessionId, ...args })
  const f = {
    notify: (notice) => child.call('managerNotify', notice),
    delivery: (notice) => child.call('mailDelivery', { dedupeKey: notice.dedupeKey }),
    snapshot: () => session('mailSnapshot'),
    resume: () => child.call('resumeMailAfterOwnerStop'),
    refresh: () => child.call('refreshMailPolicy'),
    idle: () => session('mailWaitIdle'),
    turnAs: (source, text = 'FBTEST message') => session('turnAs', { source, text }),
    async busy() {
      await session('startTurn', { text: 'FBTEST turn to end early', holdAt: 1 })
      assert.ok(await until(() => session('held'), TEST.settleMs, TEST.pollMs), 'turn never became busy')
    },
    async ownerStop() {
      await f.busy()
      await session('stopTurn')
      await f.idle()
    },
    async cancelOther() {
      await f.busy()
      await session('cancelWith', { reason: TEST.otherCancel })
      await f.idle()
    },
    async reboot(crash = false) {
      if (crash) await child.kill(); else await child.stop()
      await boot()
    },
  }
  return f
}

/** Mail is held: no wake, nothing queued or admitted. */
async function assertHeld(f, notice) {
  const before = await f.snapshot()
  await assertMailAcceptance(f, notice, true, notice.dedupeKey)
  await f.idle()
  const after = await f.snapshot()
  assert.equal(after.turns, before.turns, 'held mail woke the manager')
  assert.deepEqual(after.insertions, before.insertions)
  assert.deepEqual(after.pending, [])
}
/** Mail is delivered: queued, one more turn, admitted once. */
async function assertDelivered(f, notice) {
  const before = await f.snapshot()
  await assertMailAcceptance(f, notice, false, notice.dedupeKey)
  await f.idle()
  const after = await f.snapshot()
  assert.equal(after.turns, before.turns + 1, 'mail did not wake the manager exactly once')
  assert.equal(after.admissions.filter(({ text }) => text === notice.text).length, 1)
}

test('MAIL-OWNER-DT: after a Stop, only an owner-shaped message clears the hold (principal shape x Stop state)', options, async (t) => {
  const f = await fixture(t)
  for (const [i, shape] of SHAPES.entries()) {
    const notice = mail('dt-' + i)
    await f.ownerStop()
    assert.deepEqual((await f.snapshot()).ends.at(-1), TEST.stopped, shape.name)
    await assertHeld(f, notice)
    await f.turnAs(shape.source)
    if (!shape.owner) {
      await assertHeld(f, notice)
      await f.turnAs(OWNER) // the real owner clears it, so the next row starts from a known state
    }
    await assertDelivered(f, notice)
  }
})

test('MAIL-OWNER-DT: with no Stop, no message shape changes anything; mail is delivered', options, async (t) => {
  const f = await fixture(t)
  for (const [i, shape] of SHAPES.entries()) {
    await f.turnAs(shape.source)
    await assertDelivered(f, mail('nostop-' + i))
  }
})

test('MAIL-OWNER-ST: held -> cleared -> held again on a second Stop; an owner message before the Stop does not pre-clear it', options, async (t) => {
  const f = await fixture(t)
  await f.turnAs(OWNER)
  await f.ownerStop()
  await assertHeld(f, mail('st-1'))
  await f.turnAs(OWNER)
  await assertDelivered(f, mail('st-1'))
  await f.ownerStop()
  await assertHeld(f, mail('st-2'))
  await f.turnAs(AGENT)
  await assertHeld(f, mail('st-2'))
  await f.turnAs(OWNER)
  await assertDelivered(f, mail('st-2'))
})

test('MAIL-OWNER-ST: the hold survives a restart and non-owner chat, the owner message after a restart clears it, the clear survives a crash', options, async (t) => {
  const f = await fixture(t)
  await f.ownerStop()
  await f.reboot()
  await assertHeld(f, mail('rb-1'))
  await f.turnAs(AGENT)
  await f.reboot(true)
  await assertHeld(f, mail('rb-1'))
  await f.turnAs(OWNER)
  await f.reboot(true)
  await assertDelivered(f, mail('rb-1'))
})

test('MAIL-OWNER-ST: explicit mail-row Resume clears a real Stop durably without waking on its own', options, async (t) => {
  const f = await fixture(t)
  const notice = mail('explicit-resume')
  await f.ownerStop()
  await f.refresh()
  await assertHeld(f, notice)
  const before = await f.snapshot()
  await f.resume()
  await f.idle()
  assert.equal((await f.snapshot()).turns, before.turns)
  await f.reboot(true)
  await assertDelivered(f, notice)
})

test('MAIL-OWNER-EP: a turn ended by another cancel reason does not hold mail', options, async (t) => {
  const f = await fixture(t)
  await f.cancelOther()
  const { ends } = await f.snapshot()
  assert.equal(ends.length, 1)
  assert.notDeepEqual(ends[0], TEST.stopped, 'the cancel was recorded as the owner Stop')
  await assertDelivered(f, mail('ep-1'))
})
