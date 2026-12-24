/**
 * A turn that read a permission request and then failed (joint review 2026-12-24, finding 4; the owner's decision, question-919409f3):
 * the reminder after that turn names the request at once, if it still waits and has no open card. Written from the rule alone, before
 * the change, over the watcher with fake turn facts and connector lists (./manager/pending-requests-scope.mjs), for main
 * (RequestScope) and a task (TaskRequestScope). Booted: ./project/ps1-worker-failed-turn-reminder.test.mjs.
 *
 * Techniques: DT FAILED-DT (how the turn ended x read / only arrived x kind x still waiting x asked), ST FAILED-LOOP-ST (the owner
 * insists: no endless loop, every turn failing).
 */
import assert from 'node:assert/strict'
import { A as X, R, pendRow as row } from './manager/pending-world.mjs'
import { FIX, WN, blockOf, rememberedOf, setCount } from './manager/pending-notice.mjs'
import { ROLE, W4, arrived, assertInput, assertListedOnly, board, cardAbout, countOf, liveOf, old, planOf, turn, watcher } from './manager/pending-requests-scope.mjs'

const FAILED = R.reason.error
const WORKER = Object.freeze({ [ROLE.main]: W4.worker.m, [ROLE.A]: W4.worker.a1 })
const ROUNDS = 10
/** What a turn that read `requests` admitted: the connector's batch that carried their offers. */
const reading = (...requests) => ({ kinds: [FIX.batch(requests.map((d) => ({ offerId: d.offerId, type: d.kind === 'approval' ? 'permission' : 'question' })))] })
/** The reminder alone, as its own turn admits it. */
const reminderOnly = Object.freeze({ kinds: [FIX.notice] })

for (const role of [ROLE.main, ROLE.A]) {
  const who = role === ROLE.main ? 'main' : 'a task'
  /** `role`'s watcher over one worker of its own that holds `requests`; `live` is the connector's list, `drop(d)` ends one there. */
  const watching = async (...requests) => {
    const plan = planOf([[WORKER[role], requests]])
    const owners = board()
    if (role === ROLE.A) owners.own(WORKER[role], W4.task.A, requests)
    const w = await watcher(role, plan, owners)
    const live = liveOf(plan, WORKER[role])
    return Object.assign(w, {
      owners, live, drop: (d) => live.splice(live.indexOf(d), 1),
      raise(d) { live.push(d); if (role === ROLE.A) owners.route(WORKER[role], [d]) },
    })
  }

  // ============================================================== read, then failed
  for (const [when, make] of [['waiting before that turn', old], ['raised while it ran', arrived]]) row('FAILED-DT', who + ', read, ' + when, who + ': a turn read a permission request (' + when + ') and failed → one reminder names it, for the first time, and says nothing was left out', async () => {
    const d = make('permission')
    const w = await watching(d)
    const { seq, input, notice } = await turn(w, 1, { ...reading(d), reason: FAILED })
    assertInput(w, input, seq)
    assertListedOnly(notice, [d], [], who)
    assert.deepEqual([setCount(notice), rememberedOf(notice, d)], [1, 1])
    assert.equal(WN.notListed.test(notice.why), false, notice.why)
  })
  row('FAILED-DT', who + ', an older one beside it', who + ': beside the request the failed turn read, an older permission and an older question wait → all three named, once each', async () => {
    const [read, older, question] = [old('permission'), old('permission'), old('question')]
    const w = await watching(older, read, question)
    const { notice } = await turn(w, 1, { ...reading(read), reason: FAILED })
    assertListedOnly(notice, [older, read, question], [], who)
  })
  row('FAILED-DT', who + ', two read, one asked', who + ': the failed turn read two permission requests, an open card asks about one → only the other is listed, the asked one stands on its line', async () => {
    const [d, asked] = [old('permission'), old('permission')]
    const w = await watching(d, asked)
    w.cards.push(cardAbout([[WORKER[role], asked]]))
    const { notice } = await turn(w, 1, { ...reading(d, asked), reason: FAILED })
    assert.deepEqual([countOf(notice), blockOf(notice, asked), notice.already?.includes(asked.approvalId)], [1, undefined, true])
    assert.ok(blockOf(notice, d))
  })
  row('FAILED-DT', who + ', one answered, one left', who + ': the failed turn read two permission requests, one was answered meanwhile → only the other is named', async () => {
    const [d, gone] = [old('permission'), old('permission')]
    const w = await watching(d, gone)
    w.drop(gone)
    const { notice } = await turn(w, 1, { ...reading(d, gone), reason: FAILED })
    assertListedOnly(notice, [d], [gone], who)
  })
  for (const kind of ['question', 'plan']) row('FAILED-DT', who + ', a permission and a ' + kind, who + ': the failed turn read a permission request and a ' + kind + ' → only the permission is named, and that something was left out', async () => {
    const [d, other] = [old('permission'), old(kind)]
    const w = await watching(d, other)
    const { notice } = await turn(w, 1, { ...reading(d, other), reason: FAILED })
    assertListedOnly(notice, [d], [other], who)
    assert.match(notice.why, WN.notListed)
  })
  row('FAILED-DT', who + ', one read, one only arrived', who + ': the failed turn read one permission request while another arrived that it did not read → only the read one is named', async () => {
    const [d, later] = [old('permission'), arrived('permission')]
    const w = await watching(d, later)
    const { notice } = await turn(w, 1, { ...reading(d), reason: FAILED })
    assertListedOnly(notice, [d], [later], who)
  })

  // ============================================================== stays as it is: no reminder
  for (const [label, reason] of [['completed', R.reason.completed], ['stopped by the owner', R.reason.stopped], ['a teardown', R.reason.disposed], ['cancelled by a hook', R.reason.hook], ['cancelled by its parent', R.reason.parent], ['out of tokens', R.reason.maxTokens]]) {
    row('FAILED-DT', who + ', ' + label, who + ': a turn read a permission request and ended otherwise than in an error of its own (' + label + ') → no reminder', async () => {
      const d = old('permission')
      await turn(await watching(d), 0, { ...reading(d), reason })
    })
  }
  for (const kind of ['question', 'plan']) row('FAILED-DT', who + ', a ' + kind, who + ': the failed turn read a ' + kind + ' → no reminder', async () => {
    const d = old(kind)
    await turn(await watching(d), 0, { ...reading(d), reason: FAILED })
  })
  row('FAILED-DT', who + ', not read', who + ': a permission request arrived while a turn ran that then failed without reading it → no reminder: it is delivered by itself', async () => {
    await turn(await watching(arrived('permission')), 0, { reason: FAILED })
  })
  row('FAILED-DT', who + ', asked', who + ': the request the failed turn read is asked about on an open card → no reminder', async () => {
    const d = old('permission')
    const w = await watching(d)
    w.cards.push(cardAbout([[WORKER[role], d]]))
    await turn(w, 0, { ...reading(d), reason: FAILED })
  })
  row('FAILED-DT', who + ', answered before the end', who + ': the request the failed turn read is not in the live list any more → no reminder', async () => {
    const d = old('permission')
    const w = await watching(d)
    w.drop(d)
    await turn(w, 0, { ...reading(d), reason: FAILED })
  })
  row('FAILED-DT', who + ', gone during the read', who + ': the request goes away while the lists are read after the failed turn → no reminder', async () => {
    const d = old('permission')
    const w = await watching(d)
    const release = w.holdReads()
    w.turn(reading(d).kinds, FAILED)
    await w.settle()
    assert.ok(w.calls.length > 0, 'harness: the lists are being read')
    w.drop(d)
    release()
    await w.settle()
    assert.deepEqual(w.notified, [])
  })

  // ============================================================== no endless loop
  row('FAILED-LOOP-ST', who, who + ', every turn failing, the reminder\'s own too: ' + ROUNDS + ' turns with new work → exactly one reminder each, none after the reminder\'s turn, the ' + ROUNDS + 'th says reminder ' + ROUNDS + '; ' + ROUNDS + ' more reminder turns → none; the next failed work → one more; a new request read by it is named beside the first', async () => {
    const d = old('permission')
    const w = await watching(d)
    for (let i = 1; i <= ROUNDS; i += 1) {
      const { notice } = await turn(w, 1, { ...(i === 1 ? reading(d) : {}), reason: FAILED, where: 'work ' + i })
      assert.deepEqual([countOf(notice), setCount(notice), rememberedOf(notice, d)], [1, i, i], 'work ' + i)
      await turn(w, 0, { ...reminderOnly, reason: FAILED, where: 'reminder ' + i })
    }
    for (let i = 0; i < ROUNDS; i += 1) await turn(w, 0, { ...reminderOnly, reason: FAILED, where: 'again ' + i })
    const second = old('permission')
    w.raise(second)
    const { notice } = await turn(w, 1, { ...reading(second), reason: FAILED, where: 'a second request' })
    assertListedOnly(notice, [d, second], [], who)
    assert.deepEqual([rememberedOf(notice, d), rememberedOf(notice, second)], [ROUNDS + 1, 1])
    await turn(w, 0, { ...reminderOnly, reason: FAILED, where: 'its reminder' })
    assert.equal(w.notified.length, ROUNDS + 1)
  })
}

// A task alone can be told that its request is settled by the board's own check, though the list still held it.
row('FAILED-DT', 'a task, answered as the lists return', 'a task: the lists were read with the request in them, it is answered before they return → no reminder', async () => {
  const d = old('permission')
  const owners = board()
  owners.own(W4.worker.a1, W4.task.A, [d])
  const w = await watcher(ROLE.A, planOf([[W4.worker.a1, [d]]]), owners, { views: [X] })
  const release = w.holdApprovals()
  w.turn(reading(d).kinds, FAILED)
  await w.settle()
  owners.settled.add(d.offerId)
  release()
  await w.settle()
  assert.deepEqual(w.notified, [])
})
