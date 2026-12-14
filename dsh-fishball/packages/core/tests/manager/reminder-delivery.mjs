/**
 * When a reminder comes due (registration-free; the entry registers them), in the in-process DSH. Requirements:
 * - R-FIX-CORE F08: a due reminder is handed over only when the manager is truly idle, settled on admission (a one-shot
 *   is then removed), dropped on a user Stop or a removal from DSH's queue, delivered again after an owner teardown or a
 *   restart, never twice; a recurring one records lastDelivery and moves to its next occurrence;
 * - R-FIX-CORE-2: the space above 90% is kept for delivery's bookkeeping, so a due reminder fires in a store that creates
 *   filled to exactly 90%, and an occurrence pending in a store above 90% is delivered when the busy turn ends;
 * - R-FIX-CORE F15: impossible RFC 3339 times are refused invalid_rule;
 * - R3 (pending requests): a reminder is admitted as source kind "schedule", one of the work sources (PEND-DT-01).
 *
 * Techniques: ST (due → idle/busy → admitted → removed; claimed → Stop/teardown/removed; pending → restart → delivered),
 * DT (how the claiming turn ends × redelivered), BVA (the store at exactly 90%; RFC 3339 field limits).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import { sleep } from 'fishball-test-helpers/wait'
import { INPROC, coreModule, eventually, openInproc, recurringClock } from './inproc.mjs'
import {
  CREATE_BOUND_BYTES, RFIX, SIZE, T, aboveBound, accepted, admittedOnce, busyWorld, fileBytes, fillToBound, listed, listedTitles,
  makeOneShotDue, name, oneShot, oneShotClock, storeText,
} from './reminder-fixture.mjs'

/** `marker` was never admitted and its one-shot is gone from the list (dropped, not redelivered). */
async function dropped(w, marker) {
  assert.ok(await eventually(async () => (await listedTitles(w)).length === 0), 'a dropped one-shot is still listed')
  await sleep(INPROC.wait.quietMs * 2)
  assert.equal((await w.admissions(marker)).length, 0, 'admissions')
  assert.deepEqual(await listedTitles(w), [], 'a dropped one-shot is listed again')
}

export function registerReminderDeliveryCases() {
  // ================================================================== F08: the delivery boundary
  test(name('RFIX-F08-ST-01', 'busy → held', 'a reminder due while the manager is busy is not handed over into that turn; it is its own turn after it, admitted once'), T, async (t) => {
    const { w, busy } = await busyWorld(t)
    const marker = await oneShot(w, RFIX.title('busy'))
    assert.ok(await eventually(() => storeText(w).includes(RFIX.pending)), 'the due occurrence is not recorded pending')
    await sleep(INPROC.wait.quietMs)
    const queued = (await w.sessionLog()).filter((e) => e.type === INPROC.inboxSpliced && JSON.stringify(e.data).includes(marker))
    assert.deepEqual(queued, [], 'the reminder was queued into the busy turn')
    busy.release()
    await admittedOnce(w, marker)
    assert.deepEqual(await listedTitles(w), [])
  })
  for (const [how, cause, redelivered] of [['user Stop', INPROC.userCancel, false], ['owner teardown', INPROC.disposedCancel, true]]) {
    test(name('RFIX-F08-DT-01', how, 'the turn claiming a one-shot ends by ' + how + ' before admission → ' + (redelivered ? 'delivered again: one admission' : 'dropped: no admission, removed, not redelivered')), T, async (t) => {
      const w = await openInproc(t, { reminders: true })
      const title = RFIX.title(how.replace(/\W/g, ''))
      const marker = RFIX.markerOf(title)
      const agent = await w.activate()
      let done = false
      agent.ctx.on(INPROC.preStep, (input, next) => {
        if (done || !JSON.stringify(input.messages).includes(marker)) return next()
        done = true
        agent.cancel(cause)
        return next()
      })
      await oneShot(w, title)
      assert.ok(await eventually(() => done), 'harness: no turn claimed the reminder')
      if (redelivered) await admittedOnce(w, marker)
      else await dropped(w, marker)
    })
  }
  test(name('RFIX-F08-DT-01', 'removed from the inbox', 'the queued reminder message is removed from the inbox before admission → dropped: no admission, removed'), T, async (t) => {
    const w = await openInproc(t, { reminders: true })
    const agent = await w.activate()
    const title = RFIX.title('removed')
    const marker = RFIX.markerOf(title)
    let removed = false
    agent.ctx.on(INPROC.agentStatus, ({ status }) => {
      if (removed || status !== INPROC.running) return
      const queued = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].find((m) => JSON.stringify(m.content).includes(marker))
      if (queued === undefined) return
      removed = true
      agent.inbox.remove(queued.id)
    })
    await oneShot(w, title)
    assert.ok(await eventually(() => removed), 'harness: the reminder was never queued while the turn started')
    await dropped(w, marker)
  })
  test(name('RFIX-F08-ST-02', 'restart while pending', 'DSH stops with an occurrence pending (busy) → the next start delivers it: one admission in total'), T, async (t) => {
    const { w } = await busyWorld(t)
    const marker = await oneShot(w, RFIX.title('restart'))
    assert.ok(await eventually(() => storeText(w).includes(RFIX.pending)), 'harness: the occurrence was never pending')
    await w.close()
    assert.ok(fs.readFileSync(w.storeFile(), 'utf8').includes(RFIX.pending), 'harness: the occurrence is no longer pending after the stop')
    const again = await openInproc(t, { root: w.root, reminders: true })
    await again.activate()
    await admittedOnce(again, marker)
  })

  // ================================================================== delivery in a store filled to 90% (R-FIX-CORE-2)
  test(name('RFIX2-DELIVER-ST-01', 'one-shot; RFIX-F08-ST-01 idle → admitted', 'a one-shot comes due while idle in a store creates filled to exactly ' + CREATE_BOUND_BYTES + ' bytes → its own turn, handed to the manager once as source kind "' + RFIX.source + '" (PEND-DT-01), then removed'), T, async (t) => {
    const w = await openInproc(t, { reminders: true })
    const clock = await oneShotClock(t, w)
    const title = 'fbtest-rfix2-due-oneshot'
    const marker = await oneShot(w, title, SIZE.dueSeconds)
    await fillToBound(w)
    await makeOneShotDue(clock, w, title, marker)
    const admission = await admittedOnce(w, marker, (predicate) => clock.eventually(predicate))
    assert.deepEqual(decodeWakeSource(admission.data).map(({ origin }) => origin), [RFIX.source], 'the reminder\'s admission source')
    assert.ok(await clock.eventually(async () => !(await listedTitles(w)).includes(title)), 'the delivered one-shot was not removed')
    assert.equal(storeText(w).includes(marker), false, 'the delivered one-shot is still in the store file')
  })
  test(name('RFIX2-DELIVER-ST-01', 'recurring; RFIX-F08-ST-02 recurring', 'a recurring reminder (cron every minute) comes due in a store creates filled to exactly ' + CREATE_BOUND_BYTES + ' bytes → delivered and admitted, lastDelivery recorded, the next occurrence later, still listed (the store passes 90%)'), RFIX.cronTimeout, async (t) => {
    const w = await openInproc(t, { reminders: true })
    const clock = await recurringClock(t, w)
    const title = 'fbtest-rfix2-due-cron'
    const marker = RFIX.markerOf(title)
    accepted(await w.tool(RFIX.tool.create, { title, prompt: marker, cron: RFIX.cron }), 'harness: the cron create')
    const entry = async () => (await listed(w)).find((e) => e.title === title)
    const before = await entry()
    assert.equal(before?.lastDelivery, undefined, 'lastDelivery before any delivery')
    await fillToBound(w)
    assert.equal((await w.admissions(marker)).length, 0, 'harness: the occurrence came due before the store was filled')
    clock.makeDue()
    assert.ok(await clock.eventually(async () => (await w.admissions(marker)).length === 1, RFIX.cronFireMs), 'the recurring reminder was not delivered in a store at 90%')
    assert.ok(await clock.eventually(async () => (await entry())?.lastDelivery !== undefined), 'no lastDelivery recorded in a store at 90%')
    const after = await entry()
    assert.ok(Date.parse(after.scheduledAt) > Date.parse(before.scheduledAt), 'the next occurrence is not later: ' + before.scheduledAt + ' → ' + after.scheduledAt)
    assert.ok(fileBytes(w) > CREATE_BOUND_BYTES, 'the settled store is not above ' + CREATE_BOUND_BYTES + ' bytes (the bookkeeping used no space above 90%)')
  })
  test(name('RFIX2-ABOVE-ST-01', 'pending → delivered', 'the occurrence pending in a store above 90% is delivered once when the busy turn ends, then removed'), T, async (t) => {
    const s = await aboveBound(t, 'release')
    s.busy.release()
    await admittedOnce(s.w, s.marker, (predicate) => s.clock.eventually(predicate))
    assert.ok(await s.clock.eventually(async () => !(await listedTitles(s.w)).includes(s.dueTitle)), 'the delivered one-shot was not removed')
  })

  // ================================================================== F15: strict RFC 3339 strings
  const now = Date.UTC(2026, 0, 1, 0, 0, 0)
  const ROWS = [
    ['2026-02-29T12:00:00Z', false, 'non-leap 29 February'],
    ['2028-02-29T12:00:00Z', true, 'leap 29 February'],
    ['2026-13-01T12:00:00Z', false, 'month 13'],
    ['2026-04-30T12:00:00Z', true, '30 April'],
    ['2026-03-01T24:00:00Z', false, 'hour 24'],
    ['2026-03-01T12:00:60Z', false, 'second 60'],
    ['2026-03-01T12:00:00+24:00', false, 'offset hours 24'],
    ['2026-03-01T12:00:00+23:59', true, 'offset +23:59'],
    ['2026-03-01T12:00:00.123+05:30', true, 'fraction and +05:30'],
  ]
  for (const [at, ok, label] of ROWS) {
    test(name('RFIX-F15-BVA-01', label, 'at "' + at + '" → ' + (ok ? 'accepted at exactly that instant' : 'refused ' + RFIX.invalidRule)), T, async () => {
      const mod = await coreModule(INPROC.modules.schedule)
      const run = () => mod.recordFor({ id: 'fbtest-rfix-at', title: 't', prompt: 'p', timing: { kind: mod.KIND.at, at }, now })
      if (ok) assert.equal(run().scheduledAt, new Date(Date.parse(at)).toISOString())
      else assert.throws(run, (e) => e?.code === RFIX.invalidRule, '"' + at + '" was not refused ' + RFIX.invalidRule)
    })
  }
}
