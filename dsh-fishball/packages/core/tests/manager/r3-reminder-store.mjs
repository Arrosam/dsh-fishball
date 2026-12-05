/**
 * R3-CORE (defect #4): the reminder store (`<profile home>/fishball/reminders.json`, STORE.maxBytes
 * = 4,194,304 bytes) is read with a bound: a store of exactly maxBytes bytes loads; one byte more,
 * or an endless file, makes the schedule tools answer `schedule-unavailable` without reading it
 * whole, and the file is never overwritten; a missing file is an empty store.
 *
 * Technique: boundary values on the file's size in bytes (maxBytes / maxBytes + 1, each with
 * multibyte UTF-8 content, so its character count is below its byte count), plus the partitions
 * endless and missing. The endless store is a FIFO a writer feeds with zero bytes until the reader
 * stops (capped at ENDLESS.capBytes, so an unbounded reader still ends): how many bytes the reader
 * took is the oracle of "never read whole". Level: in-process DSH with core's reminders
 * (inproc.mjs), driven through the manager's schedule tools as RFIX-F07 does. Oracles: the tools'
 * answers and the store file's bytes (or link) afterwards.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { INPROC, openInproc } from './inproc.mjs'
import { RFIX, T, codeOf, listOf } from './rfix.mjs'

const ID = 'R3-CORE-REM-STORE-BVA-01'
const MAX = INPROC.store.maxBytes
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

/** A root whose store holds one reminder titled TITLE, padded with whitespace to `bytes` bytes. */
async function storeOf(t, bytes) {
  const w = await openInproc(t, { reminders: true })
  const created = await w.tool(RFIX.tool.create, { title: TITLE, prompt: 'p', after_seconds: 3600 })
  assert.equal(codeOf(created), undefined, 'harness: create refused ' + created.text.slice(0, 200))
  await w.close()
  const text = fs.readFileSync(w.storeFile(), 'utf8').trimEnd()
  const padded = Buffer.from(text + ' '.repeat(bytes - Buffer.byteLength(text, 'utf8')), 'utf8')
  assert.equal(padded.length, bytes, 'harness: the padded store is not ' + bytes + ' bytes')
  assert.ok(padded.toString('utf8').length < bytes, 'harness: the store has no multibyte content')
  fs.writeFileSync(w.storeFile(), padded)
  return { root: w.root, file: w.storeFile(), body: padded }
}

/** Every schedule tool's error code, in the order list, create, update, delete. */
async function codesOf(w) {
  const results = [
    await w.tool(RFIX.tool.list, {}),
    await w.tool(RFIX.tool.create, { title: 'fbtest-r3-new', prompt: 'p', after_seconds: 3600 }),
    await w.tool(RFIX.tool.update, { id: 'fbtest-none', title: 'x' }),
    await w.tool(RFIX.tool.delete, { id: 'fbtest-none' }),
  ]
  return results.map(codeOf)
}
const UNAVAILABLE = Object.freeze([RFIX.unavailable, RFIX.unavailable, RFIX.unavailable, RFIX.unavailable])

export function registerR3ReminderStoreCases() {
  caseTest(ID, '1 exactly maxBytes', `a store of exactly ${MAX} bytes (multibyte content, whitespace padding) loads: its reminder is listed`, T, async (t) => {
    const { root, file, body } = await storeOf(t, MAX)
    const w = await openInproc(t, { root, reminders: true })
    const listed = await w.tool(RFIX.tool.list, {})
    assert.equal(codeOf(listed), undefined, listed.text.slice(0, 200))
    assert.deepEqual(listOf(listed).map((e) => e.title), [TITLE])
    assert.ok(fs.readFileSync(file).equals(body), 'listing changed the store')
  })

  caseTest(ID, '2 maxBytes + 1', `a store of ${MAX + 1} bytes (fewer characters than ${MAX}) → every schedule tool answers ${RFIX.unavailable}; the file is never overwritten`, T, async (t) => {
    const { root, file, body } = await storeOf(t, MAX + 1)
    const w = await openInproc(t, { root, reminders: true })
    assert.deepEqual(await codesOf(w), UNAVAILABLE)
    assert.ok(fs.readFileSync(file).equals(body), 'the oversized store was overwritten')
  })

  caseTest(ID, '3 endless', `a store that never ends (a FIFO fed until its reader stops) → every schedule tool answers ${RFIX.unavailable}; at most ${MAX} + 1 bytes are taken; the FIFO is kept`, { timeout: ENDLESS.timeoutMs }, async (t) => {
    const made = await openInproc(t, { reminders: true })
    await made.close()
    const file = made.storeFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    execFileSync('mkfifo', [file])
    const fed = feed(file)
    const w = await openInproc(t, { root: made.root, reminders: true })
    assert.deepEqual(await codesOf(w), UNAVAILABLE)
    const taken = await fed
    assert.ok(taken <= MAX + 1 + ENDLESS.slackBytes, `the reader took ${taken} bytes of an endless store (bound ${MAX + 1})`)
    assert.ok(fs.lstatSync(file).isFIFO(), 'the endless store was replaced')
  })

  caseTest(ID, '4 missing', 'no store file → an empty store: list answers no reminders', T, async (t) => {
    const w = await openInproc(t, { reminders: true })
    assert.equal(fs.existsSync(w.storeFile()), false, 'harness: a store exists before the first change')
    const listed = await w.tool(RFIX.tool.list, {})
    assert.equal(codeOf(listed), undefined, listed.text.slice(0, 200))
    assert.deepEqual(listOf(listed), [])
  })
}