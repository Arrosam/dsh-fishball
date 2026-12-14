import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { noticeProducers } from './manager/notice-producers.mjs'
import { MAIL_WORLD as F } from './manager/mail-wake-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

/**
 * Review Issue 4 (HIGH): a notice journal (notify-keys.jsonl) over its start-up bound (noticeJournal.maxMiB) is
 * refused: never read, rewritten or appended to, and notices and mail stay unavailable until a restart with a
 * smaller file. The manager session must still open and resume while it is refused, whatever its history holds
 * (a previous owner Stop, a Stop cleared by a later owner message, no Stop, a parked mail at a crash), without a
 * durable Stop write; after the file shrinks below the bound, a restart recovers the history normally.
 *
 * Techniques: BVA (journal bytes: limit - 1, limit, limit + 1 with maxMiB = 1), EP and a decision table
 * (history kind x size class -> session opens, journal read, mail stopped), ST (history built -> below -> at ->
 * above, refused across three resumes -> shrunk -> recovered).
 */
const TEST = Object.freeze({
  home: 'fbtest-journal-refused', extensionHome: 'fbtest-journal-refused-ext', extensionFile: 'journal-refused-world.mjs',
  baseExtension: path.join(import.meta.dirname, 'manager', 'mail-owner-world.mjs'),
  names: path.join(import.meta.dirname, 'support', 'core-world-names.mjs'),
  timeout: 900_000, settleMs: 10_000, pollMs: 25,
  /** The smallest allowed bound keeps the files small: 1 MiB. */
  maxMiB: 1, bytesPerMiB: 1024 * 1024,
  /** Start-up resumes of the refused journal (each a new DSH process). */
  refusedResumes: 3,
  unavailable: 'durable-queue-unavailable',
  /** The journal record mail-wake writes for an owner Stop. */
  stopRecord: 'mail-owner-stop',
  ownerSource: Object.freeze({ kind: 'user' }),
  held: Object.freeze({ status: 'held' }), duplicate: Object.freeze({ status: 'duplicate' }),
  queued: Object.freeze({ status: 'queued' }), pending: 'pending', admitted: 'admitted', quietWindowSeconds: 1,
  stopped: Object.freeze({ kind: 'aborted', reason: Object.freeze({ kind: 'user' }) }),
  /** Valid journal padding: legacy accepted notices (no wake), unique fixed-width keys. */
  pad: Object.freeze({ keyPrefix: 'fbtest-refused:pad', keyWidth: 5, chunkChars: 4096, fill: 'x', parity: Object.freeze(['', 'p']), idPrefix: 'fbtest-refused-id-', recoverySeed: 3, recoveryText: 'FBTEST recovered seed' }),
  message: Object.freeze({ role: 'user', textBlock: 'text', form: 'plugin', newline: '\n', encoding: 'utf8', hash: 'sha256', hex: 'hex' }),
  text: Object.freeze({ legacy: 'FBTEST refused legacy notice ', mail: 'FBTEST refused mail ', ownerTurn: 'FBTEST owner message', parked: 'FBTEST parked mail' }),
  parkedId: 'fbtest-refused-parked-id',
})
const LIMIT = TEST.maxMiB * TEST.bytesPerMiB
/** BVA rows: the journal's byte size at start-up and whether that start-up reads it. */
const SIZES = Object.freeze({
  below: Object.freeze({ name: 'one byte below the limit', bytes: LIMIT - 1, read: true }),
  at: Object.freeze({ name: 'exactly at the limit', bytes: LIMIT, read: true }),
  above: Object.freeze({ name: 'one byte above the limit', bytes: LIMIT + 1, read: false }),
})
/** EP / decision-table rows: the manager history before the journal is resized, and whether mail is then stopped. */
const HISTORIES = Object.freeze([
  Object.freeze({ name: 'a previous owner Stop', steps: Object.freeze(['stop']), stopped: true, sizes: Object.freeze([SIZES.below, SIZES.at, SIZES.above]) }),
  Object.freeze({ name: 'an owner Stop cleared by a later owner message', steps: Object.freeze(['stop', 'owner']), stopped: false, sizes: Object.freeze([SIZES.below, SIZES.at, SIZES.above]) }),
  Object.freeze({ name: 'no Stop', steps: Object.freeze(['owner']), stopped: false, sizes: Object.freeze([SIZES.below, SIZES.at, SIZES.above]) }),
  // A crash with mail parked in the driver inbox: restoring the refused session must remove it without a Stop write.
  Object.freeze({ name: 'a previous owner Stop and mail parked at a crash', steps: Object.freeze(['stop', 'parked']), stopped: true, sizes: Object.freeze([SIZES.above]) }),
])
const options = { timeout: TEST.timeout }

const keyOf = (i) => TEST.pad.keyPrefix + String(i).padStart(TEST.pad.keyWidth, '0')
const bytesOf = (text) => Buffer.byteLength(text, TEST.message.encoding)
const legacy = (key, text = TEST.text.legacy + key) => ({ pluginId: F.legacyId, dedupeKey: key, text, wake: false })
const mail = (suffix) => ({ pluginId: F.pluginId, dedupeKey: F.pluginId + ':' + suffix, text: TEST.text.mail + suffix, wake: true })
const recordLine = (key, text, id = key) => JSON.stringify({
  ...legacy(key, text), state: F.state.accepted,
  message: { id: TEST.pad.idPrefix + id, role: TEST.message.role, content: [{ type: TEST.message.textBlock, text }], source: { kind: F.noticeKind, form: TEST.message.form, pluginId: F.legacyId } },
}) + TEST.message.newline

/** One valid record of exactly 'bytes' bytes (its text appears twice, so a key suffix outside its id settles the parity). */
function exactRecord(bytes, i) {
  for (const extra of TEST.pad.parity) {
    const key = keyOf(i) + extra
    const room = bytes - bytesOf(recordLine(key, '', keyOf(i)))
    if (room >= 0 && room % 2 === 0) return recordLine(key, TEST.pad.fill.repeat(room / 2), keyOf(i))
  }
  throw new Error('fbtest: no padding record of ' + bytes + ' bytes')
}
/** 'base' (complete journal lines) followed by valid padding records, exactly 'size' bytes in all. */
function paddedJournal(base, size) {
  assert.ok(base === '' || base.endsWith(TEST.message.newline), 'the journal does not end with a complete record')
  const parts = [base]
  let used = bytesOf(base)
  let i = 0
  const chunk = () => recordLine(keyOf(i), TEST.pad.fill.repeat(TEST.pad.chunkChars))
  while (size - used > 2 * bytesOf(chunk())) { const line = chunk(); parts.push(line); used += bytesOf(line); i += 1 }
  parts.push(exactRecord(size - used, i))
  const journal = parts.join('')
  assert.equal(bytesOf(journal), size)
  assert.ok(i > 0, 'the padding holds no full record to deduplicate against')
  return journal
}
/** A small valid journal: no Stop record, a few seeded keys. */
const smallJournal = () => Array.from({ length: TEST.pad.recoverySeed }, (_, i) => recordLine(keyOf(i), TEST.pad.recoveryText)).join('')

/** Everything that would show a rewrite, an append or a replacement of the file. */
function fileFacts(file) {
  const { size, mtimeMs, ino } = fs.statSync(file)
  return { size, mtimeMs, ino, hash: createHash(TEST.message.hash).update(fs.readFileSync(file)).digest(TEST.message.hex) }
}

/** The mail-owner world plus 'mailStopped' (manager.mailWakeStopped()), written to a throwaway home. */
function writeExtension(dir) {
  const file = path.join(dir, TEST.extensionFile)
  const base = JSON.stringify(pathToFileURL(TEST.baseExtension).href)
  const names = JSON.stringify(pathToFileURL(TEST.names).href)
  fs.writeFileSync(file, [
    'import { ops as base } from ' + base,
    'import { CORE_WORLD } from ' + names,
    'export { prepare, ready } from ' + base,
    'export function ops(input) {',
    '  return { ...base(input), mailStopped: () => input.ctx.get(CORE_WORLD.services.instance).manager.mailWakeStopped() }',
    '}',
  ].join(TEST.message.newline))
  return file
}

async function fixture(t) {
  const home = newHome(TEST.home)
  const extensionHome = newHome(TEST.extensionHome)
  let child
  let sessionId
  t.after(async () => {
    try { await child?.stop() } finally { removeHome(home, TEST.home); removeHome(extensionHome, TEST.extensionHome) }
  })
  const extension = writeExtension(extensionHome)
  const profileConfig = { ...NATIVE_MANAGER, wake: { quietWindowSeconds: TEST.quietWindowSeconds }, noticeJournal: { maxMiB: TEST.maxMiB } }
  const call = (op, args) => child.call(op, args)
  const session = (op, args) => call(op, { sessionId, ...args })
  /** One start-up: restore the manager (ensureSession, twice) and open it as the GUI does. */
  async function boot() {
    child = await bootCore(home, { ...noticeProducers(), extension, profileConfig })
    const ensured = await call('ensure')
    assert.ok(ensured.id, 'the manager session did not open')
    assert.equal(ensured.a, ensured.b, 'a repeated ensureSession changed the session')
    if (sessionId !== undefined) assert.equal(ensured.id, sessionId, 'a restart opened another manager session')
    sessionId = ensured.id
    await session('mailWaitIdle') // resolves the agent through DSH's session controller
    await call('mailPolicy', { value: F.modes.allow })
  }
  await boot()
  const file = await call('journalFile')
  const f = {
    file,
    notify: (notice) => call('managerNotify', notice),
    delivery: (notice) => call('mailDelivery', { dedupeKey: notice.dedupeKey }),
    stopped: () => call('mailStopped'),
    resumeAfterStop: () => call('resumeMailAfterOwnerStop'),
    snapshot: () => session('mailSnapshot'),
    idle: () => session('mailWaitIdle'),
    ensure: () => call('ensure'),
    journalText: () => (fs.existsSync(file) ? fs.readFileSync(file, TEST.message.encoding) : ''),
    async ownerStop() {
      await session('startTurn', { text: TEST.text.ownerTurn, holdAt: 1 })
      assert.ok(await until(() => session('held'), TEST.settleMs, TEST.pollMs), 'the turn never became busy')
      await session('stopTurn')
      await f.idle()
      assert.deepEqual((await f.snapshot()).ends.at(-1), TEST.stopped)
    },
    ownerTurn: () => session('turnAs', { source: TEST.ownerSource, text: TEST.text.ownerTurn }),
    parkMail: (notice) => session('seedMailCrash', { notice, id: TEST.parkedId, cut: F.cut.parked }),
    /** A clean stop, or a crash (SIGKILL); the journal may be rewritten only while DSH is down. */
    async down({ crash = false } = {}) { if (crash) await child.kill(); else await child.stop() },
    boot,
  }
  return f
}

/** Builds the history row's steps on a fresh (small) journal. */
async function buildHistory(f, history) {
  for (const step of history.steps) {
    if (step === 'stop') await f.ownerStop()
    else if (step === 'owner') await f.ownerTurn()
  }
  assert.equal(await f.stopped(), history.stopped, 'the history does not leave mail in the expected Stop state')
}

/** A read journal is used normally: deduplicates its keys, accepts notices, and holds or wakes mail per the history. */
async function assertJournalUsed(f, history, label) {
  assert.deepEqual(await f.notify(legacy(keyOf(0))), TEST.duplicate, label + ': a journal key was not deduplicated, so the file was not read')
  assert.deepEqual(await f.notify(legacy(keyOf(0) + ':' + label)), TEST.held, label + ': a new notice')
  assert.equal(await f.stopped(), history.stopped, label + ': mail Stop state')
  if (history.stopped) assert.ok(f.journalText().includes(TEST.stopRecord), label + ': the history\'s owner Stop is not in the journal')
  const notice = mail(label)
  const before = await f.snapshot()
  // notify reports acceptance only. A Stop refuses reservation; an accepted key must
  // actually progress from pending to admitted before the idle/turn-count check.
  assert.deepEqual(await f.notify(notice), history.stopped ? TEST.held : TEST.queued, label + ': mail receipt')
  assert.equal(await f.delivery(notice), history.stopped ? null : TEST.pending, label + ': initial mail delivery')
  if (!history.stopped) assert.ok(await until(async () => await f.delivery(notice) === TEST.admitted, TEST.settleMs, TEST.pollMs), label + ': mail never admitted')
  await f.idle()
  const after = await f.snapshot()
  assert.equal(after.turns, before.turns + (history.stopped ? 0 : 1), label + ': mail woke the manager the wrong number of times')
}

/** Refused: the session is up, every journal use is refused, no mail wake is handed off, the file is untouched. */
async function assertRefused(f, before, facts, label) {
  const unavailable = (error) => error.info?.code === TEST.unavailable
  const notice = mail(label)
  for (let attempt = 0; attempt < TEST.refusedResumes; attempt += 1) await f.ensure()
  await assert.rejects(f.notify(legacy(keyOf(0) + ':' + label)), unavailable, label + ': a notice was not refused ' + TEST.unavailable)
  await assert.rejects(f.notify(legacy(keyOf(0))), unavailable, label + ': a journal key was answered from the refused file')
  await assert.rejects(f.notify(notice), unavailable, label + ': mail was not refused ' + TEST.unavailable)
  await assert.rejects(f.delivery(notice), label + ': mailWakeStatus answered while the journal is refused')
  await assert.rejects(f.stopped(), label + ': mailWakeStopped answered while the journal is refused')
  await assert.rejects(f.resumeAfterStop(), label + ': resumeMailWakeAfterOwnerStop answered while the journal is refused')
  await f.idle()
  const after = await f.snapshot()
  assert.equal(after.turns, before.turns, label + ': the manager woke while the journal is refused')
  assert.deepEqual(after.admissions, before.admissions, label + ': mail was admitted while the journal is refused')
  assert.deepEqual(after.insertions, before.insertions, label + ': mail was handed to the manager while the journal is refused')
  assert.deepEqual(after.pending, [], label + ': mail is parked in the driver inbox while the journal is refused')
  assert.deepEqual(fileFacts(f.file), facts, label + ': the refused journal was rewritten, appended to or replaced')
}

for (const history of HISTORIES) {
  test('JOURNAL-REFUSED-DT/BVA/ST: history with ' + history.name + ': sizes ' + history.sizes.map(({ name }) => name).join(', ') + ', then shrink and restart recovers', options, async (t) => {
    const f = await fixture(t)
    await buildHistory(f, history)
    const parked = history.steps.includes('parked') ? { ...mail('parked'), text: TEST.text.parked } : undefined
    // The journal as the service left it; each size row pads these same records.
    let base
    let before
    for (const size of history.sizes) {
      const label = size.name
      if (!size.read) {
        if (parked) await f.parkMail(parked) // the last act before the crash, so no turn starts on it
        before = await f.snapshot()
      }
      await f.down({ crash: parked !== undefined && !size.read })
      base ??= f.journalText()
      const journal = paddedJournal(base, size.bytes)
      fs.writeFileSync(f.file, journal, { mode: F.fileMode })
      const facts = fileFacts(f.file)
      assert.equal(facts.size, size.bytes, label + ': the seeded journal size')
      if (size.read) {
        await f.boot()
        await assertJournalUsed(f, history, label)
        continue
      }
      // Above the bound: every resume opens the session; nothing reaches or changes the file.
      for (let resume = 1; resume <= TEST.refusedResumes; resume += 1) {
        if (resume > 1) await f.down()
        assert.deepEqual(fileFacts(f.file), facts, label + ': the file changed while DSH was down')
        await f.boot()
        await assertRefused(f, before, facts, label + ' (resume ' + resume + ')')
      }
      await f.down()
      assert.deepEqual(fileFacts(f.file), facts, label + ': shutdown changed the refused journal')
    }
    // Recovery: the owner shrinks the file (no Stop record left in it) and restarts.
    fs.writeFileSync(f.file, smallJournal(), { mode: F.fileMode })
    await f.boot()
    await assertJournalUsed(f, history, 'recovered')
    if (parked) assert.equal((await f.snapshot()).admissions.some(({ text }) => text === parked.text), false, 'the parked mail was admitted after recovery')
  })
}
