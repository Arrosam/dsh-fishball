// The deck exposes kindOf through each projected entry, and both tags use the same copy key.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after } from 'node:test'
import vm from 'node:vm'
import { caseTest } from 'fishball-test-helpers/cases'
import { deckLive } from './support/deck-live.mjs'
import { assertPosts, deckCase, until } from './support/deck-steps.mjs'
import { HOOK, REVIEW_SOURCE, WORDS, answerBody, deckFrame, projectedCard, qCard, single } from './support/deck-cards.mjs'
import { UI } from './support/ui-page.mjs'

function partOf(filename, kit) {
  let registered
  const window = { __ModuleLoader__: { load(entry) { registered = entry } } }
  vm.runInNewContext(readFileSync(UI.file(filename), 'utf8'), { window }, { filename })
  return registered.factory().part(kit)
}
const { ASKS_UI, COPY } = partOf('client.asks-resources.js')
const INK = Object.freeze({
  ask: '--dsw-alias-state-warn-primary',
  notice: '--dsw-alias-state-business-primary',
  approval: '--dsw-alias-state-error-primary',
  review: '--dsw-alias-state-done-primary',
})

const NOTICE = single('flagged', 'FBTEST Build complete.', [], { notice: true })
const TAG = Object.freeze({ en: 'Notice', zh: '通知' })

caseTest('NOTICE-CARD-MODEL-DT-01', 'mixed card', 'Only notice:true makes a notice and a review source takes precedence', () => {
  const { entriesOf } = partOf('client.asks-model.js', { ASKS_UI })
  const plain = single('plain', NOTICE.question, [])
  const off = { ...plain, id: 'off', notice: false }
  const review = projectedCard([{ ...NOTICE, id: 'review' }], REVIEW_SOURCE)
  const frame = deckFrame([qCard([plain, off, NOTICE]), review])
  const entries = entriesOf(frame, frame.managerSessionId)
  assert.deepEqual(Object.fromEntries(entries.map((e) => [e.question.id, e.kind])), {
    plain: 'ask', off: 'ask', flagged: 'notice', review: 'review',
  })
})

for (const [lang, tag] of Object.entries(TAG)) {
  caseTest('NOTICE-CARD-MODEL-EP-01', lang, 'Notice tag in ' + lang + ' reads ' + tag, () => {
    assert.equal(COPY[lang]['kind.notice'], tag)
  })
}
for (const [kind, ink] of Object.entries(INK)) {
  caseTest('NOTICE-CARD-MODEL-EP-02', kind, 'Deck kindInk for ' + kind + ' uses ' + ink, () => {
    assert.equal(ASKS_UI.kindInk[kind], ink)
  })
}

const live = deckLive()
after(() => live.stop())

deckCase('NOTICE-CARD-ST-01', 'Skip only', 'A notice counts as waiting with no option rows; Skip posts an empty selection and clears the pile', async (t) => {
  const card = qCard([NOTICE])
  const d = await live.open(t)
  await d.deliver(deckFrame([card]))
  const { pile } = await d.state()
  assert.equal(pile.count, '1')
  assert.ok(pile.text.includes(WORDS.waiting + ' · 1'), pile.text)
  assert.ok(pile.text.includes(TAG.en), pile.text)

  await d.openDeck()
  const { front } = (await d.state()).deck
  assert.equal(front.tag, TAG.en)
  assert.deepEqual(front.options, [])
  assert.equal(front.fields, 0)
  assert.equal(front.skip?.disabled, false)
  const actions = HOOK.front + ' button:not(.fb-deck-tab)'
  assert.equal(await d.run('document.querySelectorAll(' + JSON.stringify(actions) + ').length'), 1)
  await d.clickOn(HOOK.skip)
  await assertPosts(d, [answerBody(card, NOTICE, [])])
  const done = await until(d, (s) => !s.deck && !s.pile?.count)
  assert.equal(done.deck, null)
  assert.ok(!done.pile?.count)
})
