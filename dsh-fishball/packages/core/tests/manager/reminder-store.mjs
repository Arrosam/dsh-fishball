/**
 * Core's reminder store (registration-free; the entry registers them): `<profile home>/fishball/reminders.json` in the
 * in-process DSH, driven through the manager's schedule tools. Requirements:
 * - R3-CORE (defect #4) / R-FIX-CORE F07: the store is read with a bound: a store of exactly maxBytes bytes loads; one
 *   byte more, an endless file or a file that is not JSON makes every schedule tool answer schedule-unavailable without
 *   reading it whole, and the file is never overwritten; a missing file is an empty store; ended tasks are dropped on load;
 * - R-FIX-CORE-2: a create is refused schedule-store-full when its resulting file would be above 90% of the limit
 *   (nothing written, the tasks stay, also after a restart); an update is refused for space only when it grows the store
 *   past 90%; schedule_delete is never refused for space; a delivery that still cannot be recorded (a store truly at
 *   100%) is not dropped: the occurrence stays due and is retried.
 *
 * Techniques: BVA on the file's size (maxBytes / maxBytes + 1, multibyte content so characters < bytes; 89% / 90% / 90% + 1
 * byte / 91% of the limit for creates and updates; −1 / 0 / +1 byte above the bound), EP (endless, missing, not JSON,
 * ended), DT (create / update / delete in a store above 90%).
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep } from 'fishball-test-helpers/wait'
import { INPROC, eventually, openInproc } from './inproc.mjs'
import {
  CREATE_BOUND_BYTES, MAX, RFIX, SIZE, T, UNAVAILABLE, aboveBound, accepted, assertUnchanged, codeOf, codesOf, createFill, fileBytes,
  listOf, listed, listedAfterRestart, listedTitles, name, percentOf, refusedFull, sizer,
} from './reminder-fixture.mjs'

const R3 = 'R3-CORE-REM-STORE-BVA-01'
/** A title of 2-, 3- and 4-byte UTF-8 characters. */
const TITLE = 'fbtest-r3 ünïcode 鱼丸 🐟'
const ENDLESS = Object.freeze({
  chunkBytes: 64 * 1024,
  // An unbounded reader takes everything up to the cap; a bounded one stops past MAX + 1 bytes, and
  // the writer then sees EPIPE. The slack covers the pipe's buffer and one chunk in flight.
  capBytes: 8 * MAX,
  slackBytes: 1024 * 1024,
  brokenPipe: 'EPIPE',
  timeoutMs: 60_000,
})
const FULL = Object.freeze({
  /** A store "truly at 100%": one byte under the limit, so it loads but no pending record fits. */
  slackBytes: 1,
  /** How long before the restart the missed one-shot was due. */
  missedAgoMs: 60_000,
  /** Wait for a retry after the store was shrunk (the transient path's backoff or idle edge). */
  retryMs: 60_000,
  /** What may follow the compact JSON in the store file (a final newline). */
  trailer: /^\s*$/,
})

/** Feeds `fifo` with zero bytes until its reader closes it or the cap is reached; resolves the bytes written. */
async function feed(fifo) {
  const handle = await open(fifo, 'w')
  const chunk = Buffer.alloc(ENDLESS.chunkBytes)
  let written = 0
  try {
    while (written < ENDLESS.capBytes) written += (await handle.write(chunk)).bytesWritten
  } catch (error) {
    if (error?.code !== ENDLESS.brokenPipe) throw error
  } finally {
    await handle.close().catch(() => {})
  }
  return written
}

/** A root whose core ran once (`seed(w)` through the tools), then `write(file, text)` replaced its store at rest. */
async function storeAt(t, write, seed = async () => {}) {
  const w = await openInproc(t, { reminders: true })
  await seed(w)
  await w.close()
  const file = w.storeFile()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const body = await write(file, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')
  return { root: w.root, file, body }
}
/** The store holding TITLE, padded with whitespace to `bytes` bytes. */
const paddedTo = (bytes) => (file, text) => {
  const trimmed = text.trimEnd()
  const padded = Buffer.from(trimmed + ' '.repeat(bytes - Buffer.byteLength(trimmed, 'utf8')), 'utf8')
  assert.equal(padded.length, bytes, 'harness: the padded store is not ' + bytes + ' bytes')
  assert.ok(padded.toString('utf8').length < bytes, 'harness: the store has no multibyte content')
  fs.writeFileSync(file, padded)
  return padded
}
const reopen = (t, root) => openInproc(t, { root, reminders: true })
const withTitle = async (w) => accepted(await w.tool(RFIX.tool.create, { title: TITLE, prompt: 'p', after_seconds: RFIX.laterSeconds }), 'harness: the create')

export function registerReminderStoreCases() {
  // ================================================================== the read bound (R3-CORE, F07)
  caseTest(R3, '1 exactly maxBytes', 'a store of exactly ' + MAX + ' bytes (multibyte content, whitespace padding) loads: its reminder is listed', T, async (t) => {
    const { root, file, body } = await storeAt(t, paddedTo(MAX), withTitle)
    const w = await reopen(t, root)
    const result = await w.tool(RFIX.tool.list, {})
    assert.equal(codeOf(result), undefined, result.text.slice(0, 200))
    assert.deepEqual((await listed(w)).map((e) => e.title), [TITLE])
    assert.ok(fs.readFileSync(file).equals(body), 'listing changed the store')
  })
  const UNREADABLE = [
    ['2 maxBytes + 1; RFIX-F07-EP-01 over the byte limit', 'of ' + (MAX + 1) + ' bytes (fewer characters than ' + MAX + ')', paddedTo(MAX + 1), R3],
    ['not JSON', 'not JSON', (file) => { fs.writeFileSync(file, '{ this is not json'); return fs.readFileSync(file) }, 'RFIX-F07-EP-01'],
  ]
  for (const [row, label, write, caseId] of UNREADABLE) {
    caseTest(caseId, row, 'a store ' + label + ' → every schedule tool answers ' + RFIX.unavailable + '; the file is never overwritten', T, async (t) => {
      const { root, file, body } = await storeAt(t, write, withTitle)
      assert.deepEqual(await codesOf(await reopen(t, root)), UNAVAILABLE)
      assert.ok(fs.readFileSync(file).equals(body), 'the unreadable store was overwritten')
    })
  }
  caseTest(R3, '3 endless', 'a store that never ends (a FIFO fed until its reader stops) → every schedule tool answers ' + RFIX.unavailable + '; at most ' + MAX + ' + 1 bytes are taken; the FIFO is kept', { timeout: ENDLESS.timeoutMs }, async (t) => {
    const { root, file } = await storeAt(t, (fifo) => execFileSync('mkfifo', [fifo]))
    const fed = feed(file)
    assert.deepEqual(await codesOf(await reopen(t, root)), UNAVAILABLE)
    const taken = await fed
    assert.ok(taken <= MAX + 1 + ENDLESS.slackBytes, 'the reader took ' + taken + ' bytes of an endless store (bound ' + (MAX + 1) + ')')
    assert.ok(fs.lstatSync(file).isFIFO(), 'the endless store was replaced')
  })
  caseTest(R3, '4 missing; RFIX-F07-EP-01 missing file', 'no store file → an empty store: list answers no reminders, create works', T, async (t) => {
    const w = await openInproc(t, { reminders: true })
    assert.equal(fs.existsSync(w.storeFile()), false, 'harness: a store exists before the first change')
    const result = await w.tool(RFIX.tool.list, {})
    assert.equal(codeOf(result), undefined, result.text.slice(0, 200))
    assert.deepEqual(listOf(result), [])
    accepted(await w.tool(RFIX.tool.create, { title: RFIX.title(0), prompt: 'p', after_seconds: RFIX.laterSeconds }), 'a create in an empty store')
  })
  test(name('RFIX-F07-EP-02', 'ended on load', 'ended tasks already in a stored file are dropped on load; ' + RFIX.tool.list + ' never shows ' + RFIX.ended), T, async (t) => {
    const { root } = await storeAt(t, (file) => {
      const store = JSON.parse(fs.readFileSync(file, 'utf8'))
      assert.ok(Array.isArray(store.tasks) && store.tasks.length === 2, 'harness: the store shape is not {tasks: [..]}')
      store.tasks[0] = { ...store.tasks[0], status: RFIX.ended }
      fs.writeFileSync(file, JSON.stringify(store))
    }, async (w) => {
      for (const i of [1, 2]) accepted(await w.tool(RFIX.tool.create, { title: RFIX.title(i), prompt: 'p' + i, after_seconds: RFIX.laterSeconds }), 'harness: create ' + i)
    })
    const tasks = await listed(await reopen(t, root))
    assert.deepEqual(tasks.map((e) => e.title), [RFIX.title(2)])
    assert.deepEqual(tasks.filter((e) => e.status === RFIX.ended), [])
  })

  // ================================================================== creates and updates against the 90% bound
  const BOUND_ROWS = [
    ['89%', percentOf(SIZE.belowPercent), true],
    ['90% boundary', CREATE_BOUND_BYTES, true],
    ['boundary + 1 byte', CREATE_BOUND_BYTES + SIZE.oneByte, false],
    ['91%', percentOf(SIZE.abovePercent), false],
  ]
  for (const [label, target, ok] of BOUND_ROWS) {
    test(name('RFIX2-CREATE-BVA-01', label, 'a create whose resulting store is ' + target + ' bytes → ' + (ok ? 'accepted, the file is exactly that size' : 'refused ' + RFIX.storeFull + ', nothing written, the tasks stay after a restart')), T, async (t) => {
      const w = await openInproc(t, { reminders: true })
      const size = await sizer(w)
      const tasksBefore = (await listed(w)).length
      const bytesBefore = fs.readFileSync(w.storeFile())
      const { r } = await size.createTo(target)
      if (ok) {
        accepted(r, 'a create to ' + target + ' bytes')
        assert.equal(fileBytes(w), target, 'harness: the sized create did not land on its target')
        assert.equal((await listedAfterRestart(t, w)).length, tasksBefore + 1, 'tasks after a restart')
        return
      }
      refusedFull(r, 'a create to ' + target + ' bytes')
      assertUnchanged(w, bytesBefore)
      assert.equal((await listed(w)).length, tasksBefore, 'tasks listed after the refusal')
      assert.equal((await listedAfterRestart(t, w)).length, tasksBefore, 'tasks listed after a restart')
    })
  }
  for (const [label, target, ok] of BOUND_ROWS) {
    test(name('RFIX2-UPDATE-BVA-01', label, 'an update growing a prompt from ' + SIZE.updateStartPercent + '% to a ' + target + '-byte store → ' + (ok ? 'accepted, the file is exactly that size' : 'refused ' + RFIX.storeFull + ', the old prompt stays, also after a restart')), T, async (t) => {
      const w = await openInproc(t, { reminders: true })
      const size = await sizer(w)
      const fill = await size.createTo(percentOf(SIZE.updateStartPercent))
      accepted(fill.r, 'harness: the create to the start size')
      const bytesBefore = fs.readFileSync(w.storeFile())
      const r = await size.updateTo(fill, target)
      const promptOf = (tasks) => tasks.find((e) => e.id === fill.id)?.prompt
      if (ok) {
        accepted(r, 'an update to ' + target + ' bytes')
        assert.equal(fileBytes(w), target, 'harness: the sized update did not land on its target')
        return
      }
      refusedFull(r, 'an update to ' + target + ' bytes')
      assertUnchanged(w, bytesBefore)
      assert.equal(promptOf(await listed(w)), fill.prompt, 'the prompt after the refusal')
      assert.equal(promptOf(await listedAfterRestart(t, w)), fill.prompt, 'the prompt after a restart')
    })
  }

  // One store above 90% (bookkeeping), changed row by row: the refusals first (nothing written), then the accepted changes.
  assert.equal(SIZE.fillRenamed.length, SIZE.fillTitle.length, 'harness: the rename is not the same length')
  const ABOVE = [
    ['grow by one byte', SIZE.oneByte, false, (s) => s.size.updateTo(s.fill, fileBytes(s.w) + SIZE.oneByte)],
    ['create', null, false, (s) => createFill(s.w, SIZE.seedPromptBytes).then(({ r }) => r)],
    ['same-length rename', 0, true, (s) => s.w.tool(RFIX.tool.update, { id: s.fill.id, title: SIZE.fillRenamed })],
    ['shrink by one byte', -SIZE.oneByte, true, (s) => s.size.updateTo(s.fill, fileBytes(s.w) - SIZE.oneByte)],
  ]
  test(name('RFIX2-ABOVE-DT-01', 'grow / create / same-length rename / shrink / delete', 'in a store above 90% (bookkeeping): an update growing it by one byte and a create → refused ' + RFIX.storeFull + ', nothing written; a same-length rename and a one-byte shrink → accepted; ' + RFIX.tool.delete + ' → accepted, the reminder gone, the store smaller'), T, async (t) => {
    const s = await aboveBound(t, 'dt')
    const taskOf = async () => (await listed(s.w)).find((e) => e.id === s.fill.id)
    for (const [label, delta, ok, run] of ABOVE) {
      await t.test(label, async () => {
        assert.ok(fileBytes(s.w) > CREATE_BOUND_BYTES, 'harness: the store is not above 90%')
        const bytesBefore = fs.readFileSync(s.w.storeFile())
        const r = await run(s)
        if (!ok) {
          refusedFull(r, 'the ' + label)
          assertUnchanged(s.w, bytesBefore)
          assert.equal((await taskOf())?.prompt, s.fill.prompt, 'the prompt after the refusal')
          return
        }
        accepted(r, 'the ' + label + ' update')
        assert.equal(fileBytes(s.w), bytesBefore.length + delta, 'the store size after the ' + label + ' update')
        const task = await taskOf()
        assert.ok(task?.title === SIZE.fillRenamed || task?.prompt !== s.fill.prompt, 'the accepted update is not listed')
      })
    }
    await t.test('delete', async () => {
      assert.ok(fileBytes(s.w) > CREATE_BOUND_BYTES, 'harness: the store is not above 90%')
      const bytesBefore = fileBytes(s.w)
      accepted(await s.w.tool(RFIX.tool.delete, { id: s.fill.id }), 'a delete above 90%')
      assert.equal(await taskOf(), undefined, 'the deleted reminder is still listed')
      assert.ok(fileBytes(s.w) < bytesBefore, 'the store did not shrink')
    })
  })

  // ================================================================== a store truly at 100%
  test(name('RFIX2-FULL-ST-01', 'missed one-shot at 100%', 'a one-shot missed while down in a store ' + FULL.slackBytes + ' byte under the limit → not dropped: still listed until delivered; after a delete (accepted at 100%) it is delivered once and removed'), T, async (t) => {
    const title = 'fbtest-rfix2-due-full'
    const marker = RFIX.markerOf(title)
    let fill
    const { root } = await storeAt(t, (file) => {
      // The stored file, edited as DSH being down past the one-shot's time: its times move into the
      // past (same widths), and the fill prompt pads the file to one byte under the limit.
      const text = fs.readFileSync(file, 'utf8')
      const store = JSON.parse(text)
      const trailer = text.slice(JSON.stringify(store).length)
      assert.match(trailer, FULL.trailer, 'harness: the store file is not compact JSON')
      const due = store.tasks.find((e) => e.record.title === title)
      const padded = store.tasks.find((e) => e.record.id === fill.id)
      const scheduled = Date.now() - FULL.missedAgoMs
      const created = new Date(scheduled - RFIX.laterSeconds * SIZE.msPerSecond).toISOString()
      Object.assign(due, { createdAt: created, updatedAt: created })
      due.record.scheduledAt = new Date(scheduled).toISOString()
      const target = MAX - FULL.slackBytes
      padded.record.prompt += SIZE.fillChar.repeat(target - Buffer.byteLength(JSON.stringify(store) + trailer))
      const body = JSON.stringify(store) + trailer
      assert.equal(Buffer.byteLength(body), target, 'harness: the padded store is not one byte under the limit')
      fs.writeFileSync(file, body)
    }, async (first) => {
      accepted(await first.tool(RFIX.tool.create, { title, prompt: marker, after_seconds: RFIX.laterSeconds }), 'harness: the due create')
      fill = await createFill(first, SIZE.seedPromptBytes)
      accepted(fill.r, 'harness: the fill create')
    })
    const w = await reopen(t, root)
    await w.activate()
    await sleep(INPROC.wait.quietMs * 4)
    if ((await w.admissions(marker)).length === 0) {
      assert.ok((await listedTitles(w)).includes(title), 'the occurrence that could not be recorded was dropped')
      accepted(await w.tool(RFIX.tool.delete, { id: fill.id }), 'a delete in a store at 100%')
      await w.nextModel()
    }
    assert.ok(await eventually(async () => (await w.admissions(marker)).length >= 1, FULL.retryMs), 'the occurrence was not retried after the store had space')
    await sleep(INPROC.wait.quietMs * 2)
    assert.equal((await w.admissions(marker)).length, 1, 'admissions')
    assert.ok(await eventually(async () => !(await listedTitles(w)).includes(title)), 'the delivered one-shot was not removed')
  })
}
