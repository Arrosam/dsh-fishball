import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { NOTICE_WORLD as F } from './manager/notice-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

/**
 * Review Issue 4 (HIGH): a notice journal (notify-keys.jsonl) over its start-up bound (noticeJournal.maxMiB) is
 * refused: never read, rewritten or appended to, and notices stay unavailable until a restart with a smaller file.
 * The manager session must still open and resume while it is refused; after the file shrinks below the bound, a
 * restart recovers the history normally.
 *
 * Techniques: BVA (journal bytes: limit - 1, limit, limit + 1 with maxMiB = 1), a decision table
 * (size class -> session opens, journal read, no wake), ST (built -> below -> at -> above,
 * refused across three resumes -> shrunk -> recovered).
 */
const TEST = Object.freeze({
  home: 'fbtest-journal-refused', extension: path.join(import.meta.dirname, 'manager', 'notice-world.mjs'),
  timeout: 900_000,
  /** The smallest allowed bound keeps the files small: 1 MiB. */
  maxMiB: 1, bytesPerMiB: 1024 * 1024,
  /** Start-up resumes of the refused journal (each a new DSH process). */
  refusedResumes: 3,
  ownerSource: Object.freeze({ kind: 'user' }),
  held: Object.freeze({ status: 'held' }), duplicate: Object.freeze({ status: 'duplicate' }),
  /** Valid journal padding: legacy accepted notices (no wake), unique fixed-width keys. */
  pad: Object.freeze({ keyPrefix: 'fbtest-refused:pad', keyWidth: 5, chunkChars: 4096, fill: 'x', parity: Object.freeze(['', 'p']), idPrefix: 'fbtest-refused-id-', recoverySeed: 3, recoveryText: 'FBTEST recovered seed' }),
  message: Object.freeze({ role: 'user', textBlock: 'text', form: 'plugin', newline: '\n', encoding: 'utf8', hash: 'sha256', hex: 'hex' }),
  text: Object.freeze({ legacy: 'FBTEST refused legacy notice ', ownerTurn: 'FBTEST owner message' }),
  quietMs: 1500,
})
const LIMIT = TEST.maxMiB * TEST.bytesPerMiB
/** BVA rows: the journal's byte size at start-up and whether that start-up reads it. */
const SIZES = Object.freeze({
  below: Object.freeze({ name: 'one byte below the limit', bytes: LIMIT - 1, read: true }),
  at: Object.freeze({ name: 'exactly at the limit', bytes: LIMIT, read: true }),
  above: Object.freeze({ name: 'one byte above the limit', bytes: LIMIT + 1, read: false }),
})
const options = { timeout: TEST.timeout }

const keyOf = (i) => TEST.pad.keyPrefix + String(i).padStart(TEST.pad.keyWidth, '0')
const bytesOf = (text) => Buffer.byteLength(text, TEST.message.encoding)
const legacy = (key, text = TEST.text.legacy + key) => ({ pluginId: F.legacyId, dedupeKey: key, text, wake: false })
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

async function fixture(t) {
  const home = newHome(TEST.home)
  let child
  let sessionId
  t.after(async () => {
    try { await child?.stop() } finally { removeHome(home, TEST.home) }
  })
  const profileConfig = { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 }, noticeJournal: { maxMiB: TEST.maxMiB } }
  const call = (op, args) => child.call(op, args)
  const session = (op, args) => call(op, { sessionId, ...args })
  /** One start-up: restore the manager (ensureSession, twice) and open it as the GUI does. */
  async function boot() {
    child = await bootCore(home, { extension: TEST.extension, profileConfig })
    const ensured = await call('ensure')
    assert.ok(ensured.id, 'the manager session did not open')
    assert.equal(ensured.a, ensured.b, 'a repeated ensureSession changed the session')
    if (sessionId !== undefined) assert.equal(ensured.id, sessionId, 'a restart opened another manager session')
    sessionId = ensured.id
    await session('noticeWaitIdle') // resolves the agent through DSH's session controller
  }
  await boot()
  const file = await call('journalFile')
  const f = {
    file,
    notify: (notice) => call('managerNotify', notice),
    snapshot: () => session('noticeSnapshot'),
    idle: () => session('noticeWaitIdle'),
    ensure: () => call('ensure'),
    journalText: () => (fs.existsSync(file) ? fs.readFileSync(file, TEST.message.encoding) : ''),
    ownerTurn: () => session('turnAs', { source: TEST.ownerSource, text: TEST.text.ownerTurn }),
    async down() { await child.stop() },
    boot,
  }
  return f
}

/** After a quiet window, the session took no turn and no model request, admitted nothing and parks nothing. */
async function assertQuiet(f, before, label) {
  await new Promise((resolve) => setTimeout(resolve, TEST.quietMs))
  await f.idle()
  const after = await f.snapshot()
  assert.equal(after.turns, before.turns, label + ': the manager woke')
  assert.equal(after.requests, 0, label + ': a model request started at start-up')
  assert.deepEqual(after.admissions, before.admissions, label + ': a notice was admitted')
  assert.deepEqual(after.insertions, before.insertions, label + ': a notice was handed to the manager')
  assert.deepEqual(after.pending, [], label + ': a notice is parked in the driver inbox')
}

/** A read journal is used normally: deduplicates its keys and accepts new notices; nothing wakes. */
async function assertJournalUsed(f, before, label) {
  assert.deepEqual(await f.notify(legacy(keyOf(0))), TEST.duplicate, label + ': a journal key was not deduplicated, so the file was not read')
  assert.deepEqual(await f.notify(legacy(keyOf(0) + ':' + label)), TEST.held, label + ': a new notice')
  await assertQuiet(f, before, label)
}

/** Refused: the session is up, every journal use is refused, nothing wakes, the file is untouched. */
async function assertRefused(f, before, facts, label) {
  const unavailable = (error) => error.info?.code === F.refusal.unavailable
  for (let attempt = 0; attempt < TEST.refusedResumes; attempt += 1) await f.ensure()
  await assert.rejects(f.notify(legacy(keyOf(0) + ':' + label)), unavailable, label + ': a notice was not refused ' + F.refusal.unavailable)
  await assert.rejects(f.notify(legacy(keyOf(0))), unavailable, label + ': a journal key was answered from the refused file')
  await assertQuiet(f, before, label)
  assert.deepEqual(fileFacts(f.file), facts, label + ': the refused journal was rewritten, appended to or replaced')
}

const SIZE_ROWS = [SIZES.below, SIZES.at, SIZES.above]
test('JOURNAL-REFUSED-DT/BVA/ST: journal with ordinary notices only: sizes ' + SIZE_ROWS.map(({ name }) => name).join(', ') + ', then shrink and restart recovers', options, async (t) => {
  const f = await fixture(t)
  await f.ownerTurn()
  // The journal as the service left it.
  let base
  for (const size of SIZE_ROWS) {
    const label = size.name
    await f.down()
    base ??= f.journalText()
    fs.writeFileSync(f.file, paddedJournal(base, size.bytes), { mode: F.fileMode })
    const facts = fileFacts(f.file)
    assert.equal(facts.size, size.bytes, label + ': the seeded journal size')
    if (size.read) {
      await f.boot()
      await assertJournalUsed(f, await f.snapshot(), label)
      continue
    }
    // Above the bound: every resume opens the session; nothing reaches or changes the file.
    for (let resume = 1; resume <= TEST.refusedResumes; resume += 1) {
      if (resume > 1) await f.down()
      assert.deepEqual(fileFacts(f.file), facts, label + ': the file changed while DSH was down')
      await f.boot()
      await assertRefused(f, await f.snapshot(), facts, label + ' (resume ' + resume + ')')
    }
    await f.down()
    assert.deepEqual(fileFacts(f.file), facts, label + ': shutdown changed the refused journal')
  }
  // Recovery: the owner shrinks the file and restarts.
  fs.writeFileSync(f.file, smallJournal(), { mode: F.fileMode })
  await f.boot()
  await assertJournalUsed(f, await f.snapshot(), 'recovered')
})
