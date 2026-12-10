/**
 * HT-JNL: the rotation journal, the generation folders and the manager pointer (block B4,
 * src/history/journal.js; ARCHITECTURE.md §2.1, §2.3, §2.5, §5.1 row HT-JNL; §2.10 v3: the 11 states, the
 * pointer written only through durable swap with the expected pointer (I2), repairPointer, no removeBackup (I1)). Black box: imported with
 * fishball-test-helpers/bind, driven through its exports over real temp folders; the durable-files
 * dependency is either the real one over a spy fs port (fsync order) or a spy around writeJson.
 *
 * Techniques: ST (legalTransition for every state × every state, expected values computed from the
 * restatement below, not from HISTORY.transitions; the same matrix through writeJournal), BVA (pointer
 * 4096 / 4097 characters, generation 0 / 1 / -1 / 1.5, generation folder names), DT (pointer reads and
 * writes per content, nextGeneration per folders × pointer, immutable journal fields), EP (fail-closed
 * journal, manifest and seqmap reads, paths).
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { REQ as DUR, assertDurableOrder, assertSwapOrder, contentOf, exists, historyModule, modeOf, rejectsHistory, spyFs, tempCase } from './b4-durable.mjs'

/** §2.3 and the B4 interface spec, restated; never read from the implementation. */
const REQ = Object.freeze({
  /** The success path in order (§2.10 "States"). */
  success: Object.freeze(['pending', 'planned', 'archived', 'archive-verified', 'fenced', 'successor-staged',
    'published', 'done']),
  /** No transition entry; nothing leaves rolled-back or paused, not even a same-state update. */
  terminal: Object.freeze(['done', 'rolled-back', 'paused']),
  rolledBack: 'rolled-back',
  paused: 'paused',
  /** done alone keeps two edges: to rolled-back (I5 pointer moved back, I6 flip back) and to paused (I6). */
  done: 'done',
  /** Every state pending … published may end rolled-back or paused (the fence's archive-verified too). */
  /** §2.5: pending … archive-verified retry from planned. */
  reuseArchives: Object.freeze(['pending', 'planned', 'archived', 'archive-verified']),
  retryState: 'planned',
  firstState: 'pending',
  /** v2's withdrawn states are unknown now. */
  unknownStates: Object.freeze(['idle', 'cleaned', 'complete', 'retired', 'rebound', 'reopened', '']),
  firstGeneration: 0,
  pointerMaxChars: 4096,
  /** A pointer with a usable sessionId but an invalid generation or manifest fails closed with this reason (owner 2026-12-06). */
  pointerFields: 'pointer-fields',
  layout: Object.freeze({ history: 'history', journal: 'journal.json', manifest: 'manifest.json', seqMap: 'seqmap.json', separator: '/' }),
  fishball: 'fishball',
  pointerFile: 'chat.json',
  prevSuffix: '.prev',
  pointerMoved: 'pointer-moved',
})
const ALL_STATES = Object.freeze([...REQ.success, ...REQ.terminal.filter((s) => !REQ.success.includes(s))])
const STEPPING = Object.freeze(REQ.success.filter((s) => !REQ.terminal.includes(s)))
const nextOf = (state) => REQ.success[REQ.success.indexOf(state) + 1]
const FAILURE_EDGES = Object.freeze([REQ.rolledBack, REQ.paused])
/** The oracle: a stepping state → itself, next, a failure edge or the recovery retry; done → a failure edge only; nothing
 * from rolled-back, paused or an unknown state. */
const legal = (from, to) => {
  if (!ALL_STATES.includes(to)) return false
  if (from === REQ.done) return FAILURE_EDGES.includes(to)
  return STEPPING.includes(from) &&
    (from === to || to === nextOf(from) || FAILURE_EDGES.includes(to) || (REQ.reuseArchives.includes(from) && to === REQ.retryState))
}

// Fixtures (shaped by §2.1).
const NOW = 1765000000000
const STORED_AT = 1
const JOURNAL = Object.freeze({
  version: 1, generation: 1, state: REQ.firstState, sourceSessionId: 'src-1', trigger: Object.freeze({ compactionId: 'cmp-1', endSeq: 100 }), archives: [], updatedAt: STORED_AT,
})
const MANIFEST = Object.freeze({
  generation: 1, previous: 'src-1', current: 'succ-1', frozenHead: 120,
  archives: [{ sessionId: 'arc-1', digest: 'sha-arc-1', messages: 12 }], seqMap: REQ.layout.seqMap,
  coverage: { sources: [{ sessionId: 'src-1', fromSeq: 0, toSeq: 40 }], lastCompactionId: 'cmp-1' }, createdAt: NOW,
})
const SEQMAP = Object.freeze({ seqs: [{ successorSeq: 0, source: { sessionId: 'src-1', seq: 41 } }], turns: [{ sourceTurn: 7, successorTurn: 1 }] })
const MANAGER = 'session-fishball-manager-1'
const NEW_POINTER = Object.freeze({ sessionId: 'succ-1', generation: 1, manifest: 'history/1/manifest.json' })
const show = (value) => value === undefined ? 'undefined' : JSON.stringify(value)
const raw = (value) => JSON.stringify(value) + DUR.newline
/** A pointer whose JSON.stringify is exactly length characters. */
const pointerOfLength = (length) => ({ sessionId: 'x'.repeat(length - JSON.stringify({ sessionId: '' }).length) })

export function registerJournalCases() {
  const journal = () => historyModule('journal')
  /** A store over <root>/fishball with now() = NOW; files: the real durable files unless given. */
  const storeIn = async (root, files) => {
    const { createJournalStore } = await journal()
    const directory = path.join(root, REQ.fishball)
    const pointerFile = path.join(directory, REQ.pointerFile)
    const store = createJournalStore({ directory, pointerFile, now: () => NOW, ...(files ? { files } : {}) })
    return { store, directory, pointerFile }
  }
  const writeRaw = async (file, text) => {
    await fsp.mkdir(path.dirname(file), { recursive: true })
    await fsp.writeFile(file, text)
  }
  const seedJournal = (store, journalValue) => writeRaw(store.paths(journalValue.generation).journal, raw(journalValue))

  // ============================================================== legalTransition (ST: every state × every state)
  for (const from of [...ALL_STATES, ...REQ.unknownStates, undefined]) {
    const allowed = ALL_STATES.filter((to) => legal(from, to))
    caseTest('HT-JNL-ST-01', show(from), 'legalTransition(' + show(from) + ', ·) is true exactly for [' + allowed.join(', ') + ']', async () => {
      const { legalTransition } = await journal()
      const wrong = [...ALL_STATES, ...REQ.unknownStates].filter((to) => legalTransition(from, to) !== legal(from, to))
      assert.deepEqual(wrong.map((to) => from + ' → ' + to + ' expected ' + legal(from, to)), [])
    })
  }

  // ============================================================== generationOf (BVA)
  for (const [row, pointer, generation] of [
    ['old {sessionId}', { sessionId: MANAGER }, REQ.firstGeneration], ['generation 0', { sessionId: MANAGER, generation: 0 }, 0],
    ['generation 1', NEW_POINTER, 1], ['generation 12', { sessionId: MANAGER, generation: 12 }, 12],
  ]) {
    caseTest('HT-JNL-BVA-01', row, 'generationOf(' + show(pointer) + ') is ' + generation, async () => {
      assert.equal((await journal()).generationOf(pointer), generation)
    })
  }

  // ============================================================== createJournalStore, paths (EP)
  for (const [row, args] of [
    ['relative directory', (abs) => ({ directory: REQ.fishball, pointerFile: abs })],
    ['relative pointerFile', (abs) => ({ directory: abs, pointerFile: REQ.pointerFile })],
    ['missing directory', (abs) => ({ pointerFile: abs })],
    ['missing pointerFile', (abs) => ({ directory: abs })],
  ]) {
    tempCase('HT-JNL-EP-01', row, 'createJournalStore with a ' + row + ' throws a TypeError', async (root) => {
      const { createJournalStore } = await journal()
      assert.throws(() => createJournalStore(args(root)), TypeError)
    })
  }
  for (const g of [0, 1, 12]) {
    tempCase('HT-JNL-EP-02', 'generation ' + g, 'paths(' + g + ') (folder, journal, manifest, seqMap) and manifestRef(' + g + ') name <directory>/history/' + g + '/…; the store is frozen', async (root) => {
      const { store, directory } = await storeIn(root)
      const folder = path.join(directory, REQ.layout.history, String(g))
      assert.ok(Object.isFrozen(store))
      // No backup is written any more (owner decision after review 4), so a backup path is not part of the contract.
      const { folder: at, journal, manifest, seqMap } = store.paths(g)
      assert.deepEqual({ folder: at, journal, manifest, seqMap }, {
        folder, journal: path.join(folder, REQ.layout.journal), manifest: path.join(folder, REQ.layout.manifest),
        seqMap: path.join(folder, REQ.layout.seqMap),
      })
      assert.equal(store.manifestRef(g), [REQ.layout.history, g, REQ.layout.manifest].join(REQ.layout.separator))
    })
  }

  // ============================================================== readPointer (DT, BVA)
  const tooLong = pointerOfLength(REQ.pointerMaxChars)
  const POINTER_READS = [
    // [row, raw text (undefined: absent), {value} | {reason}]
    ['absent', undefined, { value: undefined }],
    ['old {sessionId} (generation 0, no generation field)', raw({ sessionId: MANAGER }), { value: { sessionId: MANAGER } }],
    ['new pointer', raw(NEW_POINTER), { value: NEW_POINTER }],
    ['generation 0', raw({ sessionId: MANAGER, generation: 0 }), { value: { sessionId: MANAGER, generation: 0 } }],
    ['exactly 4096 characters', raw(pointerOfLength(REQ.pointerMaxChars - DUR.newline.length)), { value: pointerOfLength(REQ.pointerMaxChars - DUR.newline.length) }],
    ['4097 characters', raw(tooLong), { reason: DUR.durable.read.tooLarge }],
    ['empty file', '', { reason: DUR.durable.read.notJson }],
    ['truncated', raw(NEW_POINTER).slice(0, 20), { reason: DUR.durable.read.notJson }],
    ['not JSON', 'sessionId=' + MANAGER, { reason: DUR.durable.read.notJson }],
    // No usable sessionId → shape, whatever the other fields hold.
    ['array', raw([MANAGER]), { reason: DUR.durable.read.shape }],
    ['null', raw(null), { reason: DUR.durable.read.shape }],
    ['string', raw(MANAGER), { reason: DUR.durable.read.shape }],
    ['missing sessionId', raw({ generation: 1 }), { reason: DUR.durable.read.shape }],
    ['empty sessionId', raw({ sessionId: '' }), { reason: DUR.durable.read.shape }],
    ['numeric sessionId', raw({ sessionId: 7 }), { reason: DUR.durable.read.shape }],
    ['empty sessionId, generation -1', raw({ sessionId: '', generation: -1 }), { reason: DUR.durable.read.shape }],
    // A usable sessionId with an invalid generation or manifest → pointer-fields.
    ['generation -1', raw({ sessionId: MANAGER, generation: -1 }), { reason: REQ.pointerFields }],
    ['generation 1.5', raw({ sessionId: MANAGER, generation: 1.5 }), { reason: REQ.pointerFields }],
    ['generation "1"', raw({ sessionId: MANAGER, generation: '1' }), { reason: REQ.pointerFields }],
    ['empty manifest', raw({ ...NEW_POINTER, manifest: '' }), { reason: REQ.pointerFields }],
  ]
  for (const [row, text, expected] of POINTER_READS) {
    tempCase('HT-JNL-DT-01', row, 'readPointer of ' + row + ' answers ' + (expected.reason ? 'history-corrupt, reason ' + expected.reason : show(expected.value)), async (root) => {
      const { store, pointerFile } = await storeIn(root)
      if (text !== undefined) await writeRaw(pointerFile, text)
      if (expected.reason) return void await rejectsHistory(store.readPointer(), DUR.code.corrupt, expected.reason)
      const pointer = await store.readPointer()
      assert.deepEqual(pointer === undefined ? pointer : { ...pointer }, expected.value)
      if (pointer) assert.equal((await journal()).generationOf(pointer), expected.value.generation ?? REQ.firstGeneration)
    })
  }

  // ============================================================== writePointer (DT, BVA)
  for (const [row, pointer] of [['old {sessionId}', { sessionId: MANAGER }], ['new pointer', NEW_POINTER],
    ['4096-character file', pointerOfLength(REQ.pointerMaxChars - DUR.newline.length)]]) {
    tempCase('HT-JNL-DT-02', row, 'writePointer(' + row + ', no expected pointer) over no pointer writes JSON+newline (0o600, folder 0o700), answers it, reads back, and an older core reads its sessionId', async (root) => {
      const { store, pointerFile } = await storeIn(root)
      assert.deepEqual({ ...await store.writePointer(pointer, undefined) }, pointer)
      const text = await contentOf(pointerFile)
      assert.equal(text, raw(pointer))
      assert.equal(JSON.parse(text).sessionId, pointer.sessionId, 'an older core reads JSON.parse(file).sessionId')
      assert.equal(await modeOf(pointerFile), DUR.durable.fileMode)
      assert.equal(await modeOf(path.dirname(pointerFile)), DUR.durable.directoryMode)
      assert.deepEqual({ ...await store.readPointer() }, pointer)
    })
  }
  for (const [row, pointer] of [
    ['empty object', {}], ['empty sessionId', { sessionId: '' }], ['generation -1', { sessionId: MANAGER, generation: -1 }],
    ['generation 1.5', { sessionId: MANAGER, generation: 1.5 }], ['empty manifest', { ...NEW_POINTER, manifest: '' }],
    ['serialization of 4097 characters', pointerOfLength(REQ.pointerMaxChars + 1)],
  ]) {
    tempCase('HT-JNL-DT-03', row, 'writePointer(' + row + ') throws history-publish-failed and keeps the stored pointer', async (root) => {
      const { store, pointerFile } = await storeIn(root)
      await writeRaw(pointerFile, raw({ sessionId: MANAGER }))
      await rejectsHistory(store.writePointer(pointer, { sessionId: MANAGER }), DUR.code.publishFailed)
      assert.equal(await contentOf(pointerFile), raw({ sessionId: MANAGER }))
    })
  }
  // The compare-and-swap (§2.10 I2): stored pointer × expected pointer.
  for (const [row, stored, expected, ok] of [
    ['expected = stored', { sessionId: MANAGER }, { sessionId: MANAGER }, true],
    ['expected none, no pointer', undefined, undefined, true],
    ['expected differs from stored', { sessionId: 'other-1' }, { sessionId: MANAGER }, false],
    ['expected none, a pointer exists', { sessionId: 'other-1' }, undefined, false],
  ]) {
    tempCase('HT-JNL-DT-07', row, 'writePointer(new, expected) with ' + row + (ok ? ' switches: the new pointer stored' + (stored ? ', the replaced one in chat.json.prev' : '') : ' fails history-publish-failed / pointer-moved, the stored pointer kept'), async (root) => {
      const { store, pointerFile } = await storeIn(root)
      if (stored) await writeRaw(pointerFile, raw(stored))
      if (!ok) {
        await rejectsHistory(store.writePointer(NEW_POINTER, expected), DUR.code.publishFailed, REQ.pointerMoved)
        return void assert.equal(await contentOf(pointerFile), raw(stored))
      }
      assert.deepEqual({ ...await store.writePointer(NEW_POINTER, expected) }, NEW_POINTER)
      assert.equal(await contentOf(pointerFile), raw(NEW_POINTER))
      if (stored) assert.deepEqual(JSON.parse(await contentOf(pointerFile + REQ.prevSuffix)), stored)
    })
  }
  tempCase('HT-JNL-DT-07', 'check rejects', 'writePointer(new, expected, check) whose check rejects: the same error, the stored pointer kept', async (root) => {
    const { store, pointerFile } = await storeIn(root)
    await writeRaw(pointerFile, raw({ sessionId: MANAGER }))
    const refused = new Error('check refused (HT-JNL)')
    await assert.rejects(store.writePointer(NEW_POINTER, { sessionId: MANAGER }, () => { throw refused }), (error) => error === refused)
    assert.equal(await contentOf(pointerFile), raw({ sessionId: MANAGER }))
  })

  // ============================================================== repairPointer (DT: chat.json × chat.json.prev; §2.10 I2)
  for (const [row, current, prev, after] of [
    ['only chat.json.prev (a crash between the aside rename and the link)', undefined, { sessionId: MANAGER }, { sessionId: MANAGER }],
    ['both present', NEW_POINTER, { sessionId: MANAGER }, NEW_POINTER],
    ['only chat.json', NEW_POINTER, undefined, NEW_POINTER],
    ['neither', undefined, undefined, undefined],
  ]) {
    tempCase('HT-JNL-DT-08', row, 'repairPointer() with ' + row + ': chat.json then holds ' + show(after) + (prev ? ' and chat.json.prev is kept' : ''), async (root) => {
      const { store, pointerFile } = await storeIn(root)
      if (current) await writeRaw(pointerFile, raw(current))
      if (prev) await writeRaw(pointerFile + REQ.prevSuffix, raw(prev))
      await store.repairPointer()
      assert.equal(await contentOf(pointerFile), after === undefined ? undefined : raw(after))
      if (prev) assert.equal(await contentOf(pointerFile + REQ.prevSuffix), raw(prev), 'chat.json.prev changed or removed')
    })
  }
  tempCase('HT-JNL-BVA-02', '4096-character serialization', 'writePointer of a pointer whose JSON is 4096 characters either refuses it (history-publish-failed) or writes a file readPointer reads back — never an unreadable pointer', async (root) => {
    const { store } = await storeIn(root)
    const pointer = pointerOfLength(REQ.pointerMaxChars)
    let written = true
    await store.writePointer(pointer, undefined).catch((error) => { written = false; assert.equal(error.code, DUR.code.publishFailed, error.message) })
    if (written) assert.deepEqual({ ...await store.readPointer() }, pointer)
  })

  // ============================================================== readJournal: fail closed (EP)
  tempCase('HT-JNL-EP-03', 'absent', 'readJournal of a generation without journal.json answers undefined', async (root) => {
    const { store } = await storeIn(root)
    assert.equal(await store.readJournal(1), undefined)
  })
  for (const [row, text] of [
    ['empty file', ''], ['truncated', raw(JOURNAL).slice(0, raw(JOURNAL).length >> 1)], ['not JSON', 'state=pending'],
    ['empty object', raw({})], ['version 2', raw({ ...JOURNAL, version: 2 })], ['withdrawn state cleaned', raw({ ...JOURNAL, state: 'cleaned' })],
    ['array', raw([JOURNAL])],
  ]) {
    tempCase('HT-JNL-EP-04', row, 'readJournal of a ' + row + ' journal throws history-corrupt (fails closed, never undefined)', async (root) => {
      const { store } = await storeIn(root)
      await writeRaw(store.paths(JOURNAL.generation).journal, text)
      await rejectsHistory(store.readJournal(JOURNAL.generation), DUR.code.corrupt)
    })
  }

  // ============================================================== writeJournal (EP, ST, DT)
  tempCase('HT-JNL-EP-05', 'first write', 'writeJournal of a first pending journal writes it with updatedAt = now() and answers it; readJournal reads it back', async (root) => {
    const { store } = await storeIn(root)
    const expected = { ...JOURNAL, updatedAt: NOW }
    assert.deepEqual(JSON.parse(JSON.stringify(await store.writeJournal({ ...JOURNAL }))), expected)
    assert.deepEqual(JSON.parse(await contentOf(store.paths(JOURNAL.generation).journal)), expected)
    assert.deepEqual(JSON.parse(JSON.stringify(await store.readJournal(JOURNAL.generation))), expected)
  })
  tempCase('HT-JNL-ST-02', 'first write not pending', 'writeJournal with no stored journal refuses every state but pending (history-corrupt, reason transition) and writes nothing', async (root) => {
    const { store } = await storeIn(root)
    for (const state of ALL_STATES.filter((s) => s !== REQ.firstState)) {
      await rejectsHistory(store.writeJournal({ ...JOURNAL, state }), DUR.code.corrupt, DUR.reason.transition)
      assert.equal(await exists(store.paths(JOURNAL.generation).journal), false, state + ' was written')
    }
  })
  tempCase('HT-JNL-EP-06', 'invalid journal', 'writeJournal of a journal failing JournalSchema throws history-corrupt and writes nothing', async (root) => {
    const { store } = await storeIn(root)
    await rejectsHistory(store.writeJournal({ ...JOURNAL, sourceSessionId: '' }), DUR.code.corrupt)
    assert.equal(await exists(store.paths(JOURNAL.generation).journal), false)
  })
  for (const from of ALL_STATES) {
    tempCase('HT-JNL-ST-03', from, 'writeJournal over a stored ' + from + ' journal accepts exactly the legal next states and leaves the file unchanged on refusal', async (root) => {
      const { store } = await storeIn(root)
      const stored = { ...JOURNAL, state: from }
      const file = store.paths(JOURNAL.generation).journal
      const wrong = []
      for (const to of ALL_STATES) {
        await seedJournal(store, stored)
        const accepted = await store.writeJournal({ ...JOURNAL, state: to }).then(() => true, (error) => {
          if (error.code !== DUR.code.corrupt || error.reason !== DUR.reason.transition) wrong.push(from + ' → ' + to + ' threw ' + error.code + '/' + error.reason)
          return false
        })
        const onDisk = JSON.parse(await contentOf(file))
        if (accepted !== legal(from, to)) wrong.push(from + ' → ' + to + ' accepted ' + accepted)
        if (onDisk.state !== (accepted ? to : from) || onDisk.updatedAt !== (accepted ? NOW : STORED_AT)) wrong.push(from + ' → ' + to + ' left ' + JSON.stringify(onDisk))
      }
      assert.deepEqual(wrong, [])
    })
  }
  for (const [row, change] of [
    ['sourceSessionId', { sourceSessionId: 'src-2' }],
    ['trigger.compactionId', { trigger: { ...JOURNAL.trigger, compactionId: 'cmp-2' } }],
    ['trigger.endSeq', { trigger: { ...JOURNAL.trigger, endSeq: JOURNAL.trigger.endSeq + 1 } }],
  ]) {
    tempCase('HT-JNL-DT-04', row, 'writeJournal pending → planned that changes ' + row + ' is refused (history-corrupt, reason transition); the stored journal is kept', async (root) => {
      const { store } = await storeIn(root)
      await seedJournal(store, JOURNAL)
      await rejectsHistory(store.writeJournal({ ...JOURNAL, ...change, state: REQ.retryState }), DUR.code.corrupt, DUR.reason.transition)
      assert.equal(await contentOf(store.paths(JOURNAL.generation).journal), raw(JOURNAL))
    })
  }

  // ============================================================== the pointer goes through files.swap (DT), fsync order (ST)
  tempCase('HT-JNL-DT-05', 'pointer', 'the pointer is written once through files.swap(pointerFile, pointer, expected) and never through writeJson', async (root) => {
    const { createDurableFiles } = await historyModule('durable')
    const real = createDurableFiles()
    const calls = []
    const files = Object.freeze({
      ...real,
      writeJson: (file, value) => { calls.push(['writeJson', file]); return real.writeJson(file, value) },
      swap: (file, value, expected, check) => { calls.push(['swap', file, value, expected]); return real.swap(file, value, expected, check) },
    })
    const { store, pointerFile } = await storeIn(root, files)
    await writeRaw(pointerFile, raw({ sessionId: MANAGER }))
    await store.writePointer(NEW_POINTER, { sessionId: MANAGER })
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['swap', pointerFile, NEW_POINTER, { sessionId: MANAGER }]])
  })
  tempCase('HT-JNL-ST-04', 'pointer', 'the pointer write is durable through the fs port: temp fsync → chat.json renamed aside → temp linked → folder fsync', async (root) => {
    const { createDurableFiles } = await historyModule('durable')
    const spy = spyFs()
    const { store, pointerFile } = await storeIn(root, createDurableFiles(spy.port, { root }))
    await writeRaw(pointerFile, raw({ sessionId: MANAGER }))
    await store.writePointer(NEW_POINTER, { sessionId: MANAGER })
    assertSwapOrder(spy.log, pointerFile, true)
  })
  // Every other JSON file goes through files.writeJson (DT), fsync order (ST).
  const WRITERS = [
    ['journal', (store) => store.writeJournal({ ...JOURNAL }), (store) => store.paths(JOURNAL.generation).journal],
    ['manifest', (store) => store.writeManifest(MANIFEST), (store) => store.paths(MANIFEST.generation).manifest],
    ['seqmap', (store) => store.writeSeqMap(MANIFEST.generation, SEQMAP), (store) => store.paths(MANIFEST.generation).seqMap],
  ]
  for (const [row, write, fileOf] of WRITERS) {
    tempCase('HT-JNL-DT-05', row, 'the ' + row + ' is written once through files.writeJson at its path', async (root) => {
      const { createDurableFiles } = await historyModule('durable')
      const real = createDurableFiles()
      const calls = []
      const files = Object.freeze({ ...real, writeJson: (file, value) => { calls.push(file); return real.writeJson(file, value) } })
      const { store, pointerFile } = await storeIn(root, files)
      await write(store)
      assert.deepEqual(calls, [fileOf(store, pointerFile)])
    })
    tempCase('HT-JNL-ST-04', row, 'the ' + row + ' write is durable through the fs port: temp open → fsync → rename → folder fsync', async (root) => {
      const { createDurableFiles } = await historyModule('durable')
      const spy = spyFs()
      const { store, pointerFile } = await storeIn(root, createDurableFiles(spy.port))
      await write(store)
      const file = fileOf(store, pointerFile)
      assertDurableOrder(spy.log, file, { temp: file + DUR.tempSuffix })
    })
  }

  // ============================================================== generations, latestJournal, nextGeneration (BVA, DT)
  const makeGenerations = (directory, names) => Promise.all(names.map((name) => fsp.mkdir(path.join(directory, REQ.layout.history, name), { recursive: true })))
  tempCase('HT-JNL-BVA-03', 'no history folder', 'generations() with no history folder answers []', async (root) => {
    assert.deepEqual(await (await storeIn(root)).store.generations(), [])
  })
  tempCase('HT-JNL-BVA-03', 'folder names', 'generations() answers the natural folder names ascending numerically, ignoring abc, 1a, -1 and 1.5', async (root) => {
    const { store, directory } = await storeIn(root)
    await makeGenerations(directory, ['10', '2', 'abc', '1', '1a', '-1', '1.5'])
    assert.deepEqual(await store.generations(), [1, 2, 10])
  })
  tempCase('HT-JNL-EP-07', 'latest', 'latestJournal() is undefined without journals, then the journal of the highest generation that has one', async (root) => {
    const { store, directory } = await storeIn(root)
    assert.equal(await store.latestJournal(), undefined)
    await seedJournal(store, JOURNAL)
    await seedJournal(store, { ...JOURNAL, generation: 2 })
    await makeGenerations(directory, ['3'])
    assert.equal((await store.latestJournal())?.generation, 2)
    await writeRaw(store.paths(3).journal, '{')
    await rejectsHistory(store.latestJournal(), DUR.code.corrupt)
  })
  for (const [row, folders, pointer, next] of [
    ['no folders, no pointer', [], undefined, 1],
    ['no folders, old pointer (generation 0)', [], { sessionId: MANAGER }, 1],
    ['folders 1, 2, no pointer', ['1', '2'], undefined, 3],
    ['folders 1, 2, pointer generation 5', ['1', '2'], { sessionId: MANAGER, generation: 5 }, 6],
    ['folder 3, pointer generation 1', ['3'], NEW_POINTER, 4],
    ['folder 2, pointer generation 2', ['2'], { sessionId: MANAGER, generation: 2 }, 3],
  ]) {
    tempCase('HT-JNL-DT-06', row, 'nextGeneration with ' + row + ' is ' + next, async (root) => {
      const { store, directory } = await storeIn(root)
      await makeGenerations(directory, folders)
      assert.equal(await (pointer === undefined ? store.nextGeneration() : store.nextGeneration(pointer)), next)
    })
  }

  // ============================================================== manifest, seqmap (EP)
  const DOCS = [
    ['manifest', MANIFEST, (store, value) => store.writeManifest(value), (store) => store.readManifest(MANIFEST.generation), (store) => store.paths(MANIFEST.generation).manifest, { ...MANIFEST, current: '' }],
    ['seqmap', SEQMAP, (store, value) => store.writeSeqMap(MANIFEST.generation, value), (store) => store.readSeqMap(MANIFEST.generation), (store) => store.paths(MANIFEST.generation).seqMap, { ...SEQMAP, turns: undefined }],
  ]
  for (const [row, value, write, read, fileOf, invalid] of DOCS) {
    tempCase('HT-JNL-EP-08', row, 'the ' + row + ' round-trips through its write and read', async (root) => {
      const { store } = await storeIn(root)
      await write(store, value)
      assert.equal(await contentOf(fileOf(store)), raw(value))
      assert.deepEqual(JSON.parse(JSON.stringify(await read(store))), value)
    })
    tempCase('HT-JNL-EP-09', row, 'writing an invalid ' + row + ' throws history-corrupt and writes nothing', async (root) => {
      const { store } = await storeIn(root)
      await rejectsHistory(write(store, invalid), DUR.code.corrupt)
      assert.equal(await exists(fileOf(store)), false)
    })
    for (const [kind, text] of [['not JSON', '{'], ['failing its schema', raw(invalid)]]) {
      tempCase('HT-JNL-EP-10', row + ' ' + kind, 'reading a ' + row + ' ' + kind + ' throws history-corrupt', async (root) => {
        const { store } = await storeIn(root)
        await writeRaw(fileOf(store), text)
        await rejectsHistory(read(store), DUR.code.corrupt)
      })
    }
  }
  tempCase('HT-JNL-EP-11', 'no removeBackup', 'the store has no removeBackup (§2.10 I1: backups are kept for ever)', async (root) => {
    const { store } = await storeIn(root)
    assert.equal('removeBackup' in store, false)
  })
}
