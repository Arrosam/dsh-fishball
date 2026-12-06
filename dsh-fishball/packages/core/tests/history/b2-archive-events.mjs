/**
 * HT-AEV: archive-events.js archiveEvents(turns, header) (block B2; ARCHITECTURE.md §2.1, §2.2, §5.1;
 * the plan's "Archive contract"). Black box: the module is imported bound to the current DSH and only
 * its export is observed; the expected log is derived from the requirements (expectedLog below) and
 * DSH's own Session.create and stored-V4 check judge it.
 *
 * Techniques: BVA (0, 1 and many turns; turn times equal, rising, falling; segment split points at
 * the first, middle and last turn), EP (turn partitions with and without owner message or replies,
 * several replies, several blocks; text classes: empty, whitespace, Markdown, multilingual, CRLF),
 * DT (time clamping per turn order).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { HEADER, REQ, SAMPLES, SOURCE_MARKER, at, dshVerdict, entry, historyOf, historyTitleOf, moduleOf, text, titleTimeOf, turn, turnsOf, user } from './b2-fixtures.mjs'

const archiveEventsOf = async () => (await moduleOf('archive-events')).archiveEvents
const ACCEPTED = Object.freeze({ create: undefined, stored: undefined })
/** Segment split: a log of SPLIT_TURNS turns cut before each of these indexes (first, middle, last). */
const SPLIT_TURNS = 6
const SPLIT_AT = Object.freeze([1, 3, 5])

/**
 * The log the requirements describe for (turns, header), with A = HISTORY.archive. Every turn opens step
 * 1; turn 1 starts with the empty system head; the owner message comes next; each further reply closes
 * the step and opens the next one; the title (Q6: 'Fishball：' + the first turn's time as ISO 8601 UTC to the
 * second, zero turns: createdAt's) follows turn 1's end. Times: a turn's own, never below
 * the previous turn's; zero turns write only the head turn and the title, at createdAt.
 */
function expectedLog(turns, header, A) {
  const { event: E } = REQ
  const log = []
  const idOf = (seq) => header.id + A.messageIdSeparator + seq
  const blocks = (list) => list.map((b) => text(b.text))
  let time
  const add = (type, data, surface = false) => {
    const seq = log.length
    log.push({ type, data: typeof data === 'function' ? data(idOf(seq)) : data, seq, time, ...(surface ? { surfaceOp: REQ.append } : {}) })
  }
  const effective = turns.length === 0 ? [turn({ time: header.createdAt })] : turns
  effective.forEach((input, index) => {
    const n = index + 1
    time = index === 0 ? input.time : Math.max(time, input.time)
    let step = REQ.firstStep
    add(E.turnStart, { turn: n })
    add(E.stepStart, { turn: n, step })
    if (n === REQ.headTurn) add(E.system, (id) => ({ turn: n, step, message: { id, role: REQ.role.system, content: [], source: REQ.systemSource } }), true)
    if (input.user) add(E.user, (id) => ({ id, role: REQ.role.user, content: blocks(input.user.blocks), source: REQ.userSource }), true)
    input.assistant.forEach((reply, k) => {
      if (k > 0) {
        add(E.stepEnd, { turn: n, step })
        step += 1
        add(E.stepStart, { turn: n, step })
      }
      add(E.assistant, (id) => ({ turn: n, step, message: { id, role: REQ.role.assistant, content: blocks(reply.blocks), source: A.modelSource }, stream: [] }), true)
    })
    add(E.stepEnd, { turn: n, step })
    add(E.turnEnd, { turn: n, reason: REQ.completed })
    if (n === REQ.headTurn) add(E.title, { title: historyTitleOf(titleTimeOf(turns, header)), messageSeqs: [], source: REQ.titleSource })
  })
  return log
}

/** The times of each turn's events (the title belongs to turn 1, after whose end it comes). */
function timesByTurn(log) {
  const byTurn = []
  for (const event of log) {
    if (event.type === REQ.event.turnStart) byTurn.push(new Set())
    byTurn.at(-1).add(event.time)
  }
  return byTurn.map((times) => [...times])
}
const assistantTexts = (log) => log.filter((e) => e.type === REQ.event.assistant).flatMap((e) => e.data.message.content.map((b) => b.text))
const deepFreeze = (value) => {
  if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value) }
  return value
}

export function registerArchiveEventCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)
  const build = async (turns, header = HEADER) => (await archiveEventsOf())(turns, header)

  // ============================================================== HISTORY.archive vocabulary (EP)
  t('HT-AEV-EP-01', 'archive', 'HISTORY.title is the Q6 {prefix, isoChars, utc} (no HISTORY.archive.title); HISTORY.archive has a model source, the three roles and a message id separator', async () => {
    const { archive: A, title } = await historyOf()
    const nonEmpty = (value, name) => assert.ok(typeof value === 'string' && value.length > 0, name + ' ' + JSON.stringify(value))
    assert.deepEqual({ ...title }, { ...REQ.historyTitle })
    assert.equal(Object.hasOwn(A, 'title'), false, 'HISTORY.archive.title')
    nonEmpty(A.messageIdSeparator, 'messageIdSeparator')
    assert.equal(A.modelSource.kind, REQ.modelKind)
    nonEmpty(A.modelSource.provider, 'modelSource.provider')
    nonEmpty(A.modelSource.model, 'modelSource.model')
    assert.deepEqual({ ...A.role }, { ...REQ.role })
  })

  // ============================================================== the importer's shape, judged by DSH (BVA, EP)
  for (const [row, turns] of Object.entries(SAMPLES)) {
    t('HT-AEV-BVA-01', row, row + ': the log is the importer shape (head, dense turns and steps, appends, ids, title)', async () => {
      assert.deepEqual(await build(turns), expectedLog(turns, HEADER, (await historyOf()).archive))
    })
    t('HT-AEV-BVA-02', row, row + ': DSH Session.create and the stored-V4 check accept the log', async () => {
      assert.deepEqual(await dshVerdict(await build(turns), HEADER), ACCEPTED)
    })
  }

  // ============================================================== verbatim text (EP)
  for (const [row, value] of [
    ['empty', ''], ['whitespace only', ' \t\n  \n'], ['padded', '  two  spaces  '], ['CRLF', 'line one\r\nline two\r\n'],
    ['Markdown', '## Plan\n\n1. **Lift** it\n- item\n\n```text\n  keep  spacing\n```\n'],
    ['multilingual', 'Ça marche 👍 — 项目二, 次のステップ, مرحبا, Привет'], ['emoji sequence', '👩‍👩‍👧 🏳️‍🌈'],
  ]) {
    t('HT-AEV-EP-02', row, row + ' text is written byte-equal, as {type, text} only, in the user and the assistant message', async () => {
      const extra = { type: REQ.textBlock, text: value, cache: { kind: 'drop-me' }, digest: 'drop-me' }
      const log = await build([turn({ owner: { ...user([]), blocks: [extra] }, replies: [{ ...entry([]), blocks: [extra] }], time: at(1) })])
      const contents = log.filter((e) => e.type === REQ.event.user || e.type === REQ.event.assistant).map((e) => (e.data.message ?? e.data).content)
      assert.deepEqual(contents, [[text(value)], [text(value)]])
    })
  }
  t('HT-AEV-EP-03', 'no sources', 'sources, reply kinds and source ids are not written into the log', async () => {
    const turns = SAMPLES['mixed turns']
    const json = JSON.stringify(await build(turns))
    assert.equal(json.includes(SOURCE_MARKER), false, 'a source id is in the log')
    for (const kind of new Set(turns.flatMap((x) => x.assistant.map((r) => r.kind)))) assert.equal(json.includes('"' + kind + '"'), false, 'kind ' + kind)
  })

  // ============================================================== times (BVA, DT)
  for (const [row, given, expected] of [
    ['equal', [1, 1], [1, 1]],
    ['rising', [1, 2, 3], [1, 2, 3]],
    ['one earlier than the previous', [3, 1], [3, 3]],
    ['dip then rise', [3, 1, 2, 4], [3, 3, 3, 4]],
    ['first turn at createdAt', [0, 1], [0, 1]],
  ]) {
    t('HT-AEV-BVA-03', row, 'turn times ' + given + ' → each event at its turn time ' + expected + ', never decreasing', async () => {
      const turns = given.map((n, i) => turn({ owner: user(['t' + i]), replies: [entry(['r' + i])], time: at(n) }))
      const log = await build(turns)
      assert.deepEqual(timesByTurn(log), expected.map((n) => [at(n)]))
      log.forEach((e, i) => assert.ok(i === 0 || e.time >= log[i - 1].time, 'time decreases at seq ' + e.seq))
    })
  }
  t('HT-AEV-BVA-03', 'zero turns', 'zero turns: the head turn and the title are all at header.createdAt', async () => {
    assert.deepEqual(timesByTurn(await build([])), [[HEADER.createdAt]])
  })

  // ============================================================== pure and deterministic (EP)
  t('HT-AEV-EP-04', 'deterministic', 'the same input twice gives deep-equal logs; deep-frozen input is accepted and left unchanged', async () => {
    const turns = structuredClone(SAMPLES['mixed turns'])
    const before = structuredClone(turns)
    deepFreeze(turns)
    const header = deepFreeze({ ...HEADER })
    assert.deepEqual(await build(turns, header), await build(turns, header))
    assert.deepEqual(turns, before)
  })

  // ============================================================== segment split (BVA)
  for (const cut of SPLIT_AT) {
    t('HT-AEV-BVA-04', 'cut ' + cut, 'turns [0,' + cut + ') and [' + cut + ',' + SPLIT_TURNS + ') as two archives: each valid alone, numbered from 1, replies in order', async () => {
      const turns = turnsOf(SPLIT_TURNS)
      const parts = [turns.slice(0, cut), turns.slice(cut)].map((slice, i) => ({ slice, header: { ...HEADER, id: HEADER.id + '-seg' + i } }))
      const logs = await Promise.all(parts.map(({ slice, header }) => build(slice, header)))
      for (const [i, log] of logs.entries()) {
        assert.deepEqual(await dshVerdict(log, parts[i].header), ACCEPTED, 'segment ' + i)
        assert.deepEqual(log.filter((e) => e.type === REQ.event.turnStart).map((e) => e.data.turn), parts[i].slice.map((_, k) => k + 1))
        assert.equal(log[0].time, parts[i].slice[0].time)
      }
      assert.deepEqual(logs.flatMap(assistantTexts), assistantTexts(await build(turns)))
    })
  }
}
