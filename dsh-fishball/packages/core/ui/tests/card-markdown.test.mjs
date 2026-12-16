// Opening a card whose Markdown holds a language-tagged fenced code block (or a footnote) must not throw: DSH's
// MarkdownText requires its labels, and a throw in the dock slot drops the whole deck.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { deckCase, until } from './support/deck-steps.mjs'
import { HOOK, deckFrame, free, qCard, single } from './support/deck-cards.mjs'

const live = deckLive()
after(() => live.stop())

const FENCED = Object.freeze({
  context: 'FBTEST context\n\n```js\nconst a = 1\n```\n\nSee note[^1].\n\n[^1]: FBTEST note',
  detail: 'FBTEST detail\n\n```python\nprint(1)\n```',
})
const markdownLabels = (d) => d.run('[...document.querySelectorAll(' + JSON.stringify(HOOK.front + ' [data-fbtest-markdown]') + ')].map((n) => ({ code: n.getAttribute("data-fbtest-code-label"), footnotes: n.getAttribute("data-fbtest-footnotes-label") }))')

const ROWS = Object.freeze({
  'choice question': single('fenced', 'FBTEST pick one', ['Yes', 'No'], { detail: FENCED.detail }),
  'free-text question': free('fenced-free', 'FBTEST say anything', { detail: FENCED.detail }),
})

for (const [row, question] of Object.entries(ROWS)) {
  deckCase('CARD-MARKDOWN-EP-01', row, 'Opening a card with fenced code in its context and detail draws the front card with DSH Markdown labels', async (t) => {
    const d = await live.open(t)
    await d.deliver(deckFrame([qCard([question], { context: FENCED.context })]))
    await d.openDeck()
    const s = await until(d, (state) => state.deck?.front)
    assert.ok(s.deck.front.context.includes('FBTEST context'), s.deck.front.context)
    assert.ok(s.deck.front.detail.includes('FBTEST detail'), s.deck.front.detail)
    const labels = await markdownLabels(d)
    // The context piece carries a fence and a footnote, the detail a fence: each reached the renderer with its words.
    assert.equal(labels.filter((l) => l.code).length, 2, JSON.stringify(labels))
    assert.equal(labels.filter((l) => l.footnotes).length, 1, JSON.stringify(labels))
    assert.deepEqual(await d.errors(), [])
  })
}
