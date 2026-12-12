// The deck exposes kindOf through each projected entry, and both tags use the same copy key.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { caseTest } from 'fishball-test-helpers/cases'
import { deckFrame, qCard, single } from './support/deck-cards.mjs'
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

caseTest('NOTICE-CARD-MODEL-DT-01', 'mixed card', 'Only the question flagged notice:true is a notice, even with identical 收到 options', () => {
  const { entriesOf } = partOf('client.asks-model.js', { ASKS_UI })
  const plain = single('plain', 'FBTEST Build complete.', ['收到'])
  const notice = { ...plain, id: 'flagged', notice: true }
  const frame = deckFrame([qCard([plain, notice])])
  const entries = entriesOf(frame, frame.managerSessionId)
  assert.deepEqual(Object.fromEntries(entries.map((e) => [e.question.id, e.kind])), { plain: 'ask', flagged: 'notice' })
})

for (const [lang, tag] of [['en', 'Notice'], ['zh', '通知']]) {
  caseTest('NOTICE-CARD-MODEL-EP-01', lang, 'Notice tag in ' + lang + ' reads ' + tag, () => {
    assert.equal(COPY[lang]['kind.notice'], tag)
  })
}
for (const [kind, ink] of Object.entries(INK)) {
  caseTest('NOTICE-CARD-MODEL-EP-02', kind, 'Deck kindInk for ' + kind + ' uses ' + ink, () => {
    assert.equal(ASKS_UI.kindInk[kind], ink)
  })
}
