/**
 * Answers sent from DSH's composer (approach D, the owner, 2026-12-11): the browser deck writes an answer block at
 * the start of DSH's composer draft and the owner sends it as ONE ordinary user message (source {kind: 'user'}, no
 * principal); core settles the cards from that admitted message. Black box, from the lead's requirements C1–C4 only,
 * over the public exports: createQuestionCards(…).list / answer / useApproval / toolFor / withdrawToolFor and
 * createWaitingRows(…).register (src/asks/questions.js, src/asks/waiting.js).
 *
 * C1 block: '[ask:<cardId>/<encodeURIComponent(questionId)>] <question>' then the answer lines; '[skip]' (trimmed)
 *    = skipped; a '[/ask]' line ends the block, text after it is the owner's own; a section runs to the next header,
 *    '[/ask]' or the end, trimmed; an undecodable question id drops its section; text blocks are joined with "\n".
 * C2 only an ADMITTED owner message in the manager session settles; a principal never; core's own replies (text with
 *    'Fishball question card answer: ') are not composer messages. The card must exist, be unsettled and the
 *    manager's; the question still pending. Single: a label (trimmed) selects it; multi_select: ', '-separated labels
 *    select them (option order, distinct); otherwise custom text. Empty → pending. First section for a question wins.
 *    answeredIds / skippedIds; a card with every question answered or withdrawn settles; an approve option approves.
 * C3 projected cards: onAnswer({cardId, questionId, selected, custom}) before recording; '[skip]' ignored; listed with
 *    requiresAnswer: true and source.
 * C7 (the lead, after review): a projected section that cannot settle (onAnswer throws, provider gone) is given back on
 *    its card as returnedAnswers [{id, selected, custom?, returnedAt}], listed again; other cards of the message settle.
 * A1 (the owner, 2026-12-11: "如果当前界面展开了卡，那就回答那个卡，如果没展开卡，那就正常发消息，不对任何卡片产生影响。";
 *    replaces C4's fallback): an owner message with NO header line settles NOTHING — no card or question changes,
 *    whatever cards are pending (own or projected) and whatever its text; it is an ordinary message to Fishball.
 *    Messages with header lines are unchanged: each section answers the question it names, a header with nothing
 *    under it answers nothing, text after [/ask] is the owner's own. A4/A8 (the deck's open header): the expanded
 *    card's header is the block's last section and has no [/ask]: everything after it is that answer; with nothing
 *    under it, nothing.
 * A2 ask_user's description (QUESTION_CARD.description) says a message without the block answers nothing, and no
 *    longer that it answers every pending question.
 *
 * Observed: the listed pending questions (list), ask_user_withdraw naming the questions (reports answered / skipped; a final
 * observation, as it withdraws any still pending), useApproval, and a recording provider's onAnswer calls (the only public view of selected /
 * custom). The live manager is a stand-in whose watchers the case drives with admitted user/message events.
 *
 * Techniques: EP (answer partitions single / multi), BVA (empty, blank, [skip] with spaces, header without question
 * text, text right after [/ask], the open header with nothing / something under it), DT (source × session × prefix; card /
 * question state; message without a header × pending cards), ST (a card answered over several messages, a message
 * without a header between them; approval given → used).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { AGENT, FIXTURE, SUBJECT } from './constants.mjs'
import { AdmittingManager, json, row, turns, worldFor } from './world.mjs'

/** The requirements' words (C1–C4). */
const COMPOSER = Object.freeze({
  end: '[/ask]',
  skip: '[skip]',
  lineJoin: '\n',
  replyPrefix: 'Fishball question card answer: ',
  owner: Object.freeze({ kind: 'user' }),
  nonOwner: Object.freeze({ kind: 'user', principal: Object.freeze({ kind: 'agent', id: 'fbtest-other-caller' }) }),
  waiting: path.join(SUBJECT.packageDir, 'src', 'asks', 'waiting.js'),
  /** X2: core's parser of the composer block (composerSections / composerAnswer). */
  answerModule: path.join(SUBJECT.packageDir, 'src', 'asks', 'composer-answer.js'),
  source: 'fbtest-taskboard',
})
/**
 * A2's prose: the description says a message without the block answers nothing (any of these phrasings), and no
 * longer that such a message answers the pending questions (every / all of them, as free text).
 */
const DESCRIPTION = Object.freeze({
  answersNothing: /\bwithout (?:that|the|an?) (?:answer )?block\b[^.]*\b(?:answers|settles) (?:nothing|none|no question)/i,
  oldFallback: /\bwithout (?:that|the) block\b[^.]*\b(?:answers? (?:every|all|them all)|as free text)\b/i,
  constants: path.join(SUBJECT.packageDir, 'src', 'asks', 'constants.js'),
})
/** Fixture questions. */
const Q = Object.freeze({
  single: Object.freeze({ id: 'fbtest-cmp-branch', question: 'FBTEST Which branch?', options: Object.freeze([{ label: 'Preview' }, { label: 'Stable' }]) }),
  multi: Object.freeze({ id: 'fbtest-cmp-checks', question: 'FBTEST Which checks?', multi_select: true, options: Object.freeze([{ label: 'Lint' }, { label: 'Unit' }, { label: 'Docs' }]) }),
  free: Object.freeze({ id: 'fbtest-cmp-notes', question: 'FBTEST Any notes?' }),
  size: Object.freeze({ id: 'fbtest-cmp-size', question: 'FBTEST Which size?', options: Object.freeze([{ label: 'Small' }, { label: 'Large' }]) }),
  extra: Object.freeze({ id: 'fbtest-cmp-extra', question: 'FBTEST Anything else?' }),
  approve: Object.freeze({ id: 'fbtest-cmp-approve', question: 'FBTEST Allow the deploy?', request: Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '7'.repeat(32) }),
    options: Object.freeze([{ label: 'Approve', approve: true }, { label: 'Decline' }]) }),
})
const NOT_APPROVED = 'user-approval-not-given'
/** D1: the refusal's reason field (QUESTION_CARD.refusedReason) and a reason as the Task Board words them (test data). */
const REFUSED = Object.freeze({ field: 'reason', reason: '未完成：会话 fbtest worker 正在工作（running），请在它空闲后重试。' })

const header = (cardId, questionId, question = 'FBTEST the question') => '[ask:' + cardId + '/' + encodeURIComponent(questionId) + ']' + (question === '' ? '' : ' ' + question)
/** A block of [cardId, questionId, answer] sections, ended by [/ask], then 'after' (the owner's own text). */
const block = (sections, after) => [...sections.flatMap(([cardId, questionId, answer]) => [header(cardId, questionId), answer]), COMPOSER.end, ...(after === undefined ? [] : [after])].join(COMPOSER.lineJoin)
const textContent = (text) => [{ type: 'text', text }]
const IMAGE = Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' })

/** The live manager stand-in whose watchers also hear any admitted user/message (the owner's composer sends). */
class ComposerManager extends AdmittingManager {
  #watchers = new Set()
  #seq = 0
  watch(fn) {
    this.#watchers.add(fn)
    const off = super.watch(fn)
    return () => { this.#watchers.delete(fn); off() }
  }
  /** DSH admits a user message with 'content' (text or blocks) from 'source' into session 'sessionId'. */
  admitMessage(content, { source = COMPOSER.owner, sessionId = FIXTURE.managerSession } = {}) {
    this.#seq += 1
    const data = { id: 'fbtest-composer-' + this.#seq, role: AGENT.userRole, source, content: typeof content === 'string' ? textContent(content) : content }
    const event = { type: AGENT.event.admitted, data }
    for (const fn of [...this.#watchers]) fn({ id: sessionId }, event)
  }
}

/**
 * An amenity's question source: its live cards, and every onAnswer it received (JSON copies). `fail()` → falsy: the
 * answer is taken; true: onAnswer throws a plain Error; an Error: onAnswer throws that one (D1: it may carry a reason).
 */
function questionSource(cards, { fail = () => false } = {}) {
  let live = cards.map((card) => ({ askedAt: 1, ...card }))
  const calls = []
  return {
    calls,
    list: () => live,
    async onAnswer(answer) {
      calls.push(JSON.parse(json(answer)))
      const refusal = fail()
      if (refusal instanceof Error) throw refusal
      if (refusal) throw new Error('fbtest: the provider refused the answer')
      live = live.filter(({ cardId }) => cardId !== answer.cardId)
    },
  }
}

let waitingModule
/**
 * The cards with a ComposerManager, the real waiting rows as their projected sources, and an ownership switch
 * (w.own(false): the manager was replaced). w.say(content, options) has DSH admit one message and waits until the
 * cards handled it (useApproval queues behind it).
 */
async function composerWorld(t) {
  const agent = new ComposerManager()
  const { createWaitingRows } = (waitingModule ??= await importBound(COMPOSER.waiting))
  const waiting = createWaitingRows({ watchRows: () => () => {} })
  let owned = true
  const w = await worldFor(t, { agent, cards: {
    waiting: () => waiting, managerSessionId: () => FIXTURE.managerSession, ownsSession: (id) => owned && id === FIXTURE.managerSession,
  } })
  const drain = async () => { await turns(); await w.questions.useApproval({ cardId: FIXTURE.unknownCard, questionId: Q.free.id }, Q.approve.request); await turns() }
  return Object.assign(w, {
    agent,
    own: (value) => { owned = value },
    async say(content, options) { agent.admitMessage(content, options); await drain() },
    /** Registers an amenity with projected question cards; returns its source and the disposer. */
    project(cards, options) {
      const source = questionSource(cards, options)
      let armed = false
      // goneWhileSettling(): the provider unregisters right after core next reads its cards (C7: gone by the time
      // core settles a section the message's cards were read for).
      const list = () => { const items = source.list(); if (armed) { armed = false; dispose() } return items }
      const dispose = waiting.register(COMPOSER.source, { list: () => [], onChange: () => () => {}, questions: { list, onAnswer: source.onAnswer } })
      return { source, dispose, goneWhileSettling: () => { armed = true } }
    },
    pending: (cardId) => (w.questions.list().find((card) => card.cardId === cardId)?.questions ?? []).map(({ id }) => id),
    /** C7 / D1: the listed card's returnedAnswers without their returnedAt (each checked to be a time); a reason stays. */
    returned(cardId) {
      const items = w.questions.list().find((card) => card.cardId === cardId)?.returnedAnswers ?? []
      for (const item of items) assert.ok(Number.isFinite(item.returnedAt), 'returnedAt must be a time: ' + json(item))
      return items.map(({ returnedAt, ...answer }) => answer)
    },
    /**
     * answered / skipped among 'ids' as ask_user_withdraw reports them (disjoint: a skip is only skipped). A final observation: any of 'ids' still
     * pending is withdrawn by it.
     */
    async settled(cardId, ids) {
      const out = await w.withdraw(cardId, ids)
      assert.equal(out?.ok, true, 'withdraw report: ' + json(out))
      return { answered: [...out.answered].sort(), skipped: [...out.skipped].sort() }
    },
  })
}
const sorted = (ids) => [...ids].sort()
/** A projected card holding one question. */
const projectedCard = (cardId, question) => ({ cardId, question })
const P = Object.freeze({ card: 'fbtest-tb-review-1', other: 'fbtest-tb-review-2' })

/** The projected provider's onAnswer for 'answer' to 'question' (the one public view of selected / custom). */
async function projectedAnswer(t, question, answer) {
  const w = await composerWorld(t)
  const { source } = w.project([projectedCard(P.card, question)])
  await w.say(block([[P.card, question.id, answer]]))
  return { w, calls: source.calls }
}

export function registerComposerAnswerCases() {
  // ============================================================== C2: what an answer selects (EP)
  for (const [label, answer, expected] of [
    ['a label', 'Stable', { selected: ['Stable'] }],
    ['a label with spaces and blank lines around it (trimmed)', '  Stable  \n\n', { selected: ['Stable'] }],
    ['another case of a label (not a label)', 'stable', { selected: [], custom: 'stable' }],
    ['two labels on a single-choice question', 'Stable, Preview', { selected: [], custom: 'Stable, Preview' }],
    ['free text', 'FBTEST ship it tomorrow', { selected: [], custom: 'FBTEST ship it tomorrow' }],
    ['several lines of free text', 'FBTEST line one\nFBTEST line two', { selected: [], custom: 'FBTEST line one\nFBTEST line two' }],
  ]) {
    row('CARD-COMPOSER-EP-01', 'single ' + label, 'single-choice: answer ' + json(answer) + ' → onAnswer ' + json(expected), async (t) => {
      const { calls } = await projectedAnswer(t, Q.single, answer)
      assert.deepEqual(calls, [{ cardId: P.card, questionId: Q.single.id, ...expected }])
    })
  }
  for (const [label, answer, expected] of [
    ['one label', 'Unit', { selected: ['Unit'] }],
    ['two labels out of option order', 'Docs, Lint', { selected: ['Lint', 'Docs'] }],
    ['every label', 'Lint, Unit, Docs', { selected: ['Lint', 'Unit', 'Docs'] }],
    ['a repeated label (distinct)', 'Lint, Lint', { selected: ['Lint'] }],
    ['a label beside a non-label', 'Lint, Benchmarks', { selected: [], custom: 'Lint, Benchmarks' }],
    ['labels joined by "," without the space', 'Lint,Unit', { selected: [], custom: 'Lint,Unit' }],
  ]) {
    row('CARD-COMPOSER-EP-02', 'multi ' + label, 'multi_select: answer ' + json(answer) + ' → onAnswer ' + json(expected), async (t) => {
      const { calls } = await projectedAnswer(t, Q.multi, answer)
      assert.deepEqual(calls, [{ cardId: P.card, questionId: Q.multi.id, ...expected }])
    })
  }

  // ============================================================== C1: the block's boundaries (BVA)
  for (const [label, answer] of [['empty', ''], ['blank lines', '   \n \t ']]) {
    row('CARD-COMPOSER-BVA-01', label + ' answer', 'a section with an ' + label + ' answer leaves its question pending (own and projected); its sibling still settles', async (t) => {
      const w = await composerWorld(t)
      const cardId = await w.ask(Q.free, Q.extra)
      const { source } = w.project([projectedCard(P.card, Q.single)])
      await w.say(block([[cardId, Q.free.id, answer], [cardId, Q.extra.id, 'FBTEST done'], [P.card, Q.single.id, answer]]))
      assert.deepEqual(w.pending(cardId), [Q.free.id])
      assert.deepEqual(await w.settled(cardId, [Q.extra.id]), { answered: [Q.extra.id], skipped: [] })
      assert.deepEqual(source.calls, [])
      assert.deepEqual(w.pending(P.card), [Q.single.id])
    })
  }
  row('CARD-COMPOSER-BVA-02', 'skip', '"[skip]" and " [skip] " (trimmed) skip their questions; "[skip] later" is free text, not a skip', async (t) => {
    const w = await composerWorld(t)
    const cardId = await w.ask(Q.free, Q.extra, Q.single)
    await w.say(block([[cardId, Q.free.id, COMPOSER.skip], [cardId, Q.extra.id, '  ' + COMPOSER.skip + '  '], [cardId, Q.single.id, COMPOSER.skip + ' later']]))
    assert.deepEqual(await w.settled(cardId, [Q.free.id, Q.extra.id, Q.single.id]), { answered: [Q.single.id], skipped: sorted([Q.free.id, Q.extra.id]) })
    assert.deepEqual(w.pending(cardId), [])
  })
  row('CARD-COMPOSER-BVA-03', 'after [/ask]', 'the text right after [/ask] is the owner\'s own: it is not part of the last answer, and a header after [/ask] answers nothing', async (t) => {
    const w = await composerWorld(t)
    const own = await w.ask(Q.free, Q.extra)
    const { source } = w.project([projectedCard(P.card, Q.single)])
    const after = 'FBTEST my own words\n' + header(own, Q.extra.id) + '\nFBTEST not an answer'
    await w.say(block([[P.card, Q.single.id, 'Stable']], after))
    assert.deepEqual(source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Stable'] }], 'the answer must stop at [/ask]')
    assert.deepEqual(w.pending(own), [Q.free.id, Q.extra.id], 'a header after [/ask] answered')
  })
  row('CARD-COMPOSER-BVA-04', 'sections and headers', 'each section runs to the next header; a header without question text still names its question; [/ask] with spaces ends the block; no [/ask] runs to the end', async (t) => {
    const w = await composerWorld(t)
    const { source } = w.project([projectedCard(P.card, Q.single), projectedCard(P.other, Q.free)])
    const text = [header(P.card, Q.single.id, ''), 'Preview', header(P.other, Q.free.id), 'FBTEST a', 'FBTEST b', '  ' + COMPOSER.end + '  ', 'FBTEST own'].join(COMPOSER.lineJoin)
    await w.say(text)
    assert.deepEqual(source.calls, [
      { cardId: P.card, questionId: Q.single.id, selected: ['Preview'] },
      { cardId: P.other, questionId: Q.free.id, selected: [], custom: 'FBTEST a\nFBTEST b' },
    ])
    const w2 = await composerWorld(t)
    const second = w2.project([projectedCard(P.card, Q.free)])
    await w2.say(header(P.card, Q.free.id) + '\nFBTEST to the end\n')
    assert.deepEqual(second.source.calls, [{ cardId: P.card, questionId: Q.free.id, selected: [], custom: 'FBTEST to the end' }])
  })
  row('CARD-COMPOSER-BVA-05', 'blocks joined', 'the message\'s text blocks are joined with a line break (an image block between them is not text): a header in one block and its answer in the next settle', async (t) => {
    const w = await composerWorld(t)
    const { source } = w.project([projectedCard(P.card, Q.single)])
    await w.say([{ type: 'text', text: header(P.card, Q.single.id) }, IMAGE, { type: 'text', text: 'Stable' }, { type: 'text', text: COMPOSER.end }])
    assert.deepEqual(source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Stable'] }])
  })
  row('CARD-COMPOSER-EP-03', 'question ids', 'an encoded question id (space, slash, bracket, percent) is decoded and settles its question; an undecodable one drops its section (never read raw): nothing settles', async (t) => {
    const odd = { id: 'fbtest a/b]c%', question: 'FBTEST Odd id?' }
    const raw = { id: '%E0', question: 'FBTEST Raw id?' }
    const w = await composerWorld(t)
    const cardId = await w.ask(odd, raw)
    await w.say(block([[cardId, odd.id, 'FBTEST decoded']]))
    assert.deepEqual(w.pending(cardId), [raw.id])
    await w.say(['[ask:' + cardId + '/' + raw.id + '] FBTEST Raw id?', 'FBTEST raw', COMPOSER.end].join(COMPOSER.lineJoin))
    assert.deepEqual(w.pending(cardId), [raw.id], 'an undecodable id was read raw')
  })

  // ============================================================== C2: which messages settle (DT)
  const replyText = COMPOSER.replyPrefix + json({ cards: [] })
  for (const [label, options, withPrefix, settles] of [
    ['owner, manager session', {}, false, true],
    ['non-owner (agent principal)', { source: COMPOSER.nonOwner }, false, false],
    ['principal kind owner', { source: { kind: 'user', principal: { kind: 'owner' } } }, false, false],
    ['empty principal object', { source: { kind: 'user', principal: {} } }, false, false],
    ['not a user source (schedule)', { source: { kind: 'schedule' } }, false, false],
    ['owner, another session', { sessionId: FIXTURE.otherSession }, false, false],
    ['owner, text carrying the reply prefix', {}, true, false],
  ]) {
    row('CARD-COMPOSER-DT-01', label, label + ': a block answering the card ' + (settles ? 'settles it' : 'settles nothing'), async (t) => {
      const w = await composerWorld(t)
      const cardId = await w.ask(Q.free)
      await w.say(block([[cardId, Q.free.id, 'FBTEST answer']], withPrefix ? replyText : undefined), options)
      assert.deepEqual(w.pending(cardId), settles ? [] : [Q.free.id])
      assert.deepEqual(await w.settled(cardId, [Q.free.id]), { answered: settles ? [Q.free.id] : [], skipped: [] })
    })
    // A1: without a header line nothing settles, whoever sends it (the owner included).
    row('CARD-COMPOSER-DT-01', label + ', no block', label + ': a message without a header line settles nothing', async (t) => {
      const w = await composerWorld(t)
      const cardId = await w.ask(Q.free)
      await w.say(withPrefix ? 'FBTEST words\n' + replyText : 'FBTEST plain words', options)
      assert.deepEqual(w.pending(cardId), [Q.free.id])
      assert.deepEqual(await w.settled(cardId, [Q.free.id]), { answered: [], skipped: [] })
    })
  }

  row('CARD-COMPOSER-DT-02', 'card and question state', 'unknown card, withdrawn question, answered question and settled card: their sections settle nothing and change nothing; a valid sibling section in the same message still settles', async (t) => {
    const w = await composerWorld(t)
    const cardId = await w.ask(Q.free, Q.extra, Q.single)
    await w.withdraw(cardId, [Q.extra.id])
    await w.say(block([[cardId, Q.free.id, 'FBTEST first']]))
    assert.deepEqual(w.pending(cardId), [Q.single.id])
    // free: already answered; extra: withdrawn; an unknown card; single: valid.
    await w.say(block([[FIXTURE.unknownCard, Q.free.id, 'FBTEST x'], [cardId, Q.free.id, COMPOSER.skip], [cardId, Q.extra.id, 'FBTEST late'], [cardId, Q.single.id, 'Preview']]))
    const report = await w.withdraw(cardId, [Q.free.id, Q.extra.id, Q.single.id])
    assert.deepEqual({ answered: sorted(report.answered), skipped: report.skipped, withdrawn: report.withdrawn }, { answered: sorted([Q.free.id, Q.single.id]), skipped: [], withdrawn: [Q.extra.id] })
    assert.deepEqual(w.questions.list(), [], 'every question answered or withdrawn: the card settles')
    // A settled card: a later section changes nothing (still not skipped).
    await w.say(block([[cardId, Q.single.id, COMPOSER.skip]]))
    assert.deepEqual((await w.withdraw(cardId, [Q.single.id])).skipped, [])
  })
  row('CARD-COMPOSER-DT-02', 'replaced manager', 'a card of a session that is no longer the manager is not settled by a block; once it is the manager again its question is still pending', async (t) => {
    const w = await composerWorld(t)
    const cardId = await w.ask(Q.free)
    w.own(false)
    await w.say(block([[cardId, Q.free.id, 'FBTEST stale']]))
    w.own(true)
    assert.deepEqual(w.pending(cardId), [Q.free.id])
  })
  row('CARD-COMPOSER-DT-02', 'queued', 'a projected question whose answer is queued (sent through the answer route, not yet admitted) is not answered by a block: onAnswer is not called for it', async (t) => {
    const w = await composerWorld(t)
    const { source } = w.project([projectedCard(P.card, Q.single)])
    assert.deepEqual(await w.questions.answer([{ cardId: P.card, answers: [{ id: Q.single.id, selected: ['Preview'] }] }]), { ok: true })
    await w.say(block([[P.card, Q.single.id, 'Stable']]))
    assert.deepEqual(source.calls, [], 'a queued question was answered again from the composer')
  })
  row('CARD-COMPOSER-DT-03', 'first section wins', 'two sections naming one question: the first one\'s answer is used, once', async (t) => {
    const w = await composerWorld(t)
    const { source } = w.project([projectedCard(P.card, Q.single)])
    await w.say(block([[P.card, Q.single.id, 'Stable'], [P.card, Q.single.id, 'Preview']]))
    assert.deepEqual(source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Stable'] }])
    const own = await composerWorld(t)
    const cardId = await own.ask(Q.free)
    await own.say(block([[cardId, Q.free.id, 'FBTEST answer'], [cardId, Q.free.id, COMPOSER.skip]]))
    assert.deepEqual(await own.settled(cardId, [Q.free.id]), { answered: [Q.free.id], skipped: [] })
  })

  // ============================================================== C2: a card over several messages (ST)
  row('CARD-COMPOSER-ST-01', 'answered over messages', 'pending → one answered → one skipped (the rest still listed) → the last answered: the card settles; the report keeps answered and skipped', async (t) => {
    const w = await composerWorld(t)
    const cardId = await w.ask(Q.single, Q.multi, Q.free)
    await w.say(block([[cardId, Q.single.id, 'Stable']]))
    assert.deepEqual(w.pending(cardId), [Q.multi.id, Q.free.id])
    await w.say(block([[cardId, Q.multi.id, COMPOSER.skip]]))
    assert.deepEqual(w.pending(cardId), [Q.free.id])
    await w.say(block([[cardId, Q.free.id, 'FBTEST notes']], 'FBTEST and also something for you'))
    assert.deepEqual(w.questions.list(), [])
    assert.deepEqual(await w.settled(cardId, [Q.single.id, Q.multi.id, Q.free.id]), { answered: sorted([Q.single.id, Q.free.id]), skipped: [Q.multi.id] })
  })
  row('CARD-COMPOSER-ST-01', 'two cards in one message', 'one message with sections for two cards settles both', async (t) => {
    const w = await composerWorld(t)
    const a = await w.ask(Q.free)
    const b = await w.ask(Q.single)
    await w.say(block([[b, Q.single.id, 'Preview'], [a, Q.free.id, 'FBTEST a']]))
    assert.deepEqual(w.questions.list(), [])
  })
  for (const [label, text, approved] of [
    ['the approve label', (cardId) => block([[cardId, Q.approve.id, 'Approve']]), true],
    ['the approve label, padded', (cardId) => block([[cardId, Q.approve.id, '  Approve ']]), true],
    ['the other label', (cardId) => block([[cardId, Q.approve.id, 'Decline']]), false],
    ['free text naming it', (cardId) => block([[cardId, Q.approve.id, 'Approve please']]), false],
    ['skipped', (cardId) => block([[cardId, Q.approve.id, COMPOSER.skip]]), false],
  ]) {
    row('CARD-COMPOSER-ST-02', label, 'an approve question answered with ' + label + ' → useApproval ' + (approved ? 'ok, then refused as used' : NOT_APPROVED), async (t) => {
      const w = await composerWorld(t)
      const cardId = await w.ask(Q.approve)
      await w.say(text(cardId))
      assert.deepEqual(w.pending(cardId), [], 'the question must be settled')
      const ref = { cardId, questionId: Q.approve.id }
      const first = await w.questions.useApproval(ref, Q.approve.request)
      if (!approved) return assert.deepEqual({ ok: first.ok, code: first.code }, { ok: false, code: NOT_APPROVED })
      assert.equal(first.ok, true, json(first))
      assert.equal((await w.questions.useApproval(ref, Q.approve.request)).ok, false, 'one approval approves once')
    })
  }

  // ============================================================== C3: projected cards
  row('CARD-COMPOSER-EP-04', 'projected listing', 'a projected card is listed with requiresAnswer: true and its source; a block answer reaches onAnswer with {cardId, questionId, selected, custom} and the card leaves the list', async (t) => {
    const w = await composerWorld(t)
    const { source } = w.project([projectedCard(P.card, Q.free)])
    const card = w.questions.list().find((item) => item.cardId === P.card)
    assert.ok(card, 'the projected card is listed: ' + json(w.questions.list()))
    assert.equal(card.requiresAnswer, true)
    assert.equal(card.source, COMPOSER.source)
    await w.say(block([[P.card, Q.free.id, 'FBTEST looks good']]))
    assert.deepEqual(source.calls, [{ cardId: P.card, questionId: Q.free.id, selected: [], custom: 'FBTEST looks good' }])
    assert.deepEqual(w.pending(P.card), [])
  })
  row('CARD-COMPOSER-DT-04', 'projected skip', 'a [skip] section for a projected card is ignored: no onAnswer, the question stays pending', async (t) => {
    const w = await composerWorld(t)
    const { source } = w.project([projectedCard(P.card, Q.free)])
    await w.say(block([[P.card, Q.free.id, COMPOSER.skip]]))
    assert.deepEqual(source.calls, [])
    assert.deepEqual(w.pending(P.card), [Q.free.id])
  })
  // C7 (the lead, after review): an unsettled projected section is given back on its card as returnedAnswers.
  row('CARD-COMPOSER-DT-04', 'onAnswer throws', 'onAnswer throwing for two projected cards gives each its answer back ({id, selected, custom?} + returnedAt) and lists the question again; a later block answers it and the card leaves the list', async (t) => {
    const w = await composerWorld(t)
    let refuse = true
    const { source } = w.project([projectedCard(P.card, Q.single), projectedCard(P.other, Q.free)], { fail: () => refuse })
    await w.say(block([[P.card, Q.single.id, 'Stable'], [P.other, Q.free.id, 'FBTEST later']]))
    assert.equal(source.calls.length, 2, 'each projected section reaches onAnswer: ' + json(source.calls))
    assert.deepEqual(w.pending(P.card), [Q.single.id])
    assert.deepEqual(w.returned(P.card), [{ id: Q.single.id, selected: ['Stable'] }])
    assert.deepEqual(w.pending(P.other), [Q.free.id])
    assert.deepEqual(w.returned(P.other), [{ id: Q.free.id, selected: [], custom: 'FBTEST later' }])
    refuse = false
    await w.say(block([[P.card, Q.single.id, 'Preview']]))
    assert.deepEqual(source.calls.at(-1), { cardId: P.card, questionId: Q.single.id, selected: ['Preview'] })
    assert.deepEqual(w.pending(P.card), [])
  })
  row('CARD-COMPOSER-DT-04', 'provider gone before the message', 'C2/C3: with the provider already unregistered when the message arrives its card is unknown: nothing is recorded or given back; registered again, the question is pending and answers once', async (t) => {
    const w = await composerWorld(t)
    const first = w.project([projectedCard(P.card, Q.single)])
    first.dispose()
    await w.say(block([[P.card, Q.single.id, 'Stable']]))
    assert.deepEqual(first.source.calls, [])
    const again = w.project([projectedCard(P.card, Q.single)])
    assert.deepEqual(w.pending(P.card), [Q.single.id])
    assert.deepEqual(w.returned(P.card), [])
    await w.say(block([[P.card, Q.single.id, 'Stable']]))
    assert.deepEqual(again.source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Stable'] }])
  })
  row('CARD-COMPOSER-DT-04', 'provider gone while settling', 'C7: the provider unregisters after core read the message\'s cards and before it settles the section: the answer is given back; registered again, the question is listed with returnedAnswers, and a later block answers it once', async (t) => {
    const w = await composerWorld(t)
    const first = w.project([projectedCard(P.card, Q.single)])
    first.goneWhileSettling()
    await w.say(block([[P.card, Q.single.id, 'Stable']]))
    assert.deepEqual(first.source.calls, [])
    const again = w.project([projectedCard(P.card, Q.single)])
    assert.deepEqual(w.pending(P.card), [Q.single.id])
    assert.deepEqual(w.returned(P.card), [{ id: Q.single.id, selected: ['Stable'] }])
    await w.say(block([[P.card, Q.single.id, 'Stable']]))
    assert.deepEqual(again.source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Stable'] }])
    assert.deepEqual(w.pending(P.card), [])
  })
  for (const [label, setUp] of [
    ['onAnswer throws', (w) => w.project([projectedCard(P.card, Q.single)], { fail: () => true })],
    ['provider gone while settling', (w) => w.project([projectedCard(P.card, Q.single)]).goneWhileSettling()],
  ]) {
    row('CARD-COMPOSER-DT-04', 'mixed message, ' + label, 'one message: a projected section that cannot settle (' + label + ') first, then an own card\'s and a second own card\'s sections: both own cards settle; the projected answer is given back', async (t) => {
      const w = await composerWorld(t)
      const own = await w.ask(Q.free)
      const second = await w.ask(Q.single)
      setUp(w)
      await w.say(block([[P.card, Q.single.id, 'Stable'], [own, Q.free.id, 'FBTEST own answer'], [second, Q.single.id, 'Preview']]))
      assert.deepEqual(w.pending(own), [], 'the failing projected card blocked an own card')
      assert.deepEqual(w.pending(second), [], 'the failing projected card blocked an own card')
      assert.deepEqual(await w.settled(own, [Q.free.id]), { answered: [Q.free.id], skipped: [] })
      if (label.startsWith('provider gone')) w.project([projectedCard(P.card, Q.single)])
      assert.deepEqual(w.returned(P.card), [{ id: Q.single.id, selected: ['Stable'] }])
    })
  }

  // ============================================================== X2: the deck's drafts, parsed by core (contract, core side)
  // The drafts below are, character for character, what fishball-ui's deck writes into DSH's composer (its rows
  // DECK-BLOCK-EP-01 / DECK-EXPAND-* assert these exact strings in a live page): answered sections, a skip, a
  // multi-select label list, labels holding ", ", a URI-encoded question id, and the expanded card's open header with
  // the card's text under it and no [/ask]. No package may import both the deck's harness and core's parser, so the
  // shared literal format is the contract; here core's own composerSections / composerAnswer read it.
  const DECK = Object.freeze({
    branch: { id: 'q1', question: 'FBTEST Which branch?', options: [{ label: 'Preview' }, { label: 'Stable' }] },
    checks: { id: 'q2', question: 'FBTEST Which checks?', multi_select: true, options: [{ label: 'Lint' }, { label: 'Unit' }, { label: 'Docs' }] },
    ship: { id: 'q3', question: 'FBTEST Ship how?', multi_select: true, options: [{ label: 'Yes, ship it' }, { label: 'No' }, { label: 'Later, maybe' }] },
    proceed: { id: 'q4', question: 'FBTEST Proceed?', options: [{ label: 'Yes, proceed' }, { label: 'No' }] },
    odd: { id: 'q 1/ä?', question: 'FBTEST Odd id?' },
    skipped: { id: 'q6', question: 'FBTEST Skip me?' },
    notes: { id: 'q7', question: 'FBTEST Notes?' },
    card: 'fbtest-deck-card-1', other: 'fbtest-deck-card-2',
  })
  const deckHeader = (cardId, q) => '[ask:' + cardId + '/' + encodeURIComponent(q.id) + '] ' + q.question
  const deckSections = [
    [DECK.card, DECK.branch, 'Stable'], [DECK.card, DECK.checks, 'Lint, Docs'], [DECK.card, DECK.ship, 'Yes, ship it, Later, maybe'],
    [DECK.card, DECK.proceed, 'Yes, proceed'], [DECK.other, DECK.odd, 'FBTEST odd answer'], [DECK.other, DECK.skipped, COMPOSER.skip],
  ]
  const asText = (sections) => sections.map(([cardId, q, answer]) => deckHeader(cardId, q) + '\n' + answer + '\n').join('')
  /** What each section must parse to: the route's answer shape (selected labels in option order, else the custom text). */
  const INTENDED = Object.freeze([
    [DECK.branch, { selected: ['Stable'] }], [DECK.checks, { selected: ['Lint', 'Docs'] }], [DECK.ship, { selected: ['Yes, ship it', 'Later, maybe'] }],
    [DECK.proceed, { selected: ['Yes, proceed'] }], [DECK.odd, { selected: [], custom: 'FBTEST odd answer' }],
  ])
  const sectionsOfDraft = async (text) => (await importBound(COMPOSER.answerModule)).composerSections(text)
  const answerOf = async (q, answer) => (await importBound(COMPOSER.answerModule)).composerAnswer(q, answer)
  for (const [label, draft, openText] of [
    ['closed block with the owner\'s text after it', asText(deckSections) + COMPOSER.end + '\nFBTEST my own words', null],
    ['open header with the card\'s text (the deck\'s line ends with a newline)', asText(deckSections) + deckHeader(DECK.other, DECK.notes) + '\nFBTEST typed\nsecond line\n', 'FBTEST typed\nsecond line'],
    ['open header with nothing under it', asText(deckSections) + deckHeader(DECK.other, DECK.notes) + '\n', ''],
  ]) {
    row('CARD-COMPOSER-CONTRACT-01', label, 'X2: the deck\'s draft (' + label + ') → composerSections names every section\'s card, decoded question id and answer ([skip] for the skip; the open header\'s text when given, nothing when empty; the owner\'s text after [/ask] in none) → composerAnswer gives each the intended selection or custom text', async () => {
      const { sections } = await sectionsOfDraft(draft)
      const want = [...deckSections.map(([cardId, q, answer]) => ({ cardId, questionId: q.id, answer })), ...(openText === null ? [] : [{ cardId: DECK.other, questionId: DECK.notes.id, answer: openText }])]
      assert.deepEqual(sections.filter((s) => s.answer !== ''), want.filter((s) => s.answer !== ''), 'the sections: ' + json(sections))
      const parsed = []
      for (const [q] of INTENDED) parsed.push(await answerOf(q, sections.find((s) => s.questionId === q.id)?.answer ?? ''))
      assert.deepEqual(parsed, INTENDED.map(([q, intended]) => ({ id: q.id, ...intended })), 'each section parses to the answer the deck meant')
      if (openText) assert.deepEqual(await answerOf(DECK.notes, openText), { id: DECK.notes.id, selected: [], custom: openText })
      if (openText === '') assert.equal(await answerOf(DECK.notes, ''), undefined, 'an empty open section answers nothing')
    })
  }

  // ============================================================== D1: the refusal's reason on the given-back answer
  /** A provider refusal: an Error carrying `reason` (QUESTION_CARD.refusedReason) when one is given. */
  const refusalWith = (...reason) => Object.assign(new Error('fbtest: the provider refused the answer'), reason.length ? { [REFUSED.field]: reason[0] } : {})
  for (const [label, error, kept] of [
    ['a reason', () => refusalWith(REFUSED.reason), REFUSED.reason],
    ['no reason', () => refusalWith(), undefined],
    ['an empty reason', () => refusalWith(''), undefined],
    ['a blank reason', () => refusalWith(' \t\n '), undefined],
    ['a reason that is not a string', () => refusalWith(42), undefined],
  ]) {
    row('CARD-REFUSED-EP-01', label, 'D1: onAnswer throws an error with ' + label + ' → the answer is given back' + (kept === undefined ? ' without a reason' : ' carrying that reason') + '; the question is listed again', async (t) => {
      const w = await composerWorld(t)
      w.project([projectedCard(P.card, Q.single)], { fail: error })
      await w.say(block([[P.card, Q.single.id, 'Stable']]))
      assert.deepEqual(w.pending(P.card), [Q.single.id])
      assert.deepEqual(w.returned(P.card), [{ id: Q.single.id, selected: ['Stable'], ...(kept === undefined ? {} : { [REFUSED.field]: kept }) }])
    })
  }
  row('CARD-REFUSED-ST-01', 'reason across a restart, cleared on settling', 'D1: refused with a reason → given back with it; after a restart still listed with it (the stored record is valid); a later block answers it (the provider takes it) → it settles; listed again by its provider after another restart, no stale returned answer or reason', async (t) => {
    const w = await composerWorld(t)
    let refuse = true
    const { source, dispose } = w.project([projectedCard(P.card, Q.single)], { fail: () => (refuse ? refusalWith(REFUSED.reason) : false) })
    await w.say(block([[P.card, Q.single.id, 'Stable']]))
    const given = [{ id: Q.single.id, selected: ['Stable'], [REFUSED.field]: REFUSED.reason }]
    assert.deepEqual(w.returned(P.card), given)
    await w.restart()
    assert.deepEqual(w.returned(P.card), given, 'the reason survives a restart')
    refuse = false
    await w.say(block([[P.card, Q.single.id, 'Preview']]))
    assert.deepEqual(source.calls.at(-1), { cardId: P.card, questionId: Q.single.id, selected: ['Preview'] })
    assert.deepEqual(w.pending(P.card), [], 'settled')
    await w.restart()
    dispose()
    w.project([projectedCard(P.card, Q.single)])
    assert.deepEqual(w.returned(P.card), [], 'no stale reason once settled')
  })

  // ============================================================== A1: a message without a header line (DT)
  /**
   * Every kind of pending card at once: own card a (free; extra already skipped), own card b (single, multi), own
   * approve card c, and a projected card; then the owner's message 'content' (or content(cards)).
   */
  async function saidToEveryCard(t, content) {
    const w = await composerWorld(t)
    const cards = { a: await w.ask(Q.free, Q.extra), b: await w.ask(Q.single, Q.multi), c: await w.ask(Q.approve) }
    await w.say(block([[cards.a, Q.extra.id, COMPOSER.skip]]))
    const { source } = w.project([projectedCard(P.card, Q.single)])
    await w.say(typeof content === 'function' ? content(cards) : content)
    return { w, source, cards }
  }
  for (const [label, content] of [
    ['plain text, padded', '  FBTEST do whatever you think is best  '],
    ['several lines', 'FBTEST line one\nFBTEST line two'],
    ['a single-choice option label', 'Stable'],
    ['labels of the multi-choice question', 'Lint, Unit'],
    ['the approve option\'s label', 'Approve'],
    ['the skip word', COMPOSER.skip],
    ['text beside an image', [IMAGE, { type: 'text', text: 'FBTEST see the picture' }]],
    ['an end line, then text', COMPOSER.end + COMPOSER.lineJoin + 'FBTEST own words'],
    ['a header inside a line (not a header line)', ({ a }) => 'FBTEST see ' + header(a, Q.free.id) + COMPOSER.lineJoin + 'FBTEST answer'],
    ['a header without a question id', ({ a }) => '[ask:' + a + '] FBTEST' + COMPOSER.lineJoin + 'FBTEST answer'],
    ['blank text', '  \n\t '],
    ['image only', [IMAGE]],
    ['no content', []],
  ]) {
    row('CARD-COMPOSER-DT-05', 'no header: ' + label, 'A1: an owner message without a header line (' + label + ') settles nothing: every own, approve and projected question stays pending, no onAnswer, nothing given back, no approval; the earlier skip stands', async (t) => {
      const { w, source, cards } = await saidToEveryCard(t, content)
      assert.deepEqual(w.pending(cards.a), [Q.free.id])
      assert.deepEqual(w.pending(cards.b), [Q.single.id, Q.multi.id])
      assert.deepEqual(w.pending(cards.c), [Q.approve.id])
      assert.deepEqual(w.pending(P.card), [Q.single.id])
      assert.deepEqual(source.calls, [], 'a projected question was answered')
      assert.deepEqual(w.returned(P.card), [])
      assert.equal((await w.questions.useApproval({ cardId: cards.c, questionId: Q.approve.id }, Q.approve.request)).ok, false, 'no approval')
      assert.deepEqual(await w.settled(cards.a, [Q.free.id, Q.extra.id]), { answered: [], skipped: [Q.extra.id] })
      assert.deepEqual(await w.settled(cards.b, [Q.single.id, Q.multi.id]), { answered: [], skipped: [] })
      assert.deepEqual(await w.settled(cards.c, [Q.approve.id]), { answered: [], skipped: [] })
    })
  }
  for (const [label, content] of [
    ['a header naming nothing pending', header(FIXTURE.unknownCard, Q.free.id) + '\nFBTEST stray'],
    ['a header alone', header(FIXTURE.unknownCard, 'nothing')],
    ['a header after [/ask]', COMPOSER.end + '\n' + header(FIXTURE.unknownCard, Q.free.id) + '\nFBTEST x'],
  ]) {
    row('CARD-COMPOSER-DT-05', 'header, nothing named: ' + label, 'an owner message with ' + label + ' settles nothing', async (t) => {
      const w = await composerWorld(t)
      const cardId = await w.ask(Q.free)
      await w.say(content)
      assert.deepEqual(w.pending(cardId), [Q.free.id])
    })
  }

  // ============================================================== A4 / A8: the open (expanded) header (BVA)
  // The deck's draft while a card is expanded: its header is the block's last section, without [/ask]; everything
  // under it is the answer; nothing under it answers nothing (A8). Projected cards show what was selected.
  const sizeHeader = header(P.card, Q.size.id, Q.size.question)
  const otherSection = [header(P.other, Q.free.id, Q.free.question), 'FBTEST other answer'].join(COMPOSER.lineJoin)
  const otherCall = { cardId: P.other, questionId: Q.free.id, selected: [], custom: 'FBTEST other answer' }
  for (const [label, text, calls] of [
    ['the header and a line break only', sizeHeader + COMPOSER.lineJoin, []],
    ['the header alone, no line break', sizeHeader, []],
    ['the header, blank lines under it', sizeHeader + '\n  \n\t', []],
    ['an option label under it', sizeHeader + COMPOSER.lineJoin + 'Large', [{ cardId: P.card, questionId: Q.size.id, selected: ['Large'] }]],
    ['two lines of free text under it', sizeHeader + '\nFBTEST large please\nFBTEST soon', [{ cardId: P.card, questionId: Q.size.id, selected: [], custom: 'FBTEST large please\nFBTEST soon' }]],
    ['an answered section, then the header with nothing under it', otherSection + COMPOSER.lineJoin + sizeHeader + COMPOSER.lineJoin, [otherCall]],
    ['an answered section, then the header with a label under it', otherSection + COMPOSER.lineJoin + sizeHeader + COMPOSER.lineJoin + 'Large', [otherCall, { cardId: P.card, questionId: Q.size.id, selected: ['Large'] }]],
  ]) {
    row('CARD-COMPOSER-BVA-06', label, 'A4/A8: a draft ending in the expanded card\'s header (no [/ask]): ' + label + ' → ' + (calls.length ? calls.length + ' answer(s): ' + json(calls) : 'nothing answered, the question pending'), async (t) => {
      const w = await composerWorld(t)
      const { source } = w.project([projectedCard(P.card, Q.size), projectedCard(P.other, Q.free)])
      await w.say(text)
      assert.deepEqual(source.calls, calls)
      const answered = new Set(calls.map(({ cardId }) => cardId))
      assert.deepEqual(w.pending(P.card), answered.has(P.card) ? [] : [Q.size.id])
      assert.deepEqual(w.pending(P.other), answered.has(P.other) ? [] : [Q.free.id])
    })
  }
  row('CARD-COMPOSER-BVA-06', 'own card, open header', 'A4/A8: an own card\'s expanded header with nothing under it leaves the question pending; the same header with "Large" under it answers it', async (t) => {
    const w = await composerWorld(t)
    const cardId = await w.ask(Q.size)
    await w.say(header(cardId, Q.size.id, Q.size.question) + COMPOSER.lineJoin)
    assert.deepEqual(w.pending(cardId), [Q.size.id])
    await w.say(header(cardId, Q.size.id, Q.size.question) + COMPOSER.lineJoin + 'Large')
    assert.deepEqual(w.pending(cardId), [])
    assert.deepEqual(await w.settled(cardId, [Q.size.id]), { answered: [Q.size.id], skipped: [] })
  })

  // ============================================================== A1 over several messages (ST)
  row('CARD-COMPOSER-ST-03', 'no header between blocks', 'A1: pending → a block answers one → a message without a header (an option label) changes nothing → a later block answers the other once: the report shows only the blocks\' answers; a projected question likewise gets only the block\'s onAnswer', async (t) => {
    const w = await composerWorld(t)
    const cardId = await w.ask(Q.free, Q.single)
    const { source } = w.project([projectedCard(P.card, Q.single)])
    await w.say(block([[cardId, Q.free.id, 'FBTEST first']]))
    assert.deepEqual(w.pending(cardId), [Q.single.id])
    await w.say('Stable')
    assert.deepEqual(w.pending(cardId), [Q.single.id], 'a message without a header answered')
    assert.deepEqual(w.pending(P.card), [Q.single.id])
    assert.deepEqual(source.calls, [])
    await w.say(block([[cardId, Q.single.id, 'Preview'], [P.card, Q.single.id, 'Preview']]))
    assert.deepEqual(w.questions.list(), [])
    assert.deepEqual(source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Preview'] }])
    assert.deepEqual(await w.settled(cardId, [Q.free.id, Q.single.id]), { answered: sorted([Q.free.id, Q.single.id]), skipped: [] })
  })

  // ============================================================== A2: ask_user's description
  row('CARD-COMPOSER-EP-05', 'tool description', 'A2: QUESTION_CARD.description says a user message without the block answers nothing, and no longer that it answers every pending question (as free text)', async () => {
    const { QUESTION_CARD } = await importBound(DESCRIPTION.constants)
    assert.match(QUESTION_CARD.description, DESCRIPTION.answersNothing)
    assert.doesNotMatch(QUESTION_CARD.description, DESCRIPTION.oldFallback)
  })
}
