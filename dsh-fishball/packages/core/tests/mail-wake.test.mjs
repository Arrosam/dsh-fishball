import { decodeWakeSource } from 'fishball-shared/wake-source'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import test from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { MAIL_WORLD as F } from './manager/mail-wake-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

const TEST = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'mail-wake-world.mjs'),
  marker: 'plugin:fishball/direct-reply',
  context: 'Fishball notice: the next item was recorded without waking you (no action is needed for it by itself):',
  home: 'fbtest-mail-wake', timeout: 90_000, settleMs: 10_000, pollMs: 25,
  userText: 'FBTEST ordinary user message', replacement: 'FBTEST retry must not replace the original mail text',
  invalid: 'invalid-mail-wake', killed: 'SIGKILL',
  held: { status: 'held', delivery: 'pending' }, queued: { status: 'queued', delivery: 'pending' },
  admitted: { status: 'duplicate', delivery: 'admitted' }, dismissed: { status: 'duplicate', delivery: 'dismissed' },
  unresolved: { status: 'duplicate', delivery: 'unresolved' },
})
const options = { timeout: TEST.timeout }
const prefix = F.pluginId + ':'
const mail = (suffix) => ({ pluginId: F.pluginId, dedupeKey: prefix + suffix, text: 'FBTEST synthetic mail ' + suffix, wake: true })

async function fixture(t) {
  const home = newHome(TEST.home)
  let child
  let sessionId
  t.after(async () => {
    try { await child?.stop() } finally { removeHome(home, TEST.home) }
  })
  async function boot() {
    child = await bootCore(home, { extension: TEST.extension, profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 } } })
    const { id } = await child.call('ensure')
    assert.ok(id, 'manager session was not created')
    if (sessionId !== undefined) assert.equal(id, sessionId, 'restart opened a different manager session')
    sessionId = id
  }
  await boot()
  const call = (op, args) => child.call(op, args)
  const session = (op, args) => call(op, { sessionId, ...args })
  return {
    session,
    async notify(notice) {
      const receipt = await call('managerNotify', notice)
      if (notice.pluginId !== F.pluginId) return receipt
      const delivery = await call('mailDelivery', { dedupeKey: notice.dedupeKey })
      return { ...receipt, delivery }
    },
    policy: (value, dedupeKey) => call('mailPolicy', { value, dedupeKey }),
    decisions: () => call('mailDecisions'),
    refreshPolicy: () => call('refreshMailPolicy'),
    delivery: ({ dedupeKey }) => call('mailDelivery', { dedupeKey }),
    resumeAfterOwnerStop: () => call('resumeMailAfterOwnerStop'),
    snapshot: () => session('mailSnapshot'),
    idle: () => session('mailWaitIdle'),
    userTurn: () => session('turn', { text: TEST.userText }),
    async reboot(crash = false) {
      if (crash) {
        await child.kill()
        assert.equal(child.exited?.signal, TEST.killed)
      } else await child.stop()
      await boot()
    },
  }
}

async function beginUserTurn(f) {
  await f.session('startTurn', { text: TEST.userText, holdAt: 1 })
  assert.ok(await until(() => f.session('held'), TEST.settleMs, TEST.pollMs), 'scripted user turn never became busy')
}

async function assertRefused(f, notice, ownerRequests = 0) {
  assert.ok(await until(async () => (await f.decisions()).some(({ phase, dedupeKey }) => phase === 'admission' && dedupeKey === notice.dedupeKey), TEST.settleMs, TEST.pollMs))
  await f.policy(F.modes.deny)
  await f.refreshPolicy()
  await f.idle()
  const snapshot = await f.snapshot()
  assert.equal(snapshot.requests, ownerRequests, 'revoked mail reached the model')
  const journal = await f.session('logEvents')
  const replies = journal.filter(({ type }) => type === TEST.marker)
  assert.ok(replies.every(({ data }) => ownerRequests && data.turn === journal.find(({ type }) => type === F.event.turn).data.turn), 'mail published chat output')
  assert.equal(await f.delivery(notice), TEST.held.delivery)
  return snapshot
}

async function assertQuiet(f, turns = 0, admissions = []) {
  await f.idle()
  const snapshot = await f.snapshot()
  assert.equal(snapshot.turns, turns, 'unexpected manager wake')
  assert.deepEqual(snapshot.admissions, admissions, 'unexpected durable user/message')
  assert.deepEqual(snapshot.pending, [], 'mail escaped into the driver inbox')
  return snapshot
}

/** `notice` is admitted exactly once; `alongside` are every other notice admission the world holds (none by default). */
async function assertAdmittedOnce(f, notice, { turns, id, legacyId, insertions, alongside = [] } = {}) {
  await until(async () => await f.delivery(notice) === TEST.admitted.delivery, TEST.settleMs, TEST.pollMs)
  await f.idle()
  assert.equal(await f.delivery(notice), TEST.admitted.delivery)
  assert.deepEqual(await f.notify(notice), TEST.admitted)
  const snapshot = await f.snapshot()
  const own = (entries) => entries.filter((entry) => entry.text === notice.text)
  const [message] = own(snapshot.admissions)
  assert.ok(message?.id, 'mail admission did not persist its message identity')
  if (id !== undefined) assert.equal(message.id, id, 'recovery changed the original identity')
  assert.deepEqual(own(snapshot.admissions), [{ id: message.id, text: notice.text, pluginId: F.pluginId }])
  assert.deepEqual(snapshot.admissions.filter((entry) => entry.text !== notice.text), alongside, 'unexpected other notice admissions')
  assert.deepEqual(snapshot.pending, [], 'a duplicate copy is still queued')
  const journal = await f.session('logEvents')
  const keys = journal.filter(({ type, data }) => type === F.event.message && data.id === message.id).flatMap(({ data }) => decodeWakeSource(data).map(({ key }) => key))
  assert.deepEqual(keys, [notice.dedupeKey])
  assert.ok(own(snapshot.insertions).every((entry) => entry.id === message.id || entry.id === legacyId), 'another ID was inserted for the same notice')
  if (insertions !== undefined) assert.equal(own(snapshot.insertions).length, insertions, 'duplicate durable queue insertion')
  if (turns !== undefined) assert.equal(snapshot.turns, turns, 'retry started another turn')
  return message.id
}

test('MAIL-DT: absent, paused, throwing and disposed policies hold; only an explicit allowed retry wakes', options, async (t) => {
  const f = await fixture(t)
  const notice = mail('policy')
  assert.equal(await f.delivery(notice), null, 'unknown mail key should have no delivery status')
  for (const mode of [undefined, F.modes.deny, F.modes.throws, undefined]) {
    await f.policy(mode)
    assert.deepEqual(await f.notify(notice), { status: TEST.held.status, delivery: null })
    assert.equal(await f.delivery(notice), null, 'denied handoff staged a new key')
    const snapshot = await assertQuiet(f)
    assert.deepEqual(snapshot.insertions, [], 'a refused attempt must not enqueue before returning held')
  }
  await f.userTurn()
  await assertQuiet(f, 1)
  await f.policy(F.modes.allow, notice.dedupeKey)
  await assertQuiet(f, 1) // Policy registration itself is not a retry.
  assert.deepEqual(await f.notify(notice), TEST.queued)
  const id = await assertAdmittedOnce(f, notice, { turns: 2, insertions: 1 })
  assert.ok((await f.decisions()).every(({ dedupeKey }) => dedupeKey === notice.dedupeKey), 'policy saw the wrong key')

  await f.reboot()
  await assertAdmittedOnce(f, notice, { id, turns: 2, insertions: 1 })
})

test('MAIL-BVA: only nonempty namespaced mail keys are admitted; equality uses the entire key', options, async (t) => {
  const f = await fixture(t)
  const first = mail('a')
  const second = mail('ab')
  await f.policy(F.modes.allow)
  for (const dedupeKey of ['', F.pluginId, prefix, 'other-plugin:a']) {
    await assert.rejects(f.notify({ ...first, dedupeKey }), (error) => error.info?.code === TEST.invalid)
  }
  for (const invalid of [{ wake: false }, { record: { type: 'fbtest/mail', data: {} } }]) {
    await assert.rejects(f.notify({ ...first, ...invalid }), (error) => error.info?.code === TEST.invalid)
  }
  assert.deepEqual((await assertQuiet(f)).insertions, [])
  assert.deepEqual(await f.decisions(), [], 'invalid notices reached the policy')
  for (const notice of [first, { ...second, text: first.text }]) {
    assert.deepEqual(await f.notify(notice), TEST.queued)
    assert.ok(await until(async () => await f.delivery(notice) === TEST.admitted.delivery, TEST.settleMs, TEST.pollMs))
    await f.idle()
    await assert.rejects(f.notify({ ...notice, text: TEST.replacement }), (error) => error.info?.code === TEST.invalid)
    assert.deepEqual(await f.notify(notice), TEST.admitted)
  }
  const { admissions, insertions, turns } = await f.snapshot()
  assert.equal(turns, 2)
  assert.equal(admissions.length, 2, 'distinct keys with identical text were collapsed')
  assert.notEqual(admissions[0].id, admissions[1].id)
  assert.deepEqual(insertions, admissions)
})

// Native inbox splices include attempts canceled before admission. Count actual exposures instead.
async function assertOneReport(f, notice, ownerTurns) {
  const requests = await f.session('requests')
  assert.equal(requests.length, ownerTurns + 1)
  assert.deepEqual(requests.map(({ last }) => last.filter(({ text }) => text?.includes(notice.text)).length), [...Array(ownerTurns).fill(0), 1])
  const journal = await f.session('logEvents')
  const replies = journal.filter(({ type }) => type === TEST.marker)
  assert.equal(replies.length, ownerTurns + 1)
  assert.equal(replies.at(-1).data.turn, journal.filter(({ type }) => type === F.event.turn).at(-1).data.turn)
}

test('MAIL-DT: mail queued while busy cannot reach the model or chat when admission is denied', options, async (t) => {
  const f = await fixture(t)
  const notice = mail('busy')
  await f.policy(F.modes.handoffOnly)
  await beginUserTurn(f)
  try {
    assert.deepEqual(await f.notify(notice), TEST.queued)
    assert.equal(await f.delivery(notice), TEST.held.delivery)
    const { turns, pending, insertions } = await f.snapshot()
    assert.equal(turns, 1)
    assert.deepEqual(pending, [])
    assert.deepEqual(insertions, [])
  } finally { await f.session('release') }
  const refused = await assertRefused(f, notice, 1)
  await assertQuiet(f, refused.turns)
  assert.ok(refused.turns > 1, 'expected an admission attempt after the busy turn')
  await f.policy(F.modes.allow)
  await f.refreshPolicy()
  await assertAdmittedOnce(f, notice, { turns: refused.turns + 1 })
  await assertOneReport(f, notice, 1)
})

test('MAIL-ST: Stop blocks mail in an idle manager and survives restart; only the resume route or an owner message clears it', options, async (t) => {
  const f = await fixture(t)
  const notice = mail('stopped')
  await f.policy(F.modes.allow)
  await beginUserTurn(f)
  await f.session('stopTurn')
  const stopped = await assertQuiet(f, 1)
  assert.deepEqual(stopped.ends, [{ kind: 'aborted', reason: { kind: 'user' } }])
  const refused = { status: TEST.held.status, delivery: null }
  assert.deepEqual(await f.notify(notice), refused)
  await assertQuiet(f, 1)

  await f.reboot()
  await f.policy(F.modes.allow)
  assert.deepEqual(await f.notify(notice), refused)

  // Emulate the already-authenticated owner boundary, not a textual command or unattributed chat.
  await f.resumeAfterOwnerStop()
  await f.resumeAfterOwnerStop()
  await assertQuiet(f, 1)
  await f.reboot()
  await f.policy(F.modes.allow)
  await assertQuiet(f, 1) // The durable clear does not itself wake or replay.
  assert.deepEqual(await f.notify(notice), TEST.queued)
  await assertAdmittedOnce(f, notice, { turns: 2, insertions: 1 })
})

test('MAIL-ST: policy revocation between handoff and admission leaves no durable mail input', options, async (t) => {
  const f = await fixture(t)
  const notice = mail('revoked')
  await f.policy(F.modes.handoffOnly)
  assert.deepEqual(await f.notify(notice), TEST.queued)
  await assertRefused(f, notice)
  assert.ok((await f.decisions()).some(({ phase }) => phase === 'admission'), 'policy was not checked at actual admission')
  const { admissions, pending, turns } = await f.snapshot()
  assert.deepEqual(admissions, [], 'revoked mail became user/message')
  assert.deepEqual(pending, [], 'revoked mail remains in the driver inbox')
  await f.policy(F.modes.allow)
  await f.refreshPolicy()
  await assertAdmittedOnce(f, notice, { turns: turns + 1 })
})

test('MAIL-ST: refresh after native pre-step revokes mail before durable admission or model stream', options, async (t) => {
  const f = await fixture(t)
  const notice = mail('revoked-during-prepare')
  await f.policy(F.modes.allow)
  await f.session('holdNextMailPrepare')
  const handed = f.notify(notice)
  let id
  try {
    assert.ok(await until(() => f.session('mailPrepareHeld'), TEST.settleMs, TEST.pollMs), 'native adapter did not reach the metadata barrier')
    const snapshot = await f.snapshot()
    assert.deepEqual(snapshot.admissions, [], 'metadata barrier was too late to test revocation')
    const [parked] = snapshot.insertions
    assert.ok(parked?.id, 'mail was not handed to the native driver')
    id = parked.id
    await f.policy(F.modes.deny)
    await f.refreshPolicy()
  } finally {
    await f.session('releaseMailPrepare')
    await handed
  }
  await assertRefused(f, notice)
  const revoked = await assertQuiet(f, 1)
  assert.equal(revoked.requests, 0, 'revoked mail reached the synthetic stream')
  assert.equal(await f.delivery(notice), TEST.held.delivery, 'revocation must leave the same notice retryable')
  assert.deepEqual(await f.notify(notice), TEST.held)
  await f.policy(F.modes.allow)
  await f.refreshPolicy()
  await assertAdmittedOnce(f, notice, { id, turns: 2, insertions: 2 })
  await assertOneReport(f, notice, 0)
})

// Every crash cut in one home and one SIGKILL: each notice has its own key and text, so each is reconciled on its own.
// Seed order matters: "dismissed" clears the whole driver inbox, and "parked" must be last (right before the kill) so
// no turn can start on its queued copy.
const CRASH_CUTS = [
  [F.cut.unknown, TEST.unresolved], [F.cut.journalOnly, null], [F.cut.admitted, TEST.admitted],
  [F.cut.dismissed, TEST.dismissed], [F.cut.parked, null],
]
test('MAIL-CRASH: journal only, parked, after admission, dismissed and unresolved are each reconciled without replay on one restart', options, async (t) => {
  const f = await fixture(t)
  const cuts = CRASH_CUTS.map(([cut, terminal]) => ({ cut, terminal, notice: mail('crash-' + cut.replace(/\W/g, '-')), id: randomUUID() }))
  const viewOf = ({ id, notice }) => ({ id, text: notice.text, pluginId: F.pluginId })
  // DSH requires a protected system head before appending a historical user/message.
  await f.userTurn()
  for (const { notice, id, cut } of cuts) await f.session('seedMailCrash', { notice, id, cut })
  await f.reboot(true)
  await f.policy(F.modes.allow)
  const admitted = cuts.filter(({ cut }) => cut === F.cut.admitted).map(viewOf)
  for (const { cut, terminal, notice } of cuts) assert.equal(await f.delivery(notice), (terminal ?? TEST.held).delivery, cut)
  await assertQuiet(f, 1, admitted)
  // No old mail should hitch a ride on an unrelated turn, even after policy registration.
  await f.userTurn()
  const beforeRetry = await assertQuiet(f, 2, admitted)
  const insertionsOf = ({ notice }) => beforeRetry.insertions.filter(({ text }) => text === notice.text).length + 1

  for (const { cut, terminal, notice } of cuts.filter(({ terminal }) => terminal !== null)) {
    for (let attempt = 0; attempt < 2; attempt++) assert.deepEqual(await f.notify(notice), terminal, cut)
  }
  assert.deepEqual((await assertQuiet(f, 2, admitted)).insertions, beforeRetry.insertions)

  const retried = cuts.filter(({ terminal }) => terminal === null)
  for (const [i, c] of retried.entries()) {
    assert.deepEqual(await f.notify(c.notice), TEST.queued, c.cut)
    // Each retry is its own wake: one more turn after the two user turns.
    c.wakeId = await assertAdmittedOnce(f, c.notice, { legacyId: c.id, turns: 2 + i + 1, insertions: insertionsOf(c), alongside: [...admitted] })
    admitted.push(viewOf({ ...c, id: c.wakeId }))
  }
  await f.reboot()
  for (const c of retried) {
    await assertAdmittedOnce(f, c.notice, { id: c.wakeId, legacyId: c.id, turns: 2 + retried.length, insertions: insertionsOf(c), alongside: admitted.filter(({ id }) => id !== c.wakeId) })
  }
})

test('MAIL-REG: mail policy never gates legacy notifications or changes legacy receipt shape', options, async (t) => {
  const f = await fixture(t)
  await f.policy(F.modes.deny)
  const notice = (key, wake) => ({ pluginId: F.legacyId, dedupeKey: key, text: 'FBTEST legacy ' + key, wake })
  const held = notice('held', false)
  const waking = notice('wake', true)
  assert.deepEqual(await f.notify(held), { status: 'held' })
  await assertQuiet(f)
  assert.deepEqual(await f.notify(waking), { status: 'queued' })
  await f.idle()
  for (const input of [held, waking]) assert.deepEqual(await f.notify(input), { status: 'duplicate' })
  const { turns, admissions } = await f.snapshot()
  assert.equal(turns, 1)
  assert.deepEqual(admissions.map(({ text, pluginId }) => [text, pluginId]).sort(), [{ ...held, text: TEST.context + held.text }, waking].map(({ text, pluginId }) => [text, pluginId]).sort())
  assert.deepEqual(await f.decisions(), [], 'legacy notifications unexpectedly consulted mail policy')
})