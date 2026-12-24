// The model may not archive unfinished work by itself (owner, 2026-12-24), written by the test subagent from the requirements only:
// taskboard_project archive by the direct parent's session files a permission card for the owner instead; Allow archives, Decline
// tells the parent's session. What it archives at once and who may ask at all is project-reclaim.test.mjs.
// World: ./project-archive/world.mjs. Techniques: decision table (answer x effect), state transition (asked -> asked again ->
// restarted -> answered; gone when the Project is archived or deleted), EP (languages, answers that are none).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { P, T1, accepted, json, next } from './ps1-worker/world.mjs'
import { project, shown } from './ps1-worker/unstarted.mjs'
import { aboutProject, archiveWorld, removed, restores } from './project-archive/world.mjs'

const SOURCE = 'fishball-taskboard:archive'
const LABEL = Object.freeze({ en: Object.freeze({ allow: 'Allow', decline: 'Decline' }), zh: Object.freeze({ allow: '允许', decline: '拒绝' }) })
const EN = LABEL.en
const provider = (w) => w.io.waiting.get(SOURCE)?.questions
const cards = (w) => provider(w)?.list() ?? []
const ask = (w, manager = P.root, id = P.own) => w.manage(manager, TB2A.tool.project, { action: 'archive', id })
/** core reports the owner's answer of `card`. */
async function answer(w, card, selected, custom) {
  try { await provider(w).onAnswer({ cardId: card.cardId, questionId: card.question.id, selected, ...(custom === undefined ? {} : { custom }) }) } finally { await w.settle(12) }
}
/** The parent's session asked to archive OWN, which has two open tasks and an active sub-Project with one: the card that waits. */
async function asked(t, options) {
  const w = await archiveWorld(t, options)
  const out = accepted(await ask(w), 'asked')
  assert.deepEqual([out.projectId, out.pending, typeof out.next], [P.own, true, 'string'], json(out))
  const list = cards(w)
  assert.equal(list.length, 1, 'one card: ' + json(list))
  return { w, card: list[0], out }
}
/** Nothing of OWN is archived or stopped. */
function assertUntouched(w) {
  assert.deepEqual([w.requests('archive'), w.stops(), w.standing(T1.own)], [[], { tasks: [], workers: [] }, false])
}

for (const [language, words] of Object.entries(LABEL)) {
  test('ARCHIVE-ASK-EP (' + language + ') unfinished tasks: nothing is archived, one card for the parent\'s owner names the Project and the unfinished tasks, its sub-Project\'s too, and offers ' + words.allow + ' and ' + words.decline + '; asked again it is the same card and answer', async (t) => {
    const { w, card, out } = await asked(t, { language })
    assert.deepEqual([card.projectId, card.direct, typeof card.askedAt], [P.root, true, 'number'], json(card))
    const { id, header, question, detail, options, choiceRequired } = card.question
    assert.deepEqual([id, header, options, choiceRequired], [card.cardId, project(w, P.own).name, [{ label: words.allow }, { label: words.decline }], true])
    assert.ok(question.trim())
    for (const task of [T1.own, T1.own2, T1.child]) assert.ok(detail.includes(w.task(task).title), detail)
    for (const task of [T1.done, T1.sib]) assert.ok(!detail.includes(w.task(task).title), detail)
    assert.deepEqual([await ask(w), cards(w)], [out, [card]], 'asked again')
    assertUntouched(w)
  })
}

test('ARCHIVE-ASK-EP main asks about a Project at Home: the card is Default\'s', async (t) => {
  const w = await archiveWorld(t)
  accepted(await ask(w, P.default, P.root))
  assert.deepEqual(cards(w).map((card) => [card.projectId, card.question.header]), [[P.default, project(w, P.root).name]])
})

// The card may have been drawn in the other language: either language's label is an answer.
for (const [language, label] of [['en', EN.allow], ['en', LABEL.zh.allow], ['zh', EN.allow]]) {
  test('ARCHIVE-ANSWER-DT (' + language + ') "' + label + '" archives the Project and its sub-Project, stops their tasks, and tells the parent\'s session once, by the final status', async (t) => {
    const { w, card } = await asked(t, { language })
    await answer(w, card, [label])
    assert.deepEqual([w.requests('archive').map((request) => request.projectSessionIds), cards(w)], [[[P.child, P.own].map(w.session)], []])
    assert.deepEqual(w.stops().tasks.sort(), [T1.own, T1.own2, T1.child].sort())
    const told = aboutProject(w, P.root)
    assert.equal(told.length, 1)
    assert.match(shown(w, told[0]), /unfinished/i)
    accepted(await w.restore(P.own))
    assert.equal(restores(w, T1.own).length, 1)
  })
}

for (const [language, label, custom] of [['en', EN.decline, undefined], ['en', EN.decline, next('keep it')], ['zh', LABEL.zh.decline, next('先别归档')]]) {
  test('ARCHIVE-ANSWER-DT (' + language + ') "' + label + '"' + (custom ? ' with words' : '') + ' archives nothing and tells the parent\'s session once' + (custom ? ', with the owner\'s words' : ''), async (t) => {
    const { w, card } = await asked(t, { language })
    await answer(w, card, [label], custom)
    assertUntouched(w)
    assert.deepEqual(cards(w), [])
    const got = [...await w.projectTurn(P.root), ...await w.projectTurn(P.root)].filter((r) => r.wake && r.delivery.taskId === null)
    assert.equal(got.length, 1, json(got.map((r) => r.text)))
    for (const words of [project(w, P.own).name, custom ?? '']) assert.ok(got[0].text.includes(words), got[0].text)
  })
}

test('ARCHIVE-ANSWER-EP any other answer rejects and an unknown card is a no-op: the card stays, nothing changes', async (t) => {
  const { w, card } = await asked(t)
  const before = json(w.doc())
  for (const selected of [[], ['fbtest maybe'], [EN.allow, EN.decline]]) await assert.rejects(answer(w, card, selected), undefined, json(selected))
  await answer(w, { cardId: 'fbtest-no-card', question: { id: 'fbtest-no-card' } }, [EN.allow])
  assert.deepEqual([cards(w), json(w.doc())], [[card], before])
  assertUntouched(w)
})

test('ARCHIVE-UNANSWERED-ST without an answer the card stays and the tasks go on, also after the board started again; asked again it is still that card, and answered then it archives', async (t) => {
  const { w, card } = await asked(t)
  assert.ok((await w.taskTurn(T1.own)).length + (await w.taskTurn(T1.own)).length > 0, 'its session is still followed up')
  const later = await w.restarted()
  assert.deepEqual(cards(later), [card])
  assertUntouched(later)
  accepted(await ask(later))
  assert.deepEqual(cards(later), [card])
  await answer(later, card, [EN.allow])
  assert.deepEqual([[P.own, P.child, P.root].map(later.archived), cards(later)], [[true, true, false], []])
})

test('ARCHIVE-FAILS-ST core refuses the archive: the answer rejects with a reason and the card stays; the next answer archives', async (t) => {
  const { w, card } = await asked(t)
  const member = w.core.instance.projectSessions
  const { archive } = member
  member.archive = async () => ({ ok: false, code: 'archive-failed' })
  await assert.rejects(answer(w, card, [EN.allow]), (error) => typeof error.reason === 'string' && error.reason.trim() !== '')
  assert.deepEqual([cards(w), w.archived(P.own), w.standing(T1.own)], [[card], false, false])
  member.archive = archive
  await answer(w, card, [EN.allow])
  assert.deepEqual([w.archived(P.own), cards(w)], [true, []])
})

const GONE = Object.freeze({
  'the owner archived the Project': (w) => w.byOwner(P.own),
  'the owner archived the Project above it': (w) => w.byOwner(P.root),
  'the Project was deleted': (w) => removed(w, P.own),
})
for (const [label, act] of Object.entries(GONE)) {
  test('ARCHIVE-GONE-ST ' + label + ' meanwhile: the card is gone, and a late answer does nothing', async (t) => {
    const { w, card } = await asked(t)
    await act(w)
    await w.settle(12)
    assert.deepEqual([cards(w), project(w, P.own) === undefined || w.archived(P.own)], [[], true])
    const before = [json(w.doc()), w.requests('archive').length]
    await answer(w, card, [EN.allow])
    assert.deepEqual([json(w.doc()), w.requests('archive').length], before)
  })
}
