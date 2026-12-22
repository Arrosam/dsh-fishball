/**
 * RV2-R2 (the review of 5954a1130, N2), the page's half: what the question deck does after an answer whose round goes on.
 * Core answers an owner's direct (escalated) question at once and says `closed: false`, because the round did not end and the
 * next cards of that session come in it (core's half: asks/project-cards-p3.test.mjs RV2-R2). Black box on the live deck page:
 * in the same tab, without a reload, each later card of that session under the same round id, a question and a high-risk
 * approval, has its options enabled and is posted once, for main's, a Project's and a Task's deck; the page posts nothing of
 * its own meanwhile. Control: a round it was told is closed stays locked until the next round id. Techniques: DT (issuer x
 * reply), ST (answered -> empty -> later card).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { MANAGER, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, confirmBy, deckCase, pick, show, sleep, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())

const PROJECT = Object.freeze({ id: 'p_fbtest_round', sessionId: 'fbtest-round-project' })
const ISSUERS = Object.freeze([
  ['main', { sessionId: MANAGER }, MANAGER, { projectId: 'p_default' }],
  ['a Project', { sessionId: PROJECT.sessionId, projectId: PROJECT.id }, PROJECT.sessionId, {}],
  ['a Task', { sessionId: 'fbtest-round-task', taskId: 'T-ROUND', projectId: 'p_default' }, MANAGER, {}],
])
const reply = (closed) => ({ status: 200, json: { ok: true, queued: true, closed } })
const AT = Date.UTC(2026, 11, 23, 9, 0)
const posts = (d) => d.run('deckProbe.posts.length')

for (const [who, issuer, viewer, extra] of ISSUERS) deckCase('RV2-R2-PAGE-DT-01', who, 'after an answer with closed:false, later cards of the same session under the same round id (a question, a high-risk approval) are enabled and each posted once; nothing else is posted', async (t) => {
  const round = 'fbtest-round-' + issuer.sessionId + '.1'
  const frame = (cards) => ({
    managerSessionId: MANAGER, deckId: issuer.sessionId === MANAGER ? round : 'fbtest-round-main.9', queuedCount: 0, cards,
    decks: cards.length ? [{ ...issuer, deckId: round, queuedCount: 0 }] : [], projects: [{ id: PROJECT.id, parent_project_id: null, projectSessionId: PROJECT.sessionId }],
  })
  const later = [
    qCard([single('q1', 'FBTEST a later question?', ['yes', 'no'])], { ...issuer, askedAt: AT + 60_000 }),
    qCard([{ ...single('q1', 'FBTEST allow the high-risk request?', ['yes', 'no']), options: [{ label: 'yes', approve: true }, { label: 'no' }], choiceRequired: true }], { ...issuer, askedAt: AT + 120_000 }),
  ]
  const d = await live.open(t, { width: 760, session: viewer })
  await d.deliver(frame([qCard([single('q1', 'FBTEST escalated?', ['yes', 'no'])], { ...issuer, ...extra, askedAt: AT, source: 'fishball-taskboard:feedback' })]))
  await d.openDeck()
  await d.reply(reply(false))
  await pick(d, ['yes'])
  await confirmBy(d, () => d.enter())
  await untilValue(() => posts(d), (n) => n === 1)
  await d.deliver(frame([]))
  await sleep(QUIET_MS)
  for (const [i, card] of later.entries()) {
    await d.deliver(frame([card]))
    await sleep(QUIET_MS)
    if (!(await d.state()).deck) await d.openDeck()
    const s = await until(d, (now) => now.deck !== null && now.deck.front !== null)
    assert.deepEqual(s.deck.front.options.map((o) => Boolean(o.disabled)), [false, false], 'card ' + (i + 1) + ' is answerable: ' + show(s.deck.front.options))
    assert.equal(await posts(d), i + 1, 'nothing posted by itself')
    await d.reply(reply(false))
    await pick(d, ['yes'])
    await confirmBy(d, () => d.enter())
    assert.equal(await untilValue(() => posts(d), (n) => n === i + 2), i + 2, 'card ' + (i + 1) + ' is posted once')
    await d.deliver(frame([]))
    await sleep(QUIET_MS)
  }
})

deckCase('RV2-R2-PAGE-ST-01', 'control', 'a round the page was told is closed keeps its later card locked; the next round id frees it', async (t) => {
  const frame = (cards, deckId) => ({ managerSessionId: MANAGER, deckId, queuedCount: 0, cards, decks: cards.length ? [{ sessionId: MANAGER, deckId, queuedCount: 0 }] : [] })
  const card = (text, minutes) => qCard([single('q1', text, ['yes', 'no'])], { askedAt: AT + minutes * 60_000 })
  const d = await live.open(t, { width: 760 })
  await d.deliver(frame([card('FBTEST first?', 0)], 'fbtest-round-c.1'))
  await d.openDeck()
  await d.reply(reply(true))
  await pick(d, ['yes'])
  await confirmBy(d, () => d.enter())
  const next = card('FBTEST next?', 1)
  for (const [deckId, locked] of [['fbtest-round-c.1', true], ['fbtest-round-c.2', false]]) {
    await d.deliver(frame([next], deckId))
    await sleep(QUIET_MS)
    if (!(await d.state()).deck) await d.openDeck()
    const s = await until(d, (now) => now.deck !== null && now.deck.front !== null)
    assert.deepEqual(s.deck.front.options.map((o) => Boolean(o.disabled)), [locked, locked], deckId)
  }
})
