/**
 * What the deck says when core refuses an answer for a named reason (card-answer R3.2), black box in the live deck page
 * (./support/deck-live.mjs), from the requirement alone: a 400 whose reason is approve-not-clicked or file-unavailable shows
 * a sentence of its own in en and zh, not the generic one, still followed by the code as today; any other reason, or none,
 * keeps today's text.
 * Technique: DT REFUSAL-DT-01 (language × reason → the refused card's line).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { deckFrame, entryKey, free, qCard } from './support/deck-cards.mjs'
import { deckCase, openedWith, show, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

const CODE = 'invalid-arguments'
/** Today's generic sentence and how a code follows a sentence, by language. */
const GENERIC = Object.freeze({ en: 'Fishball could not use that request.', zh: 'Fishball 无法处理这个请求。' })
const CODE_TAIL = Object.freeze({ en: ' (' + CODE + ')', zh: '（' + CODE + '）' })
const HAN = /\p{Script=Han}/u
const NAMED = Object.freeze(['approve-not-clicked', 'file-unavailable'])
/** An answer refused 400 with `reason` (undefined: none); the refusal lines the card then shows. */
async function refusedWith(t, lang, reason) {
  const card = qCard([free('q', 'FBTEST-REFUSAL notes?')])
  const d = await opened(t, deckFrame([card]), { lang })
  await d.reply({ status: 400, json: { ok: false, code: CODE, ...(reason === undefined ? {} : { reason }) } })
  await d.setDraft('FBTEST an answer')
  await d.enter()
  const s = await until(d, (x) => x.deck?.front?.key === entryKey(card) && (x.deck.front.refused ?? []).length > 0)
  return s.deck.front.refused
}
for (const lang of ['en', 'zh']) {
  deckCase('REFUSAL-DT-01', lang + ', the named reasons', 'R3.2 (' + lang + '): an answer refused 400 with reason ' + NAMED.join(' / ') + ' → each a sentence of its own, not ' + show(GENERIC[lang]) + ', followed by the code', async (t) => {
    const sentences = []
    for (const reason of NAMED) {
      const lines = await refusedWith(t, lang, reason)
      assert.equal(lines.length, 1, reason + ': one line: ' + show(lines))
      const [line] = lines
      assert.ok(line.endsWith(CODE_TAIL[lang]), reason + ': the code after the sentence: ' + line)
      const sentence = line.slice(0, -CODE_TAIL[lang].length)
      assert.ok(sentence.trim() !== '' && !line.includes(GENERIC[lang]), reason + ': a sentence of its own: ' + line)
      assert.equal(HAN.test(sentence), lang === 'zh', reason + ': in ' + lang + ': ' + line)
      assert.equal(line.includes(reason), false, reason + ': the reason is not shown raw: ' + line)
      sentences.push(sentence)
    }
    assert.equal(new Set(sentences).size, NAMED.length, 'one sentence per reason')
  })
  for (const reason of [undefined, 'fbtest-unknown-reason', 'toString']) {
    deckCase('REFUSAL-DT-01', lang + ', reason ' + (reason ?? 'none'), 'R3.2 (' + lang + '): an answer refused 400 with ' + (reason === undefined ? 'no reason' : 'the unknown reason ' + reason) + ' → today\'s text exactly', async (t) => {
      assert.deepEqual(await refusedWith(t, lang, reason), [GENERIC[lang] + CODE_TAIL[lang]])
    })
  }
}
