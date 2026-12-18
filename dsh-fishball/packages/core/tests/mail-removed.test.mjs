/**
 * F02 (DESIGN §41.3, §41.6 row F02): mail triage is removed without replacement. Black-box rows from the owner-approved
 * requirements only (R1–R4 of the F02 handoff); the observable values are restated in F02 below.
 * - R1 cold start without a mail producer: the manager exposes no mail member, its prompt holds no mail section or
 *   guidance, tool calls are never denied for mail history, and a host without a tool guard still resumes it.
 * - R2 restart over mail traces (notice journal rows and an owner-Stop record, a stored mail-origin queue record, an
 *   admitted notice and the exposure mark in the log, a pre-queue mail notice parked in the inbox at a crash): start-up
 *   succeeds, recovery mounts no manager for them, and nothing of them is imported, queued, handed to the model or
 *   starts a turn, whether the manager is opened natively or by activation; ordinary rows still recover once.
 * - R3 a board fact from the board producer is durably queued (origin board, its source and key) without any mail policy.
 * - R4 the mail producer's enqueueWake and notify are refused wake-invalid and record nothing.
 * Observation points: fishballInstance.manager members, the session log (turn starts, admissions, system-prompt
 * sections), the scripted model's requests, tool results, the notice journal and the wake queue's storage file.
 * Techniques: EP (member, producer and trace partitions), DT (wake x submission path), ST (fresh -> exposed history ->
 * restart with traces -> restart with a queued mail record -> restart), BVA (zero model requests / exactly one turn).
 */
import assert from 'node:assert/strict'
import { glob, readFile, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { importDsh } from 'fishball-test-helpers/dsh'
import { until } from 'fishball-test-helpers/wait'
import { NOTICE_WORLD as N } from './manager/notice-fixture.mjs'
import { openInproc } from './manager/inproc.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

const F02 = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'notice-world.mjs'),
  home: 'fbtest-f02-mail-removed', timeout: 900_000, settleMs: 20_000, pollMs: 100, quietMs: 2_000,
  /** Long enough that a waking board fact stays pending while it is read (R3). */
  heldWindowSeconds: 3_600,
  probe: Object.freeze({ name: 'fbtest_f02_probe', marker: 'FBTEST F02 probe ran' }),
  board: Object.freeze({ waking: 'f02-board-waking', context: 'f02-board-context', template: 'f02-board-template', summary: 'FBTEST F02 board fact' }),
  text: Object.freeze({
    owner: 'FBTEST F02 owner message', admitted: 'FBTEST F02 admitted mail notice', mail: 'FBTEST F02 mail trace ',
    queued: 'FBTEST F02 queued mail record', unqueued: 'FBTEST F02 unqueued ordinary notice', control: 'FBTEST F02 control notice',
  }),
  ids: Object.freeze({ admitted: 'fbtest-f02-admitted-mail', parked: 'fbtest-f02-parked-mail' }),
  /** How the restored manager is opened after the crash: DSH's own session controller (the GUI), or core's activation. */
  opens: Object.freeze({ native: 'opened natively', activation: 'opened by activation' }),
  parkedText: 'FBTEST F02 parked mail notice',
  keys: Object.freeze({ parked: N.mail.pluginId + ':f02-parked', trace: N.mail.pluginId + ':f02-trace-', queued: N.mail.pluginId + ':f02-queued', unqueued: 'fbtest-f02-unqueued', control: 'fbtest-f02-control' }),
  held: Object.freeze({ status: 'held' }),
  owner: Object.freeze({ kind: 'user' }),
  class: Object.freeze({ ordinary: 'ordinary', context: 'context' }),
  newline: '\n', hashHexChars: 64, hashFill: 'a',
})
const OPTIONS = { timeout: F02.timeout }
const SUBMISSIONS = ['enqueueWake:true', 'notify:true', 'enqueueWake:false', 'notify:false']

// ------------------------------------------------------------------ booted world
async function world(t, wake) {
  const home = newHome(F02.home)
  let child
  let sessionId
  t.after(async () => { try { await child?.stop() } finally { removeHome(home, F02.home) } })
  const call = (op, args) => child.call(op, args)
  const session = (op, args) => call(op, { sessionId, ...args })
  const w = {
    home, call, session,
    sessionId: () => sessionId,
    /** One start-up; `ensure` false leaves the manager unmounted (recovery runs without it). */
    async boot({ ensure = true } = {}) {
      child = await bootCore(home, { extension: F02.extension, profileConfig: { ...NATIVE_MANAGER, wake } })
      w.probe = false
      if (ensure) await w.ensure()
    },
    async ensure() {
      const { id } = await call('ensure')
      assert.ok(id, 'the manager session did not open')
      if (sessionId !== undefined) assert.equal(id, sessionId, 'a restart opened another manager session')
      sessionId = id
      await session('noticeWaitIdle')
      return id
    },
    down: () => child.stop(),
    /** A crash: no shutdown, so DSH restores the inbox exactly as it was persisted. */
    crash: () => child.kill(),
    journalFile: () => call('journalFile'),
    async queueFile() {
      const files = await Array.fromAsync(glob(N.queueFile, { cwd: home }))
      assert.equal(files.length, 1, 'expected one wake queue storage file')
      return path.join(home, files[0])
    },
    async queue() { return JSON.parse(await readFile(await w.queueFile(), N.encoding)).global },
    /** A quiet window, then the session's snapshot. */
    async quiet() { await sleep(F02.quietMs); await session('noticeWaitIdle'); return session('noticeSnapshot') },
    requestsText: async () => JSON.stringify(await session('requests')),
  }
  return w
}

const readText = async (file) => { try { return await readFile(file, N.encoding) } catch (error) { if (error.code === 'ENOENT') return ''; throw error } }
const record = async (w, key) => (await w.queue()).pending.find((r) => r.key === key)
const waitRecord = async (w, key) => {
  assert.ok(await until(async () => Boolean(await record(w, key)), F02.settleMs, F02.pollMs), 'no queue record for ' + key)
  return record(w, key)
}
/** No prompt section named or worded for mail, in the session log's admitted sections or a request's system text. */
async function assertNoMailPrompt(w, label) {
  const sections = await w.session('promptSections')
  assert.ok(sections.length > 0, label + ': no system-prompt admission to inspect')
  assert.deepEqual(sections.filter(({ name }) => name === N.mail.section), [], label + ': mail section admitted')
  assert.deepEqual(sections.filter(({ text }) => N.mail.guidance.test(text)).map(({ name }) => name), [], label + ': mail guidance admitted')
  for (const request of await w.session('requests')) assert.doesNotMatch(request.system ?? '', N.mail.guidance, label + ': mail guidance in a request')
}
/** The probe is offered and runs: its own text comes back, not an error or the mail denial. */
async function assertProbeRuns(w, label) {
  // The probe lives on the live agent: register it once per process.
  if (!w.probe) await w.session('registerGuardProbe', { name: F02.probe.name, description: F02.probe.marker })
  w.probe = true
  const { offered, result } = await w.session('callTool', { tool: F02.probe.name, args: {} })
  assert.equal(offered, true, label + ': probe not offered')
  assert.notEqual(result?.text, N.mail.denial, label + ': denied for mail history')
  assert.deepEqual(result, { text: F02.probe.marker, isError: false }, label)
}
/** R4 through a loader-backed fishball-mail-triage row: every submission refused wake-invalid. */
async function assertMailRefused(w, key, label) {
  const refusals = await w.call('mailSubmissions', { key, text: F02.text.mail + key })
  assert.deepEqual(refusals, Object.fromEntries(SUBMISSIONS.map((name) => [name, N.refusal.invalid])), label)
}
const mentionsMail = (text) => text.includes(N.mail.pluginId)

/** Journal lines of the removed mail triage (rows of every state shape and an owner-Stop record). */
function mailTraceLines(sessionId) {
  const row = (suffix, fields) => ({ pluginId: N.mail.pluginId, dedupeKey: F02.keys.trace + suffix, text: F02.text.mail + suffix, wake: true, ...fields })
  const message = (suffix, id = F02.keys.trace + suffix + '-id', text = F02.text.mail + suffix) => ({ id, role: 'user', content: [{ type: 'text', text }], source: { kind: N.noticeKind, form: N.noticeForm, pluginId: N.mail.pluginId } })
  return [
    row('pending', { state: N.state.pending }),
    row('pending-hashed', { state: N.state.pending, textHash: F02.hashFill.repeat(F02.hashHexChars), sessionId }),
    row('pre-queue', { state: N.state.pending, message: message('pre-queue') }),
    row('accepted', { state: N.state.accepted, message: message('accepted', F02.ids.admitted, F02.text.admitted), textHash: F02.hashFill.repeat(F02.hashHexChars), sessionId }),
    row('accepted-bare', { state: N.state.accepted }),
    { kind: N.mail.stopKind, sessionId, seq: 1, locked: true },
  ].map((entry) => JSON.stringify(entry) + F02.newline).join('')
}

// ------------------------------------------------------------------ R1 / R3 / R4 on a cold start
caseTest('F02-R1-EP-01', 'cold start', 'no mail producer installed: the manager has no mail member and its prompt no mail section or guidance', OPTIONS, async (t) => {
  const w = await world(t, { quietWindowSeconds: F02.heldWindowSeconds })
  await w.boot()
  assert.deepEqual(await w.call('removedManagerMembers'), [], 'fishballInstance.manager still exposes mail members')
  await w.session('turn', { text: F02.text.owner })
  await assertNoMailPrompt(w, 'cold start')
  await assertProbeRuns(w, 'cold start')

  // F02-R3-EP-01: a waking and a non-waking board fact, each durably queued with its source and key.
  for (const [key, wake, kind] of [[F02.board.waking, true, F02.class.ordinary], [F02.board.context, false, F02.class.context]]) {
    assert.equal(await w.call('boardFact', { key, wake, summary: F02.board.summary }), true)
    const stored = await waitRecord(w, key)
    assert.deepEqual([stored.origin, stored.source, stored.key, stored.class], ['board', N.board, key, kind], 'F02-R3-EP-01 wake=' + wake)
  }

  // F02-R4-DT-01: the mail producer is refused on both paths, waking or not; nothing is recorded.
  await assertMailRefused(w, 'f02-cold', 'F02-R4-DT-01')
  await w.session('noticeWaitIdle')
  assert.equal(mentionsMail(await readText(await w.call('journalFile'))), false, 'a mail submission wrote the journal')
  assert.equal((await w.queue()).pending.some((r) => r.source === N.mail.pluginId || r.origin === N.mail.origin), false, 'a mail submission reached the queue')
  // Control: the same observation points see an ordinary notice.
  assert.deepEqual(await w.call('managerNotify', { pluginId: N.legacyId, dedupeKey: F02.keys.control, text: F02.text.control, wake: false }), F02.held)
  assert.ok((await readText(await w.call('journalFile'))).includes(F02.keys.control), 'control notice missing from the journal')
  assert.ok(await waitRecord(w, F02.keys.control), 'control notice missing from the queue')
})

// ------------------------------------------------------------------ R1 / R2 over mail-exposed history and restarts
caseTest('F02-R2-ST-01', 'history with mail traces', 'mail-exposed history and journal, queue and log mail traces survive restarts without recovery, mounting, delivery or turns; ordinary rows recover once', OPTIONS, async (t) => {
  const w = await world(t, { quietWindowSeconds: 0 })
  // Boot 1: a fresh manager, an owner turn, then the log gains an admitted mail notice and the exposure mark.
  await w.boot()
  const sessionId = w.sessionId()
  // The journal is seeded only while DSH is down, so its path is read now.
  const journal = await w.journalFile()
  await w.session('turn', { text: F02.text.owner })
  await assertProbeRuns(w, 'F02-R1-ST-01 before exposure')
  assert.deepEqual(await w.session('seedMailHistory', { id: F02.ids.admitted, text: F02.text.admitted }), { notice: true, mark: true })
  await assertProbeRuns(w, 'F02-R1-ST-01 after the notice and the mark')
  // A real stored record shape for the mail-origin record seeded at boot 3 (a context fact never arms a wake).
  await w.call('boardFact', { key: F02.board.template, wake: false, summary: F02.board.summary })
  const template = await waitRecord(w, F02.board.template)
  const exposed = await w.session('noticeSnapshot')
  await w.down()

  // Boot 2: journal mail traces only. Recovery completes (the board's capability resolves) with no manager mounted.
  await appendFile(journal, mailTraceLines(sessionId), { mode: N.fileMode })
  await w.boot({ ensure: false })
  const live = await w.call('recoveredSessions')
  await sleep(F02.quietMs)
  assert.deepEqual(live.filter((id) => id === sessionId), [], 'F02-R2-ST-01: recovery mounted the manager for mail rows')
  assert.equal((await w.call('sessions')).includes(sessionId), false, 'F02-R2-ST-01: the manager was mounted after recovery')
  await w.ensure()
  assert.ok((await w.call('sessions')).includes(sessionId), 'control: ensureSession mounts the manager')
  const restored = await w.quiet()
  assert.equal(restored.requests, 0, 'F02-R2-ST-01: a model request started at recovery')
  assert.equal(restored.turns, exposed.turns, 'F02-R2-ST-01: recovery started a turn')
  assert.deepEqual(restored.admissions, exposed.admissions, 'F02-R2-ST-01: a mail trace was admitted again')
  assert.deepEqual(restored.pending, [], 'F02-R2-ST-01: a mail trace is parked in the inbox')
  assert.equal(JSON.stringify(await w.queue()).includes(F02.keys.trace), false, 'F02-R2-ST-01: a journal mail trace was imported or queued')
  // The journal is not refused: an ordinary notice is accepted and deduplicated against it.
  assert.deepEqual(await w.call('managerNotify', { pluginId: N.legacyId, dedupeKey: F02.keys.control, text: F02.text.control, wake: false }), F02.held)
  await assertMailRefused(w, 'f02-restart', 'F02-R4-DT-01 after restart')
  await assertNoMailPrompt(w, 'F02-R1-EP-02 resumed over mail history')
  await assertProbeRuns(w, 'F02-R1-DT-01 resumed over mail history')
  const before = await w.session('noticeSnapshot')
  await w.down()

  // Boot 3: a stored mail-origin queue record and an ordinary journal row a crash cut off before queueing.
  const file = await w.queueFile()
  const stored = JSON.parse(await readFile(file, N.encoding))
  const mailRecord = { ...template, seq: stored.global.nextSeq, origin: N.mail.origin, class: F02.class.ordinary, source: N.mail.pluginId, key: F02.keys.queued, summary: F02.text.queued }
  delete mailRecord.payloadRef
  stored.global = { ...stored.global, nextSeq: stored.global.nextSeq + 1, pending: [...stored.global.pending, mailRecord] }
  await writeFile(file, JSON.stringify(stored))
  await appendFile(journal, JSON.stringify({ pluginId: N.legacyId, dedupeKey: F02.keys.unqueued, text: F02.text.unqueued, wake: true, state: N.state.pending, notificationId: F02.keys.unqueued }) + F02.newline, { mode: N.fileMode })
  await w.boot()
  const unqueued = async () => (await w.session('noticeSnapshot')).admissions.filter(({ text }) => text.includes(F02.text.unqueued)).length
  assert.ok(await until(async () => (await unqueued()) === 1, F02.settleMs, F02.pollMs), 'F02-R2-ST-02: the unqueued ordinary row was not re-enqueued and delivered')
  const delivered = await w.quiet()
  assert.equal(delivered.turns, before.turns + 1, 'F02-R2-ST-02: exactly one turn, for the ordinary row')
  assert.equal(await unqueued(), 1, 'F02-R2-ST-02: the ordinary row was delivered more than once')
  const seen = await w.requestsText()
  for (const text of [F02.text.queued, F02.keys.queued, F02.text.mail]) assert.equal(seen.includes(text), false, 'F02-R2-ST-02: a mail trace reached the model: ' + text)
  await w.down()

  // Boot 4: nothing is replayed.
  await w.boot()
  const again = await w.quiet()
  assert.equal(again.requests, 0, 'F02-R2-ST-03: a model request started after the restart')
  assert.equal(again.turns, delivered.turns, 'F02-R2-ST-03: a restart replayed a wake')
  assert.equal(again.admissions.filter(({ text }) => text.includes(F02.text.unqueued)).length, 1, 'F02-R2-ST-03: the ordinary row was delivered again')
})

// Decision table rows: open path (native, activation). A pre-queue mail notice parked in the manager's inbox at a crash
// (its journal row beside it) is dropped before DSH releases the restored input: no user/message, no request, no turn.
for (const open of Object.values(F02.opens)) {
  caseTest('F02-R2-ST-04', open, 'a parked pre-queue mail notice in the restored inbox never becomes a user/message, a model request or a turn', OPTIONS, async (t) => {
    const w = await world(t, { quietWindowSeconds: 0 })
    await w.boot()
    const sessionId = w.sessionId()
    await w.session('turn', { text: F02.text.owner })
    const notice = { pluginId: N.mail.pluginId, dedupeKey: F02.keys.parked, text: F02.parkedText, wake: true }
    assert.equal(await w.session('seedJournalNotice', { notice, id: F02.ids.parked, cut: N.cut.parked }), true)
    const before = await w.session('noticeSnapshot')
    assert.deepEqual(before.pending.map(({ id }) => id), [F02.ids.parked], 'the fixture did not park the notice')
    await w.crash()
    await w.boot({ ensure: false })
    if (open === F02.opens.native) await w.call('noticeWaitIdle', { sessionId })
    else await w.ensure()
    const after = await w.quiet()
    assert.equal(after.requests, 0, open + ': a model request started')
    assert.equal(after.turns, before.turns, open + ': a turn started')
    assert.deepEqual(after.admissions.filter(({ id }) => id === F02.ids.parked), [], open + ': the parked mail became a user/message')
    assert.deepEqual(after.pending, [], open + ': the parked mail is still in the inbox')
    const messages = (await w.session('logEvents')).filter(({ type, data }) => type === N.event.message && data?.id === F02.ids.parked)
    assert.deepEqual(messages, [], open + ': a user/message carries the parked id')
    // A later owner turn does not carry it either.
    await w.session('turn', { text: F02.text.owner })
    assert.equal((await w.requestsText()).includes(F02.parkedText), false, open + ': the parked mail reached the model')
  })
}

// ------------------------------------------------------------------ R1 without a tool guard (in-process)
caseTest('F02-R1-ST-02', 'no tool guard', 'a host whose tools service has no guard resumes a manager whose log holds a mail notice and the exposure mark', OPTIONS, async (t) => {
  const first = await openInproc(t)
  const agent = await first.activate()
  await first.nextModel()
  const message = { id: F02.ids.admitted, role: 'user', content: [{ type: 'text', text: F02.text.admitted }], source: { kind: N.noticeKind, form: N.noticeForm, pluginId: N.mail.pluginId } }
  agent.session.append(N.event.message, message, { surfaceOp: 'append' })
  const { appendPluginRecord } = await importDsh('dsh-session-store')
  appendPluginRecord(agent.session, N.mail.exposure, {})
  await first.ctx.sessions.flush(agent.session)
  const id = agent.id
  assert.ok((await first.sessionLog()).some(({ type }) => type === N.mail.exposure), 'the mark was not persisted')
  await first.close()

  const restore = []
  t.after(() => { for (const undo of restore) undo() })
  const second = await openInproc(t, {
    root: first.root,
    // Withdraw the guard registration from DSH's tools service before core composes the manager.
    beforeManager(ctx) {
      for (let proto = ctx.get('tools'); proto; proto = Object.getPrototypeOf(proto)) {
        if (!Object.hasOwn(proto, 'guard')) continue
        const descriptor = Object.getOwnPropertyDescriptor(proto, 'guard')
        Object.defineProperty(proto, 'guard', { value: undefined, configurable: true, writable: true })
        restore.push(() => Object.defineProperty(proto, 'guard', descriptor))
        break
      }
      assert.equal(typeof ctx.get('tools').guard, 'undefined', 'the fixture did not remove the guard')
    },
  })
  let resumed
  await assert.doesNotReject(async () => { resumed = await second.activate() }, 'resume refused over mail history')
  assert.equal(resumed.id, id, 'a different session was opened')
  assert.equal(typeof resumed.ctx.get('tools').guard, 'undefined', 'the manager scope still had a guard')
  assert.ok(await second.nextModel(), 'the resumed manager did not reach the model')
  assert.equal(second.logs.some(({ text }) => text.includes(N.mail.incompatible)), false, 'the incompatible-history refusal was logged')
})
