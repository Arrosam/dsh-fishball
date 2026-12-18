/**
 * S06 review follow-up: main's durable record (<home>/fishball/chat.json) as Clear's only proof of main ids. Black-box
 * rows from the requirements, in the in-process DSH of ./inproc.mjs with dsh-workspace's registry faked
 * (./clear-session.mjs fakeRegistry). The retry list's field name (`retiring`, an array of ids) is used only to build
 * input fixtures; every oracle is observable behaviour: which id main resumes or creates and which ids Clear archives.
 * - EP: malformed retry lists (not an array; non-strings, "", the main id itself, duplicates) lose only the bad entries;
 * - BVA: a record of limit-1 and limit characters (trailing newline included) is read, limit+1 is no record;
 * - retained retries past the limit drop the oldest, keep sessionId and stay readable after a restart;
 * - a crash after the clear's record write and before its archive: the next clear after restart archives that old main.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { T, name } from './inproc.mjs'
import { CLEAR, activated, clearWorld, idOf, recordPath, recordText, recordedId } from './clear-session.mjs'

const R = Object.freeze({
  /** Requirement: the record size limit, in characters, trailing newline included. */
  limitChars: 4096,
  retiring: 'retiring',
  newline: '\n',
  pad: ' ',
  earlier: Object.freeze(['session-fishball-fbtest-rec-earlier-1', 'session-fishball-fbtest-rec-earlier-2']),
  /** Members of the workspace over main's folder that are not main's (task and unknown ids): never archived. */
  members: Object.freeze(['session-fishball-task-fbtest-rec-a', 'session-fishball-task-fbtest-rec-b', 'fbtest-rec-unknown']),
  /** Clears with failing archives after a nearly full record: each adds a main id the record cannot hold. */
  overflowClears: 3,
  fillPrefix: 'session-fishball-fbtest-rec-fill-',
  cutPrefix: 'cut-',
  homeDirs: Object.freeze(['fishball', 'sessions']),
})
const [E1, E2] = R.earlier
const sorted = (ids) => [...ids].sort()
const archivedIds = (fake, from = 0) => fake.archived().slice(from).map((a) => a.id)

/** A record text of `chars` characters (padding is JSON whitespace before the closing brace). */
function recordOfLength(record, chars) {
  const body = JSON.stringify(record)
  const text = body.slice(0, -1) + R.pad.repeat(chars - body.length - R.newline.length) + body.slice(-1) + R.newline
  assert.equal(text.length, chars, 'harness: fixture length')
  return text
}

/**
 * A world restarted over `owner`'s home: it closes in `owner`'s teardown, before that home is removed (a later
 * world's own teardown could run after the removal).
 */
async function reopen(t, owner, registryOptions = {}, root = owner.root) {
  const world = await clearWorld(t, { members: [...R.members], ...registryOptions }, { root })
  owner.defer(() => world.w.close())
  return world
}
/** Main M is made and closed, chat.json is replaced by `textOf(M)`, and a fresh world starts over the same home. */
async function restartWithRecord(t, textOf, registryOptions = {}) {
  const { w: first } = await clearWorld(t)
  const { oldId: mainId } = await activated(first)
  await first.close()
  fs.writeFileSync(recordPath(first.root), textOf(mainId))
  const { w, fake } = await reopen(t, first, registryOptions)
  return { w, fake, mainId, owner: first }
}
/** Main resumed the recorded id (no create under it). */
async function assertResumed(w, mainId) {
  assert.equal(idOf(await w.manager.activate()), mainId, 'main is not the recorded id')
  assert.equal(w.calls.create.includes(mainId), false, 'the recorded main was created instead of resumed')
}
/** One clear: it switches to a new id named by the record; answers that id and the ids it archived. */
async function clearOnce(w, fake, oldId) {
  const from = fake.archived().length
  const newId = idOf(await w.manager.clear())
  assert.equal(typeof newId, 'string', 'clear did not resolve to a session')
  assert.notEqual(newId, oldId, 'the main id did not change')
  assert.equal(await recordedId(w.root), newId, 'chat.json sessionId')
  const archived = archivedIds(fake, from)
  assert.equal(new Set(archived).size, archived.length, 'an id was archived twice by one clear: ' + JSON.stringify(archived))
  assert.equal(archived.includes(newId), false, 'the new main was archived')
  return { newId, archived }
}

// ================================================================== EP: malformed retry lists
const malformed = [
  ['not an array: string', () => E1, []],
  ['not an array: object', () => ({ 0: E1 }), []],
  ['not an array: number', () => 7, []],
  ['not an array: null', () => null, []],
  ['non-string entries', () => [1, null, {}, [E2], true, E1], [E1]],
  ['empty string', () => ['', E1], [E1]],
  ['the main id itself', (main) => [main, E1], [E1]],
  ['duplicates', () => [E1, E2, E1, E2], [E1, E2]],
  ['all at once', (main) => [E1, '', main, 3, E1, null, E2, main], [E1, E2]],
  ['well-formed', () => [E1, E2], [E1, E2]],
]
for (const [label, listOf, earlier] of malformed) {
  test(name('S06-REC-EP', label, 'retry list ' + label + ': main resumes the recorded id; the next clear archives the old main' + (earlier.length ? ' and ' + earlier.length + ' well-formed earlier id(s)' : '') + ', each once, and nothing else'), T, async (t) => {
    const { w, fake, mainId } = await restartWithRecord(t, (main) => JSON.stringify({ sessionId: main, [R.retiring]: listOf(main) }) + R.newline)
    await assertResumed(w, mainId)
    const { archived } = await clearOnce(w, fake, mainId)
    assert.deepEqual(sorted(archived), sorted([mainId, ...earlier]), 'archive targets')
  })
}

// ================================================================== BVA: the record size limit
for (const delta of [-1, 0, 1]) {
  const chars = R.limitChars + delta
  const read = delta <= 0
  test(name('S06-REC-BVA', String(chars), 'a record of ' + chars + ' characters is ' + (read ? 'read: main resumes it and the next clear archives its main and its retry' : 'ignored as no record: a fresh main opens and the next clear archives only that fresh main')), T, async (t) => {
    const { w, fake, mainId } = await restartWithRecord(t, (main) => recordOfLength({ sessionId: main, [R.retiring]: [E1] }, chars))
    if (read) {
      await assertResumed(w, mainId)
      const { archived } = await clearOnce(w, fake, mainId)
      assert.deepEqual(sorted(archived), sorted([mainId, E1]), 'archive targets')
      return
    }
    const fresh = idOf(await w.manager.activate())
    assert.notEqual(fresh, mainId, 'an over-limit record was read')
    assert.ok(w.calls.create.includes(fresh), 'no fresh main was created')
    const { archived } = await clearOnce(w, fake, fresh)
    assert.deepEqual(archived, [fresh], 'archive targets')
  })
}

test(name('S06-REC-ST', 'overflow', 'a record within the limit whose retry list is nearly full, then archives keep failing over ' + R.overflowClears + ' clears: every written record stays within the limit and names the current main; after a restart main resumes it and the next clear retries every main id of those clears but drops earlier listed ids, nothing else'), T, async (t) => {
  const fill = []
  const { w, fake, mainId, owner } = await restartWithRecord(t, (main) => {
    for (let i = 0; JSON.stringify({ sessionId: main, [R.retiring]: [...fill, R.fillPrefix + i] }).length + R.newline.length <= R.limitChars; i++) fill.push(R.fillPrefix + i)
    return JSON.stringify({ sessionId: main, [R.retiring]: fill }) + R.newline
  }, { archiveFails: () => CLEAR.otherFailure })
  await assertResumed(w, mainId)
  const mains = [mainId]
  for (let i = 0; i < R.overflowClears; i++) {
    const { newId, archived } = await clearOnce(w, fake, mains.at(-1))
    assert.deepEqual(archived.filter((id) => !mains.includes(id) && !fill.includes(id)), [], 'clear ' + (i + 1) + ' archived a non-main id')
    const text = await recordText(w.root)
    assert.ok(text.length <= R.limitChars, 'clear ' + (i + 1) + ' wrote a record of ' + text.length + ' characters')
    assert.equal(JSON.parse(text).sessionId, newId, 'clear ' + (i + 1) + ' record sessionId')
    mains.push(newId)
  }
  await w.close()
  const { w: second, fake: secondFake } = await reopen(t, owner)
  const current = mains.at(-1)
  await assertResumed(second, current)
  const { archived } = await clearOnce(second, secondFake, current)
  assert.deepEqual(mains.filter((id) => !archived.includes(id)), [], 'a main id newer than every listed one was dropped')
  assert.deepEqual(archived.filter((id) => !mains.includes(id) && !fill.includes(id)), [], 'a non-main id was archived')
  assert.ok(fill.some((id) => !archived.includes(id)), 'no earlier listed id was dropped although the record overflowed')
})

// ================================================================== crash between the record write and the archive
test(name('S06-REC-ST', 'crash before archive', 'a home cut after the clear wrote the new id and before its archive ran: after restart main is the new id and the next clear archives the old main and that main, never the workspace\'s other members'), T, async (t) => {
  const { w, fake } = await clearWorld(t, { members: [...R.members] })
  const { oldId } = await activated(w)
  const cut = { root: undefined, recorded: undefined }
  const archive = fake.registry.archiveSession
  fake.registry.archiveSession = async (id, options) => {
    if (cut.root === undefined) {
      cut.root = fs.mkdtempSync(path.join(w.root, R.cutPrefix))
      for (const dir of R.homeDirs) if (fs.existsSync(path.join(w.root, dir))) fs.cpSync(path.join(w.root, dir), path.join(cut.root, dir), { recursive: true })
      cut.recorded = await recordedId(cut.root)
    }
    return archive(id, options)
  }
  const { newId } = await clearOnce(w, fake, oldId)
  assert.ok(cut.root, 'harness: the clear archived nothing, so no cut was taken')
  assert.equal(cut.recorded, newId, 'harness: the cut does not hold the new record')
  await w.close()
  const { w: second, fake: secondFake } = await reopen(t, w, {}, cut.root)
  assert.equal(idOf(await second.manager.activate()), newId, 'after the cut main is not the recorded new id')
  const { archived } = await clearOnce(second, secondFake, newId)
  assert.deepEqual(sorted(archived), sorted([oldId, newId]), 'archive targets after the cut')
})