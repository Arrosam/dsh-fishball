/**
 * T06 R5 (carry truly usable attachments into the task), the task board's half: the owner's words a host turn captured
 * (fishball-core's ownerInputBlocks: text, image and file blocks with DSH's durable content-addressed refs) are stored
 * verbatim on every card of a taskboard_add batch, survive a board reload, and reach each card's brief for core's
 * taskSessions.create. Written from the split task's requirements only (black box; src/ was not read).
 *
 * Requirement facts restated:
 * - taskboard_add with host owner words of text/image/file blocks stores them on EVERY card of the batch: deep-equal to
 *   what the host answered, as independent copies (a later change to the answered arrays reaches no card); they
 *   survive a reload of the board from its store.
 * - The brief handed to taskSessions.create is [one text block with the card body, {type: 'text', text: "Owner's
 *   words:"}, ...the owner blocks exactly, in order]. Empty owner words: the body block only.
 * - No receiptId anywhere in a card or a brief (DSH 0.3.0-rc.2: a receipt is the composer's wire shape only; a durable
 *   ref is {type: 'image', attachment: {attachmentId: 'sha256:<64 hex>', mediaType, bytes, width, height, name?}} or
 *   {type: 'file', attachment: {attachmentId, name, bytes}}).
 * - A later update / append of one card never changes another card's stored blocks.
 *
 * Assumptions (stated, not read from the code):
 * - 'Update / append' is exercised as taskboard_update of the card's title and note, a move to blocked, and a board memo
 *   (taskboard_memo) appended afterwards.
 * - The host's answer is scripted at the fake core (its ownerInputBlocks `answer` mode, as T05/S04 do); one case also
 *   lets the fake core read a real owner prompt that carries image and file refs (its `contract` mode).
 *
 * Level: system. A booted DSH with this package, the S04 fake core (../s04/fake-core-sessions.mjs: stand-in
 * taskSessions.create recording each request) and ./t06/ext.mjs; two boots over one home for the reload.
 * Techniques: EP (owner words: text + image + file blocks / none; captured from the host's answer / from a real owner
 * prompt), BVA (a zero-byte file; an image without a name; three cards in one batch), state transitions (added → the
 * answered arrays change → another card updated, blocked, a memo appended → the board reloaded from its store).
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { TASK_OWNER_LINE } from './work-brief.mjs'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { AUTHORED, DSH, FAKE_CORE, FIXTURE, STATUS, SUBJECT, TOOL, WAIT, unique } from './system/constants.mjs'
import { Taskboard, json } from './system/world.mjs'
import { S04_CORE } from './s04/fake-core-sessions.mjs'

const T06 = Object.freeze({
  ownerWords: 'ownerWords', ownerLabel: TASK_OWNER_LINE, receipt: 'receiptId',
  attachmentId: /^sha256:[0-9a-f]{64}$/,
  batch: 3,
})
const text = (value) => ({ type: DSH.textBlock, text: value })
const sha = (seed) => 'sha256:' + createHash('sha256').update(seed).digest('hex')
const image = (seed, extra = {}) => ({ type: 'image', attachment: { attachmentId: sha(seed), mediaType: 'image/png', bytes: 68 + seed.length, width: 2, height: 1, ...extra } })
const file = (seed, name, bytes) => ({ type: 'file', attachment: { attachmentId: sha(seed), name, bytes } })
/** Test data: the host's owner words, every block class in an interleaved order (BVA: a zero-byte file, an unnamed image). */
const ATTACHED = Object.freeze([
  text('fbtest-t06 see the screenshot and the logs\n'),
  image('fbtest-t06 shot', { name: 'shot.png' }),
  file('fbtest-t06 repro', 'reproduction.txt', 12),
  text('  between  '),
  image('fbtest-t06 unnamed'),
  file('fbtest-t06 empty', 'empty.txt', 0),
])

const marker = (label) => 'fbtest-t06 ' + label + ' ' + unique()
function item(label) {
  const mark = marker(label)
  return { mark, task: { title: FIXTURE.title(mark), status: STATUS.inProgress, goal: 'goal ' + mark, criteria: 'criteria ' + mark, background: 'background ' + mark } }
}
const parse = (raw) => { try { return JSON.parse(raw) } catch { return { unparsed: raw } } }
const s04Options = () => ({
  packages: [SUBJECT.dir], env: { [S04_CORE.env]: S04_CORE.member.create },
  extension: path.join(import.meta.dirname, 't06', 'ext.mjs'),
  overlay: [
    { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 's04', 'fake-core-sessions.mjs') }] },
    { id: SUBJECT.name, config: { taskSessions: true } },
  ],
})

/** One manager turn started by the owner's `content`, in which the model calls taskboard_add once with `items`. */
async function ownerTurnAdding(tb, content, items) {
  const callId = 'fbtest-t06-call-' + unique().replace(/[^a-z0-9]/gi, '')
  const out = await tb.call('scriptedTurn', { sessionId: tb.manager, content, scripts: [[{ tool: TOOL.add, id: callId, args: { tasks: items.map((i) => i.task) } }]] })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'the model\'s taskboard_add ran: ' + json(out))
  return parse(result.text)
}
/** One add (in an owner turn when `content` is given, else outside any turn): the created ids and their create requests. */
async function added(tb, items, content) {
  const from = await tb.call('s04CallCount')
  const result = content === undefined ? await tb.ok(TOOL.add, { tasks: items.map((i) => i.task) }) : await ownerTurnAdding(tb, content, items)
  assert.equal(result?.ok, true, 'taskboard_add succeeds: ' + json(result))
  const ids = result.created.map(({ id }) => id)
  assert.equal(ids.length, items.length, json(result))
  const calls = await tb.call('s04Calls', { from })
  return { ids, marks: items.map((i) => i.mark), requests: Object.fromEntries(calls.map((c) => [c.request?.taskId, c.request])) }
}
const cardsOf = async (tb, ids) => (await tb.read(ids)).tasks
const storedOf = async (tb, ids) => (await tb.storedBoard()).tasks.filter((t) => ids.includes(t.id))
async function withOwnerWords(tb, setting, fn) {
  await tb.call('coreOwnerInput', setting)
  try { return await fn() } finally { await tb.call('coreOwnerInput', {}) }
}

// ================================================================= the scenario: add, change, reload
const facts = scenario('tb-t06-owner-attachments', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(s04Options()))
    await tb.startManager()
    f.manager = tb.manager
    // Added: three cards in one owner turn whose host owner words are ATTACHED.
    f.batch = await withOwnerWords(tb, { mode: FAKE_CORE.ownerInput.answer, blocks: ATTACHED }, () =>
      added(tb, Array.from({ length: T06.batch }, (_, i) => item('batch ' + i)), [text(marker('owner turn'))]))
    f.hot = await cardsOf(tb, f.batch.ids)
    f.stored = await storedOf(tb, f.batch.ids)
    // The answered arrays change deep inside: the cards must hold copies.
    f.mutation = marker('mutated')
    f.mutated = await tb.call('t06MutateAnswers', { mark: f.mutation })
    f.afterMutation = { read: await cardsOf(tb, f.batch.ids), stored: await storedOf(tb, f.batch.ids), board: json([await tb.read(), await tb.storedBoard()]) }
    // One card updated, blocked and a memo appended: the others keep their blocks.
    const [first] = f.batch.ids
    f.edit = marker('edit')
    await tb.ok(TOOL.update, { id: first, title: FIXTURE.title(f.edit), note: 'note ' + f.edit })
    await tb.ok(TOOL.update, { id: first, status: STATUS.blocked, block: AUTHORED.block })
    await tb.ok(TOOL.memo, { text: 'memo ' + f.edit })
    f.afterEdit = { read: await cardsOf(tb, f.batch.ids), stored: await storedOf(tb, f.batch.ids) }
    // Empty owner words: an owner turn whose host answer is [] and an add outside any turn.
    f.emptyTurn = await withOwnerWords(tb, { mode: FAKE_CORE.ownerInput.answer, blocks: [] }, () => added(tb, [item('empty turn')], [text(marker('nothing attached'))]))
    f.outside = await added(tb, [item('outside')])
    f.empty = await cardsOf(tb, [...f.emptyTurn.ids, ...f.outside.ids])
    // Captured from a real owner prompt carrying image and file refs (the fake core reads the session's events).
    f.prompt = [text(marker('prompt')), image('fbtest-t06 prompt image', { name: 'prompt.png' }), file('fbtest-t06 prompt file', 'notes.md', 5)]
    try {
      f.fromPrompt = await added(tb, [item('prompt a'), item('prompt b')], f.prompt)
      f.fromPromptCards = await cardsOf(tb, f.fromPrompt.ids)
    } catch (error) { f.promptError = error }
    f.ids = [...f.batch.ids, ...f.emptyTurn.ids, ...f.outside.ids, ...(f.fromPrompt?.ids ?? [])]
    f.before = await cardsOf(tb, f.ids)
  },
  async (boot, f) => {
    const options = s04Options()
    const tb = new Taskboard(await boot({ ...options, env: { ...options.env, [FAKE_CORE.managerEnv]: f.manager } }))
    await tb.startManager(f.manager)
    f.cold = await cardsOf(tb, f.ids)
    f.coldStored = await storedOf(tb, f.ids)
  },
])
const TWO_BOOTS = { timeout: WAIT.testMs * 2 }
async function scenarioFacts() {
  const f = await facts()
  assert.ifError(f.error)
  return f
}
const byId = (cards, id) => {
  const card = cards.find((c) => c.id === id)
  assert.ok(card, 'card ' + id + ' reads back: ' + json(cards.map((c) => c.id)))
  return card
}
function assertWords(cards, ids, expected, where) {
  for (const id of ids) {
    const card = byId(cards, id)
    assert.ok(Object.hasOwn(card, T06.ownerWords), where + ' ' + id + ': shows ' + T06.ownerWords)
    assert.deepEqual(card[T06.ownerWords], expected, where + ' ' + id)
    assert.ok(!json(card).includes(T06.receipt), where + ' ' + id + ': a receiptId on the card')
  }
}
/** The brief requirement: [one text block with the card body, then (non-empty words) the label and the blocks]. */
function assertBrief(request, card, mark, words, where) {
  assert.ok(request, where + ': taskSessions.create was asked for ' + card.id)
  const { brief } = request
  assert.equal(brief[0]?.type, DSH.textBlock, where + ': the body is a text block')
  assert.deepEqual(Object.keys(brief[0]).sort(), ['text', 'type'], where + ': one plain text block')
  for (const field of ['goal', 'criteria', 'background']) assert.ok(brief[0].text.includes(card[field]), where + ': the body carries the card\'s ' + field)
  assert.ok(brief[0].text.includes(mark), where + ': its own card')
  assert.deepEqual(brief.slice(1), words.length ? [text(T06.ownerLabel), ...words] : [], where + ': the owner part')
  assert.ok(!json(brief).includes(T06.receipt), where + ': a receiptId in the brief')
}

// ================================================================= cases
caseTest('T06-R5-EP-1', 'verbatim on every card', 'three cards of one batch each store the host\'s text/image/file blocks deep-equal (sha256 ids, zero-byte file, unnamed image), live and in the store', TWO_BOOTS, async () => {
  const f = await scenarioFacts()
  for (const block of ATTACHED) if (block.attachment) assert.match(block.attachment.attachmentId, T06.attachmentId, 'harness: durable test refs')
  assertWords(f.hot, f.batch.ids, ATTACHED, 'live read')
  assertWords(f.stored, f.batch.ids, ATTACHED, 'stored')
})

caseTest('T06-R5-ST-1', 'reload', 'after a board reload from its store (a second DSH boot over the same home) every card keeps its owner blocks exactly', TWO_BOOTS, async () => {
  const f = await scenarioFacts()
  for (const [label, cards] of [['cold read', f.cold], ['cold stored', f.coldStored]]) {
    assertWords(cards, f.batch.ids, ATTACHED, label)
    assertWords(cards, [...f.emptyTurn.ids, ...f.outside.ids], [], label + ' (no words)')
    if (f.fromPrompt) assertWords(cards, f.fromPrompt.ids, f.prompt, label + ' (from the prompt)')
  }
  for (const id of f.ids) assert.deepEqual(byId(f.cold, id)[T06.ownerWords], byId(f.before, id)[T06.ownerWords], 'cold = hot for ' + id)
})

caseTest('T06-R5-ST-2', 'independent copies', 'changing every answered owner-words array deep inside (attachment ids and names, texts, one block more) afterwards reaches no card', TWO_BOOTS, async () => {
  const f = await scenarioFacts()
  assert.ok(f.mutated >= 1, 'harness: an answered array was changed: ' + f.mutated)
  assertWords(f.afterMutation.read, f.batch.ids, ATTACHED, 'read after the change')
  assertWords(f.afterMutation.stored, f.batch.ids, ATTACHED, 'stored after the change')
  assert.ok(!f.afterMutation.board.includes(f.mutation), 'the change is nowhere on the board')
})

caseTest('T06-R5-ST-3', 'other card edited', 'card 1 renamed with a new note, blocked, and a memo appended: cards 2 and 3 (and card 1) keep their stored blocks', TWO_BOOTS, async () => {
  const f = await scenarioFacts()
  const [first, ...others] = f.batch.ids
  assert.ok(byId(f.afterEdit.read, first).title.includes(f.edit), 'harness: card 1 was renamed')
  assert.equal(byId(f.afterEdit.read, first).status, STATUS.blocked, 'harness: card 1 is blocked')
  for (const [label, cards] of [['read', f.afterEdit.read], ['stored', f.afterEdit.stored]]) {
    assertWords(cards, others, ATTACHED, label + ' (other cards)')
    assertWords(cards, [first], ATTACHED, label + ' (the edited card)')
  }
})

caseTest('T06-R5-DT-1', 'brief', 'each create\'s brief is [the card body text, the owner\'s background line, ...the owner blocks exactly, in order]; no receiptId', TWO_BOOTS, async () => {
  const f = await scenarioFacts()
  f.batch.ids.forEach((id, i) => assertBrief(f.batch.requests[id], byId(f.hot, id), f.batch.marks[i], ATTACHED, 'card ' + (i + 1)))
})

caseTest('T06-R5-BVA-1', 'empty owner words', 'an owner turn whose host words are [] and an add outside any turn: ownerWords [] and a brief of the body block only', TWO_BOOTS, async () => {
  const f = await scenarioFacts()
  for (const [label, add] of [['owner turn, no words', f.emptyTurn], ['outside a turn', f.outside]]) {
    const [id] = add.ids
    assertWords(f.empty, [id], [], label)
    assertBrief(add.requests[id], byId(f.empty, id), add.marks[0], [], label)
    assert.equal(add.requests[id].brief.length, 1, label + ': one block')
  }
})

caseTest('T06-R5-EP-2', 'from a real owner prompt', 'an owner prompt carrying text + image + file refs: both cards store exactly those blocks and each brief ends with them after the owner\'s background line', TWO_BOOTS, async () => {
  const f = await scenarioFacts()
  assert.ifError(f.promptError)
  assertWords(f.fromPromptCards, f.fromPrompt.ids, f.prompt, 'from the prompt')
  f.fromPrompt.ids.forEach((id, i) => assertBrief(f.fromPrompt.requests[id], byId(f.fromPromptCards, id), f.fromPrompt.marks[i], f.prompt, 'prompt card ' + (i + 1)))
})
