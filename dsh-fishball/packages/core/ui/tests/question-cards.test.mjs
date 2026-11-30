// Fishball's question forms in the composer dock, with the page stream and answer route scripted.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { after } from 'node:test'
import { BROWSER as LIVE_BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { FORM, batch, batchAnswers, freeBatch, freeAnswers } from 'fishball-test-helpers/manager-question-cards'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { byAttr, deferred, edit, findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { settle } from 'fishball-test-helpers/scripted-page'
import { ASK, askCard, askCards, askFrame, removedPermissionCard } from './support/ask-card.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'
import { asksLive } from './support/asks-live.mjs'

const UI = Object.freeze({
  manager: 'manager-dock', other: 'other-dock',
  when: Date.UTC(2026, 0, 1), post: 'POST', ok: 200,
  pileTitle: 'Waiting for you', send: 'Confirm', skip: 'Skip',
  countLimit: 99, conflict: 409, expired: 'expired', expiredText: 'This request is no longer open.', alert: 'alert',
  /** One-line rows (the user, 2026-11-28): "<session> · <header or question text>". */
  separator: ' · ', ownSession: 'Fishball', kindTag: 'Tag', questionKind: 'Question',
  /** The pile's public hooks (whole-pile collapse, the user, 2026-11-28). */
  pile: Object.freeze({ section: 'data-fishball-asks', toggle: 'data-fishball-asks-toggle', rows: 'data-fishball-asks-rows', arrived: 'data-fishball-asks-arrived', count: 'data-fishball-asks-count' }),
  controls: 'aria-controls', pressed: 'aria-pressed', primary: 'primary', secondary: 'secondary',
})
const card = (cardId, questions) => ({
  kind: FORM.kind, cardId, handle: cardId, sessionId: FORM.sessionId, state: FORM.open, askedAt: UI.when, questions,
})
const multi = card(FORM.cardA, batch)
const free = card(FORM.cardB, freeBatch)
const LONG = Object.freeze({
  id: 'rollout-card',
  notes: { ...FORM.free, id: 'notes' },
  skip: { id: 'release-date', question: 'When should the release start?', options: [{ label: 'Today' }] },
})
const long = card(LONG.id, [...batch, LONG.notes, LONG.skip])

/** The page's sessionStorage as a browser keeps it for one tab: a string map. */
function memoryStorage() {
  const items = new Map()
  return {
    get length() { return items.size },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => (items.has(String(key)) ? items.get(String(key)) : null),
    setItem: (key, value) => { items.set(String(key), String(value)) },
    removeItem: (key) => { items.delete(String(key)) },
    clear: () => items.clear(),
  }
}
const storageRefusal = () => { throw new Error('fixture: storage is refused in this frame') }
/** How the page realm offers sessionStorage (EP: works, absent, refuses on access, refuses every call). */
const STORAGE = Object.freeze({
  working: (store = memoryStorage()) => (sandbox) => { sandbox.sessionStorage = store },
  unavailable: () => () => {},
  getterThrows: () => (sandbox) => { Object.defineProperty(sandbox, 'sessionStorage', { configurable: true, get: storageRefusal }) },
  methodsThrow: () => (sandbox) => {
    sandbox.sessionStorage = { length: 0, key: storageRefusal, getItem: storageRefusal, setItem: storageRefusal, removeItem: storageRefusal, clear: storageRefusal }
  },
})
const answered = () => ({ status: UI.ok, json: { ok: true } })
const isSet = (node, name) => node?.props[name] !== undefined && node.props[name] !== false

/**
 * Fishball's dock for the manager and another conversation. A fresh page has empty sessionStorage
 * (each case its own); `open` unfolds the whole pile after each frame, for cases about rows.
 */
async function openPage(t, { open = true, storage = STORAGE.working(), answer = answered, lang } = {}) {
  const focused = []
  const scrolled = []
  const p = await uiPage(t, {
    // Host elements with a ref are page DOM elements (./fake-dom), so focus and scrolling are seen as a browser's.
    hostRefs: true,
    ...(lang ? { lang } : {}),
    prepareWorld(world) {
      world.onSandbox = storage
      world.route(FORM.answer, answer, { method: UI.post })
      // Element.focus and Element.scrollIntoView as a browser offers them, recorded (harness, not product).
      const proto = world.dom.Element.prototype
      const focus = proto.focus
      proto.focus = function (...args) { focused.push(this); return focus.apply(this, args) }
      proto.scrollIntoView = function () { scrolled.push(this) }
    },
  })
  const { world } = p
  assert.ok(world.entries(FORM.slot).length > 0, 'question cards belong in the composer permission dock')
  const mountManager = () => p.mountAll(UI.manager, FORM.slot, { sessionId: FORM.sessionId })
  await mountManager()
  await p.mountAll(UI.other, FORM.slot, { sessionId: FORM.otherSessionId })
  const rows = (name = UI.manager) => byAttr(world.entries(FORM.slot).flatMap((_entry, i) => world.shim.treeOf(name + i)), ASK.card)
  const pile = () => {
    const tree = p.tree()
    return { section: byAttr(tree, UI.pile.section)[0], toggle: byAttr(tree, UI.pile.toggle)[0], region: byAttr(tree, UI.pile.rows)[0] }
  }
  const page = {
    rows,
    pile,
    dock: p.tree,
    errors: () => [...world.errors, ...world.failedFibers],
    styles: () => world.document.head.querySelectorAll('style').map((style) => style.textContent).join('\n'),
    async show(cards, { unfold = open } = {}) {
      assert.ok(p.carriers().length > 0, 'page did not connect to its SSE stream')
      await p.deliver(PAGE_STREAM.topic.asks, askFrame(cards, FORM.sessionId))
      if (unfold && String(pile().toggle?.props[ASK.expanded]) === 'false') await press(pile().toggle)
    },
    async remount() { await p.unmount(UI.manager); await mountManager() },
    /** One raw asks frame (e.g. managerSessionId null), delivered as the page stream would. */
    frame: (value) => p.deliver(PAGE_STREAM.topic.asks, value),
    /** DSH's UI language changes live. */
    setLang: (lang_) => p.setLang(lang_),
    fail: (closed) => p.fail(closed),
    /** The page's sessionStorage, as the case gave it (STORAGE.working). */
    storage: () => world.page.sandbox.sessionStorage,
    /** The last element given focus, and the last one scrolled into view (null before any). */
    lastFocused: () => focused.at(-1) ?? null,
    lastScrolled: () => scrolled.at(-1) ?? null,
    focusCount: () => focused.length,
    scrollCount: () => scrolled.length,
    answers: (route = FORM.answer) => world.fetches.filter(({ path, method }) => path === route && method === UI.post).map((call) => call.json()),
  }
  return page
}

/** The one title line a row shows: "<session> · <header>", the question text standing in for a blank header. */
const titleOf = (prompt) => UI.ownSession + UI.separator + (prompt.header?.trim() || prompt.question)
const disclosure = (row) => byAttr(row.children, ASK.expanded)[0]
/**
 * The redesign (the user, 2026-11-29) draws the title line as parts ("<session>", a decorative "·", "<header>")
 * whose element carries the whole title in its `title` attribute; the line is found by that attribute.
 */
const titleLineOf = (toggle) => findAll([toggle], (node) => typeof node.props.title === 'string')
const spaceless = (text) => text.replace(/\s+/g, '')
const namedRows = (page, prompt) => page.rows().filter((row) => titleLineOf(disclosure(row))[0]?.props.title === titleOf(prompt))
const visibleButton = (tree, label) => findAll(tree, (node) => node.tag === 'button' && textOf(node).trim() === label)[0]
/** Text a user can see: `hidden` subtrees (a folded pile, a collapsed row's body) show nothing. */
const visibleText = (node) => (typeof node === 'string' ? node : node.props.hidden === true ? '' : (node.children ?? []).map(visibleText).join(''))
/** Text a reader is given: visible text without decorative (aria-hidden) parts. */
const readableText = (node) => (typeof node === 'string' ? node : node.props.hidden === true || String(node.props['aria-hidden']) === 'true' ? '' : (node.children ?? []).map(readableText).join(''))
const squeeze = (text) => text.replace(/\s+/g, ' ').trim()

function rowFor(page, prompt) {
  const matches = namedRows(page, prompt)
  assert.equal(matches.length, 1, 'expected one row titled ' + titleOf(prompt))
  return matches[0]
}

function toggleOf(page, prompt, expanded) {
  const toggle = disclosure(rowFor(page, prompt))
  assert.equal(String(toggle.props[ASK.expanded]), String(expanded), titleOf(prompt))
  return toggle
}

async function expand(page, prompt) {
  await press(toggleOf(page, prompt, false))
  toggleOf(page, prompt, true)
  assert.equal(page.rows().filter((row) => String(disclosure(row)?.props[ASK.expanded]) === 'true').length, 1,
    'only one question or permission row may be open')
}

/** Open `prompt`'s row whether or not it already is. */
async function opened(page, prompt) {
  if (String(disclosure(rowFor(page, prompt)).props[ASK.expanded]) !== 'true') await expand(page, prompt)
}

async function press(node) {
  assert.ok(node && !node.props.disabled && typeof node.props.onClick === 'function', 'control must be actionable: ' + textOf(node))
  // A click event's element, as a browser hands it: the host node plus the focus methods.
  const element = { ...node, focus() {}, blur() {} }
  node.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: element, target: element })
  await settle()
}

const option = (page, prompt, label) => findAll(rowFor(page, prompt).children, (node) =>
  node.tag === 'input' && node.props.value === label)[0]

async function choose(page, prompt, label) {
  const input = option(page, prompt, label)
  assert.ok(input && !input.props.disabled && typeof input.props.onChange === 'function', 'no actionable choice for ' + label)
  const target = { checked: !input.props.checked, value: input.props.value }
  input.props.onChange({ target, currentTarget: target })
  await settle()
}

function textField(page, prompt) {
  const [field] = findAll(rowFor(page, prompt).children, (node) => node.tag === 'textarea' || node.tag === 'input' && node.props.type === 'text')
  assert.ok(field && !field.props.disabled && typeof field.props.onChange === 'function', 'missing editable field: ' + titleOf(prompt))
  return field
}

async function writeAnswer(page, prompt, text) {
  edit(textField(page, prompt), text)
  await settle()
}

const rowAction = (page, prompt, label) => visibleButton(rowFor(page, prompt).children, label)
/**
 * Merged send (the user, 2026-11-30, C/D): every send of Fishball's own cards is ONE POST {cards: [{cardId, answers}]},
 * cards in panel order, answers in question order; a lone row's send too (the lead, 2026-11-30: one code path).
 */
const ownPost = (...cards) => ({ cards })
const postFor = (ask, answer) => ownPost({ cardId: ask.cardId, answers: [answer] })
const kindTags = (node) => findAll([node], (child) => child.props[STAND_IN.primitive] === UI.kindTag).map(textOf)
/** The row kind word ("Question", "Permission") shown in an open body (a Tag or the redesign's kind label). */
const showsKind = (row, word) => visibleText(row).includes(word)

/**
 * A row header is one title line: one text-bearing element whose text and title are the title,
 * kept to one line with an ellipsis, and no count badge (no Tag) beside it.
 */
function expectTitleLine(page, prompt) {
  const toggle = disclosure(rowFor(page, prompt))
  const title = titleOf(prompt)
  const lines = titleLineOf(toggle)
  assert.equal(lines.length, 1, 'the row header has exactly one title line')
  assert.equal(lines[0].props.title, title, 'the title line carries its full text in its title attribute')
  assert.equal(spaceless(textOf(lines[0])), spaceless(title), 'the title line shows the title')
  assert.deepEqual(kindTags(toggle), [], 'no count badge or other Tag in the row header')
  assert.equal(findAll([toggle], (node) => /^\d+\+?$/.test(textOf(node).trim())).length, 0, 'no count in the row header')
  const style = dockLayout(page.dock(), page.styles()).styleOf(lines[0])
  assert.equal(style['white-space'], 'nowrap', 'the title stays on one line')
  assert.equal(style['overflow-x'] ?? style.overflow?.split(/\s+/)[0], 'hidden', 'the title clips its overflow')
  assert.equal(style['text-overflow'], 'ellipsis', 'the title ends in an ellipsis when cut')
  return toggle
}

/** A collapsed row shows its title line and nothing else (no preview line, no question text). */
function expectCollapsedRow(page, prompt) {
  const toggle = expectTitleLine(page, prompt)
  assert.equal(String(toggle.props[ASK.expanded]), 'false', titleOf(prompt))
  assert.equal(spaceless(visibleText(rowFor(page, prompt))), spaceless(titleOf(prompt)), 'a collapsed row shows only its title line')
  if (prompt.header?.trim()) assert.ok(!textOf(toggle).includes(prompt.question), 'the question text is not in the row header')
}

/** An open question row shows the question, options with descriptions, the custom box, Confirm and Skip. */
function expectQuestionBody(page, prompt) {
  const row = rowFor(page, prompt)
  const shown = visibleText(row)
  const words = [prompt.question, ...(prompt.options ?? []).flatMap(({ label, description }) => (description ? [label, description] : [label]))]
  assert.deepEqual(words.filter((word) => !shown.includes(word)), [], 'the open row must show its question and options')
  assert.equal(findAll(row.children, (node) => node.tag === 'textarea').length, 1, 'the custom-answer box')
  for (const label of [UI.send, UI.skip]) assert.ok(rowAction(page, prompt, label), label)
  assert.ok(showsKind(row, UI.questionKind), 'the Question kind stays in the open body')
}

caseTest('ASK-QUESTIONS-ST-01', 'disclosure and ownership', 'each question has its own collapsed one-line row titled "Fishball · <header or question>", with no count badge', async (t) => {
  const page = await openPage(t)
  assert.deepEqual(page.rows(), [])
  const foreign = { ...free, cardId: FORM.otherSessionId, handle: FORM.otherSessionId, sessionId: FORM.otherSessionId }
  await page.show([multi, free, foreign])
  const questions = [...multi.questions, ...free.questions]
  expectPile(page, questions.length)
  assert.deepEqual(page.rows(UI.other), [], 'another session must not show manager cards')
  for (const prompt of questions) {
    toggleOf(page, prompt, false)
    expectCollapsedRow(page, prompt)
    assert.equal(rowAction(page, prompt, UI.send), undefined, 'a collapsed question must hide its answer controls')
  }
  await expand(page, FORM.first)
  await expand(page, FORM.second)
  toggleOf(page, FORM.first, false)
  await press(toggleOf(page, FORM.second, true))
  toggleOf(page, FORM.second, false)
  assert.deepEqual(page.answers(), [], 'expanding and collapsing should not answer anything')
})

// Updated for batched answers (the user, 2026-11-29, R1–R3): on a card with two or more pending questions a
// row's Confirm only marks it; the card is sent once every pending question is marked. A one-question
// card still sends at once. The drafts stay separate as before.
// Updated for panel-wide batching (the user, 2026-11-30): a Confirm only marks while any question row of
// the panel is unmarked; the last mark sends every card at once, one POST each. The drafts stay separate as before.
// Updated for the merged send (the user, 2026-11-30): the last mark sends ONE POST {cards} for both cards.
caseTest('ASK-QUESTIONS-ST-02', 'answer forms', 'single-choice, multi-choice and free-text drafts stay separate even when cards share a question id; nothing is sent until every row of the panel is marked, then ONE POST {cards} carries both cards, each with its own answers', async (t) => {
  const page = await openPage(t)
  await page.show([multi, free])
  const [preview, stable] = FORM.first.options.map(({ label }) => label)
  await expand(page, FORM.first)
  await choose(page, FORM.first, stable)
  await choose(page, FORM.first, preview)
  assert.equal(option(page, FORM.first, stable).props.checked, false, 'a radio answer replaces the previous choice')
  await expand(page, FORM.second)
  assert.ok(FORM.second.options.every(({ label }) => !option(page, FORM.second, label).props.checked))
  for (const { label } of FORM.second.options) await choose(page, FORM.second, label)
  await expand(page, FORM.free)
  assert.equal(textField(page, FORM.free).props.value, '', 'the equal id on another card must not inherit the first draft')
  await writeAnswer(page, FORM.free, FORM.text)
  await expand(page, FORM.first)
  assert.equal(option(page, FORM.first, preview).props.checked, true, 'the first row must retain its draft across collapses')
  await press(rowAction(page, FORM.first, UI.send))
  assert.deepEqual(page.answers(), [], 'a row only marks its answer while other rows of the panel are unmarked')
  await opened(page, FORM.free)
  assert.equal(textField(page, FORM.free).props.value, FORM.text, 'the other card must retain its draft')
  await press(rowAction(page, FORM.free, UI.send))
  assert.deepEqual(page.answers(), [], 'a one-question card only marks too while another card has an unmarked row')
  await opened(page, FORM.second)
  assert.ok(FORM.second.options.every(({ label }) => option(page, FORM.second, label).props.checked), 'the sibling row must retain its draft after another mark')
  await press(rowAction(page, FORM.second, UI.send))
  assert.deepEqual(page.answers(), [ownPost({ cardId: multi.cardId, answers: batchAnswers }, { cardId: free.cardId, answers: freeAnswers })], 'the last mark sends both cards in one POST, in panel order, each with only its own answers')
  await page.show([{ ...multi, state: ASK.state.answered }, { ...free, state: ASK.state.answered }])
  assert.deepEqual(page.rows(), [], 'settled requests must leave the dock')
})

// This is a style contract, not a geometry measurement. Match the class-based
// layout rules in the mounted sheets against the rendered ancestry.
function matchesLayoutRule(node, selector, parents) {
  const [last, ...ancestors] = selector.trim().split(/\s*>\s*/).reverse()
  const match = /^\.([\w-]+)$|^:not\(\.([\w-]+)\)$/.exec(last)
  if (!node || !match) return false
  const [, name, excluded] = match
  const classes = String(node.props.className ?? '').split(/\s+/)
  return (name ? classes.includes(name) : !classes.includes(excluded)) &&
    (!ancestors.length || matchesLayoutRule(parents.get(node), ancestors.reverse().join('>'), parents))
}

const overflowY = (style) => style['overflow-y'] ?? style.overflow?.split(/\s+/).at(-1)
const scrollsY = (style) => ['auto', 'scroll'].includes(overflowY(style))
const hasHeightBound = (style) => ['max-height', 'max-block-size', 'height', 'block-size'].some((name) =>
  style[name] && !['auto', 'none', 'max-content', 'min-content'].includes(style[name]))
function dockLayout(tree, css) {
  const parents = new Map([...walk(tree)].map(({ node, parent }) => [node, parent]))
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  const styles = new Map([...parents.keys()].map((node) => {
    const declarations = rules.filter(([, selectors]) => selectors.split(',').some((selector) => matchesLayoutRule(node, selector, parents)))
      .flatMap(([, , body]) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].map(([, key, value]) => [key, value.trim()]))
    const inline = Object.entries(node.props.style ?? {}).map(([key, value]) => [key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()), String(value)])
    return [node, Object.fromEntries([...declarations, ...inline])]
  }))
  const styleOf = (node) => styles.get(node) ?? {}
  const ancestry = function* (node) {
    for (let at = node; at; at = parents.get(at)) yield at
  }
  return { ancestry, styleOf }
}

/** The question's fieldset: its legend leads with the question (the redesign adds a "Pick one/any" subtitle after it). */
function fieldFor(tree, question) {
  return findAll(tree, (node) => node.tag === 'fieldset' &&
    node.children.some((child) => child.tag === 'legend' && textOf(child).startsWith(question.question)))[0]
}

caseTest('ASK-QUESTIONS-ST-03', 'long-card reachability', 'four questions share a bounded pile and reveal only one question form at a time', async (t) => {
  const page = await openPage(t)
  await page.show([long])
  expectPile(page, long.questions.length)
  for (const prompt of long.questions) {
    await expand(page, prompt)
    const section = expectPile(page, long.questions.length)
    const { ancestry, styleOf } = dockLayout(page.dock(), page.styles())
    // The shared scroller: a vertically scrolling element of the pile that holds every row, bounded in height
    // itself or by a flex ancestor inside the pile (the redesign bounds the panel and lets the scroller fill it).
    const scrollers = findAll([section], (node) => scrollsY(styleOf(node)) && byAttr([node], ASK.card).length === long.questions.length)
    assert.equal(scrollers.length, 1, 'the shared pile must have one vertical scroller holding every row')
    const pile = scrollers[0]
    const bounds = [...ancestry(pile)]
    assert.ok(bounds.slice(0, bounds.indexOf(section) + 1).some((node) => hasHeightBound(styleOf(node))), 'the shared pile must be height-bounded')
    const fields = findAll(page.dock(), (node) => node.tag === 'fieldset')
    const field = fieldFor(rowFor(page, prompt).children, prompt)
    assert.ok(field, 'missing question controls: ' + prompt.question)
    assert.deepEqual(fields, [field], 'expanding a row renders only its own question controls')
    const send = rowAction(page, prompt, UI.send)
    assert.ok(send, 'the open row must have its own Send action')
    for (const control of [field, send]) {
      const path = [...ancestry(control)]
      assert.ok(path.includes(pile), 'all question controls must be reachable in the shared scroller')
      for (const item of path.slice(0, path.indexOf(pile))) {
        const style = styleOf(item)
        assert.ok(!hasHeightBound(style) || !['hidden', 'clip'].includes(overflowY(style)),
          'a bounded descendant must not clip the question controls')
      }
    }
  }
})

const parentsOf = (tree) => new Map([...walk(tree)].map(({ node, parent }) => [node, parent]))
const isStandIn = (name) => (node) => node.props[STAND_IN.primitive] === name

// Requirement B (the user, 2026-11-28): Skip is one step. Updated by the redesign (the user, 2026-11-29):
// Skip comes first, then the primary Confirm; on a card with several pending questions Skip marks the
// question skipped (R2) and the bottom button sends the marks (R4), still in the skip wire shape.
caseTest('ASK-QUESTIONS-ST-04', 'one-step skip', 'Skip (secondary) then Confirm (primary) share the bottom line; Skip marks the skip shape at once, whatever the draft, and the bottom button sends it', async (t) => {
  const page = await openPage(t)
  await page.show([long])
  await expand(page, LONG.skip)
  const send = rowAction(page, LONG.skip, UI.send)
  const skip = rowAction(page, LONG.skip, UI.skip)
  assert.ok(send && skip, 'an open question row offers Confirm and Skip')
  const parents = parentsOf(page.dock())
  const line = parents.get(send)
  assert.equal(parents.get(skip), line, 'Skip and Confirm must sit in the same row container')
  assert.ok(line.children.indexOf(skip) < line.children.indexOf(send), 'Skip comes first')
  assert.equal(send.props[STAND_IN.variant], UI.primary, 'Confirm is the primary action')
  assert.notEqual(skip.props[STAND_IN.variant], UI.primary, 'Skip is a secondary action')
  assert.equal(skip.props[UI.pressed], undefined, 'Skip has no toggled state')
  assert.ok(send.props.disabled, 'Send waits for an answer')
  assert.ok(!skip.props.disabled, 'Skip needs no answer')
  await press(skip)
  assert.deepEqual(page.answers(), [], 'Skip on a four-question card marks, it does not post')

  // A draft does not turn Skip into Send: the skip shape still carries no selection and no text.
  await expand(page, LONG.notes)
  await writeAnswer(page, LONG.notes, FORM.text)
  await press(rowAction(page, LONG.notes, UI.skip))
  await press(byAttr(page.dock(), 'data-fishball-asks-send')[0])
  assert.deepEqual(page.answers(), [ownPost({ cardId: long.cardId, answers: [{ id: LONG.notes.id, selected: [] }, { id: LONG.skip.id, selected: [] }] })],
    'the skip wire shape, both skips in question order in one POST')
  const remaining = long.questions.filter((prompt) => prompt !== LONG.skip && prompt !== LONG.notes)
  await page.show([{ ...long, questions: remaining }])
  expectPile(page, remaining.length)
  assert.deepEqual(namedRows(page, LONG.skip), [], 'only the answered questions leave the pile')
})

// Updated for panel-wide batching (the user, 2026-11-30): Skip on one row of three only marks, so the
// "locked while sending" state is reached by the panel's last mark (the auto send of both cards).
caseTest('ASK-QUESTIONS-DT-01', 'Send and Skip enablement', 'nothing chosen: Send disabled, Skip enabled; an option or custom text enables Send; sending or a stale stream disables both', async (t) => {
  const gate = deferred()
  const page = await openPage(t, { answer: () => gate.promise })
  await page.show([multi, free])
  const buttons = (prompt) => [rowAction(page, prompt, UI.send), rowAction(page, prompt, UI.skip)].map((node) => Boolean(node.props.disabled))
  await expand(page, FORM.first)
  assert.deepEqual(buttons(FORM.first), [true, false], 'nothing chosen')
  await choose(page, FORM.first, FORM.first.options[1].label)
  assert.deepEqual(buttons(FORM.first), [false, false], 'an option chosen')
  await expand(page, FORM.free)
  assert.deepEqual(buttons(FORM.free), [true, false], 'no text yet')
  await writeAnswer(page, FORM.free, FORM.text)
  assert.deepEqual(buttons(FORM.free), [false, false], 'custom text entered')
  await press(rowAction(page, FORM.free, UI.skip))
  assert.deepEqual(page.answers(), [], 'one of three rows marked: nothing is sent')
  await opened(page, FORM.first)
  await press(rowAction(page, FORM.first, UI.send))
  await opened(page, FORM.second)
  await press(rowAction(page, FORM.second, UI.skip))
  assert.equal(page.answers().length, 1, 'the last mark sends both cards in one POST (merged send, 2026-11-30)')
  await opened(page, FORM.free)
  assert.deepEqual(buttons(FORM.free), [true, true], 'locked while its answer is being sent')
  gate.resolve(answered())
  await settle()
  await page.fail(false)
  await opened(page, FORM.first)
  assert.deepEqual(buttons(FORM.first), [true, true], 'locked while the stream is stale')
})

const ownsText = (node, text) => node.children.some((child) => typeof child === 'string' && child.includes(text))
const pileHeading = (tree) => findAll(tree, (node) => ownsText(node, UI.pileTitle))

function expectPile(page, count) {
  const tree = page.dock()
  const [heading, ...duplicates] = pileHeading(tree)
  assert.ok(heading, 'dock must have a visible Waiting for you heading')
  assert.equal(duplicates.length, 0, 'approval and question rows must not repeat the pile heading')
  const parents = new Map([...walk(tree)].map(({ node, parent }) => [node, parent]))
  let header = heading
  while (parents.has(header) && !byAttr([parents.get(header)], ASK.card).length) header = parents.get(header)
  const expected = count > UI.countLimit ? UI.countLimit + '+' : String(count)
  // The heading reads "<title> <count>"; the redesign adds a decorative (aria-hidden) peek of the rows.
  const headerText = readableText(header).replace(UI.pileTitle, '').replace(/[\s()]/g, '')
  assert.equal(headerText, expected, 'the single heading must carry the total pending row count')
  assert.equal(String(byAttr([header], UI.pile.count)[0]?.props[UI.pile.count]), String(count), 'the count hook holds the uncapped row count')
  const pile = parents.get(header)
  assert.ok(pile, 'the heading must belong to the same surface as the request rows')
  assert.equal(byAttr([pile], ASK.card).length, count, 'all open request rows must live in the one shared pile')
  return pile
}

// Re-baselined by NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, R5): the pile holds Fishball's own question rows only.
caseTest('ASK-PILE-BVA-01', '0, 1, 2, 99 and 100', 'one shared Waiting for you heading counts the open question rows and caps only the badge', async (t) => {
  const page = await openPage(t)
  assert.deepEqual(pileHeading(page.dock()), [], 'no empty heading')
  await page.show([free])
  expectPile(page, 1)
  toggleOf(page, FORM.free, true)
  const singles = askCards(UI.countLimit, { sessionId: FORM.sessionId })
  const history = askCard({ state: ASK.state.answered, sessionId: FORM.sessionId })
  for (const count of [batch.length, batch.length + 1, UI.countLimit, UI.countLimit + 1]) {
    await page.show([multi, ...singles.slice(0, count - batch.length), history])
    const pile = expectPile(page, count)
    if (count === batch.length + 1) {
      const { styleOf } = dockLayout(page.dock(), page.styles())
      const surface = styleOf(pile)
      // The redesign (the user, 2026-11-29, "quieter panel") replaced the layer-1 surface; what stays is one DSH-token surface.
      assert.match(surface['background-color'] ?? surface.background ?? '', /var\(--dsw-[\w-]+/,
        'the pile should sit on one DSH-token surface')
    }
    for (const prompt of batch) toggleOf(page, prompt, false)
  }
  await page.show([{ ...multi, state: ASK.state.voided }, history])
  assert.deepEqual(pileHeading(page.dock()), [], 'finished cards do not leave a pile behind')
})

// R5 (the user, 2026-11-30): the pile draws only Fishball's own question cards. Any open card whose kind is not
// 'question' (the removed permission card, a card with another or no kind) draws no row, no Allow once / Reject,
// no reason box and no DSH source line, and is not counted.
const NOT_QUESTIONS = Object.freeze([
  ['the removed permission card', () => removedPermissionCard({ sessionId: FORM.sessionId })],
  ['a card of another kind', () => ({ ...askCard({ sessionId: FORM.sessionId }), kind: 'permission' })],
  ['a card with no kind', () => { const { kind, ...rest } = askCard({ sessionId: FORM.sessionId }); return rest }],
])
for (const [label, make] of NOT_QUESTIONS) {
  caseTest('ASK-PILE-EP-02', label, 'an open ' + label + ' beside an own question card: only the question row is drawn and counted; no Allow once, Reject, Permission word, reason box or DSH source line', async (t) => {
    const page = await openPage(t)
    const other = make()
    await page.show([other, free])
    expectPile(page, 1)
    assert.equal(page.rows().filter((row) => String(row.props[ASK.card]) === String(other.handle)).length, 0, 'the non-question card has a row')
    const tree = page.dock()
    for (const word of [ASK.removed.allowOnce, ASK.removed.reject]) assert.equal(visibleButton(tree, word), undefined, 'a ' + word + ' button')
    assert.deepEqual(byAttr(tree, ASK.choice), [], 'a permission choice hook')
    assert.deepEqual(byAttr(tree, ASK.source), [], 'a DSH source line')
    assert.equal(tree.map(readableText).join('').includes(ASK.removed.permission), false, 'the Permission kind word')
    await opened(page, FORM.free)
    assert.equal(findAll(rowFor(page, FORM.free).children, (node) => node.tag === 'textarea').length, 1, 'only the question row\'s own answer box')
  })
  caseTest('ASK-PILE-EP-02', label + ' alone', 'a frame with only an open ' + label + ': no pile at all and nothing to answer', async (t) => {
    const page = await openPage(t)
    await page.show([make()])
    assert.deepEqual(pileHeading(page.dock()), [], 'a pile for a non-question card')
    assert.deepEqual(page.rows(), [])
    assert.deepEqual(page.answers(), [])
  })
}

// ===================================================== one-line rows (the user, 2026-11-28)
const ROWS = Object.freeze({
  cardId: 'one-line-card',
  long: 'A release target header long enough that the dock cannot show it on one line without cutting it short, '.repeat(3).trim(),
  argumentsText: '{"path":"/tmp/fbtest-one-line"}',
})
const headed = (id, header) => ({ id, question: 'Shall Fishball go ahead with ' + id + '?', options: [{ label: 'Yes', description: 'Go ahead with ' + id }, { label: 'No' }], ...(header === undefined ? {} : { header }) })
/** EP over the header: present, absent, empty, whitespace only, and a long one (BVA: wider than a line). */
const HEADERS = Object.freeze([
  ['present', headed('present', FORM.first.header)],
  ['absent', headed('absent')],
  ['empty', headed('empty', '')],
  ['whitespace', headed('whitespace', '   ')],
  ['long', headed('long', ROWS.long)],
])
const headerCard = card(ROWS.cardId, HEADERS.map(([, prompt]) => prompt))

caseTest('ASK-ROWS-EP-01', 'header partitions', 'collapsed rows: "Fishball · <header>"; a missing, empty or whitespace header uses the question text; every title is one ellipsised line, no badge', async (t) => {
  const page = await openPage(t)
  await page.show([headerCard])
  expectPile(page, HEADERS.length)
  for (const [label, prompt] of HEADERS) {
    const toggle = expectTitleLine(page, prompt)
    const expected = label === 'present' || label === 'long' ? prompt.header : prompt.question
    assert.equal(titleLineOf(toggle)[0]?.props.title, UI.ownSession + UI.separator + expected, label)
    assert.ok(!titleLineOf(toggle)[0].props.title.includes(UI.separator + UI.questionKind), label + ': no generic "Question" fallback')
    expectCollapsedRow(page, prompt)
  }
})

caseTest('ASK-ROWS-ST-01', 'three-question card', 'a 3-question card is 3 collapsed one-line rows; opening one shows its question, options with descriptions, custom box, Send and Skip while the others stay one line', async (t) => {
  const three = card(ROWS.cardId, HEADERS.slice(0, 3).map(([, prompt]) => prompt))
  const page = await openPage(t)
  await page.show([three])
  expectPile(page, three.questions.length)
  assert.equal(page.rows().length, three.questions.length, 'one row per question')
  for (const prompt of three.questions) expectCollapsedRow(page, prompt)
  for (const prompt of three.questions) {
    await expand(page, prompt)
    expectQuestionBody(page, prompt)
    expectTitleLine(page, prompt)
    for (const other of three.questions.filter((item) => item !== prompt)) expectCollapsedRow(page, other)
  }
  await press(toggleOf(page, three.questions.at(-1), true))
  for (const prompt of three.questions) expectCollapsedRow(page, prompt)
})

caseTest('ASK-ROWS-ST-02', 'lone row', 'a lone question row starts open with its whole body under the one title line', async (t) => {
  const page = await openPage(t)
  const [, prompt] = HEADERS[1]
  await page.show([card(ROWS.cardId, [prompt])])
  expectPile(page, 1)
  toggleOf(page, prompt, true)
  expectTitleLine(page, prompt)
  expectQuestionBody(page, prompt)
})

// ASK-ROWS-EP-02 (permission rows "<session> · <question>" with Allow once / Reject and a reason box) withdrawn by
// NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, R5): the pile draws no permission row (ASK-PILE-EP-02).

// ===================================================== whole-pile collapse (the user, 2026-11-28)
const pileOpen = (page) => String(page.pile().toggle?.props[ASK.expanded])

/** The folded pile: one heading line (title, count, chevron) in a toggle button, its rows region hidden. */
function expectFolded(page, count) {
  const { section, toggle, region } = page.pile()
  assert.ok(section && toggle && region, 'the pile has its toggle and rows region')
  assert.equal(toggle.tag, 'button', 'the heading is a toggle button')
  assert.equal(pileOpen(page), 'false', 'the pile is folded')
  assert.equal(toggle.props[UI.controls], region.props.id, 'the toggle controls the rows region')
  assert.equal(region.props.hidden, true, 'a folded pile hides its rows')
  assert.equal(squeeze(visibleText(region)), '', 'no row is visible')
  const expected = count > UI.countLimit ? UI.countLimit + '+' : String(count)
  assert.equal(squeeze(readableText(section)).replace(/\s/g, ''), (UI.pileTitle + expected).replace(/\s/g, ''), 'only the title and the count are read (a decorative peek may show)')
  assert.equal(String(byAttr([toggle], UI.pile.count)[0]?.props[UI.pile.count]), String(count))
}

function expectUnfolded(page) {
  const { region } = page.pile()
  assert.equal(pileOpen(page), 'true', 'the pile is unfolded')
  assert.notEqual(region.props.hidden, true, 'an unfolded pile shows its rows')
}

caseTest('ASK-PILE-ST-02', 'fold and unfold', 'a fresh page shows the pile folded to its heading; the toggle unfolds it into the row view (accordion as before) and folds it again', async (t) => {
  const page = await openPage(t, { open: false })
  await page.show([multi, free])
  expectFolded(page, batch.length + 1)
  await press(page.pile().toggle)
  expectUnfolded(page)
  expectPile(page, batch.length + 1)
  for (const prompt of [...batch, FORM.free]) expectCollapsedRow(page, prompt)
  await expand(page, FORM.second)
  await press(page.pile().toggle)
  expectFolded(page, batch.length + 1)
  await press(page.pile().toggle)
  toggleOf(page, FORM.second, true)
})

caseTest('ASK-PILE-BVA-02', '1, 3 and 100 folded', 'the folded heading carries the total row count, capped 99+', async (t) => {
  const page = await openPage(t, { open: false })
  for (const count of [1, 3, UI.countLimit + 1]) {
    await page.show(askCards(count, { sessionId: FORM.sessionId }))
    expectFolded(page, count)
  }
})

caseTest('ASK-PILE-ST-03', 'remembered in the page', 'the fold state survives a remount of the dock in the same page session, open and folded', async (t) => {
  const page = await openPage(t, { open: false })
  await page.show([multi])
  await press(page.pile().toggle)
  await page.remount()
  await page.show([multi], { unfold: false })
  expectUnfolded(page)
  await press(page.pile().toggle)
  await page.remount()
  await page.show([multi], { unfold: false })
  expectFolded(page, batch.length)
})

for (const [label, storage] of Object.entries(STORAGE)) {
  caseTest('ASK-PILE-EP-01', 'sessionStorage ' + label, 'with sessionStorage ' + label + ' (empty), the pile starts folded and still folds and unfolds', async (t) => {
    const page = await openPage(t, { open: false, storage: storage() })
    await page.show([free])
    expectFolded(page, 1)
    await press(page.pile().toggle)
    expectUnfolded(page)
    toggleOf(page, FORM.free, true)
    await press(page.pile().toggle)
    expectFolded(page, 1)
    assert.deepEqual(page.errors(), [], 'storage trouble must not break the page')
  })
}

const arrivedOf = (page) => isSet(page.pile().section, UI.pile.arrived)

caseTest('ASK-PILE-ST-04', 'arrival signal', 'while folded, a new row marks the pile as arrived and does not unfold it; the first frame, an unchanged frame and a removal do not', async (t) => {
  const page = await openPage(t, { open: false })
  const one = { ...multi, questions: [FORM.first] }
  const steps = [
    ['first frame', [one], 1, false],
    ['unchanged frame', [one], 1, false],
    ['new question on the card', [multi], 2, true],
    ['new card', [multi, free], 3, true],
    ['removed row', [multi], 2, false],
  ]
  for (const [label, cards, count, arrived] of steps) {
    if (!arrived) await page.remount()
    await page.show(cards, { unfold: false })
    expectFolded(page, count)
    assert.equal(arrivedOf(page), arrived, label)
  }
})

caseTest('ASK-PILE-ST-05', 'arrival into an empty pile', 'folded and live, the first row after an empty frame is an arrival', async (t) => {
  const page = await openPage(t, { open: false })
  await page.show([], { unfold: false })
  await page.show([free], { unfold: false })
  expectFolded(page, 1)
  assert.equal(arrivedOf(page), true)
})

caseTest('ASK-PILE-ST-06', 'drafts survive folding', 'text typed into a row and a chosen option survive folding and unfolding the pile', async (t) => {
  const page = await openPage(t)
  await page.show([multi, free])
  await expand(page, FORM.first)
  await choose(page, FORM.first, FORM.first.options[1].label)
  await expand(page, FORM.free)
  await writeAnswer(page, FORM.free, FORM.text)
  await press(page.pile().toggle)
  await press(page.pile().toggle)
  toggleOf(page, FORM.free, true)
  assert.equal(textField(page, FORM.free).props.value, FORM.text)
  await expand(page, FORM.first)
  assert.equal(option(page, FORM.first, FORM.first.options[1].label).props.checked, true)
  assert.deepEqual(page.answers(), [], 'folding sends nothing')
})

// ===================================================== withdrawn questions (the user, 2026-11-28)
// Updated for panel-wide batching (the user, 2026-11-30): the kept question is answered with the other
// card's row, since a lone mark no longer sends while another row of the panel is pending.
caseTest('ASK-WITHDRAW-UI-01', 'live removal', 'a frame without the withdrawn questions removes their rows and lowers the count; the rest stay answerable', async (t) => {
  const page = await openPage(t)
  await page.show([long, free])
  expectPile(page, long.questions.length + 1)
  const kept = [LONG.skip]
  await page.show([{ ...long, questions: kept }, free])
  expectPile(page, kept.length + 1)
  // LONG.notes shares its question text with the free card's, so rows are told apart by card.
  assert.deepEqual(page.rows().filter((row) => row.props[ASK.card] === long.handle).map((row) => titleLineOf(disclosure(row))[0]?.props.title), kept.map(titleOf),
    'only the kept question of the withdrawing card has a row')
  await opened(page, LONG.skip)
  await choose(page, LONG.skip, LONG.skip.options[0].label)
  await press(rowAction(page, LONG.skip, UI.send))
  assert.deepEqual(page.answers(), [], 'the free card\'s row is still unmarked')
  await opened(page, FORM.free)
  await writeAnswer(page, FORM.free, FORM.text)
  await press(rowAction(page, FORM.free, UI.send))
  assert.deepEqual(page.answers(), [ownPost({ cardId: long.cardId, answers: [{ id: LONG.skip.id, selected: [LONG.skip.options[0].label] }] }, { cardId: free.cardId, answers: freeAnswers })],
    'the kept question is sent with only its own answer, beside the other card, in one POST')
  await page.show([])
  assert.deepEqual(page.rows(), [])
})

// Updated for the merged send (the lead, 2026-11-30): every refusal of a question send shows once beside the
// footer, never inside a row, a lone row's send included.
caseTest('ASK-WITHDRAW-UI-02', 'late click', 'answering a row already withdrawn on the server (409 expired) shows "This request is no longer open." once, beside the footer, not in the row', async (t) => {
  const page = await openPage(t, { answer: () => ({ status: UI.conflict, json: { ok: false, code: UI.expired } }) })
  await page.show([free])
  await press(rowAction(page, FORM.free, UI.skip))
  expectFooterRefusal(page, UI.expiredText)
})

// ===================================================== batched answers (the user, 2026-11-29: R1–R7)
/**
 * Black-box rows from the requirements alone. A card is "batched" while it has two or more pending
 * questions: a row's Confirm / Skip then only marks that question (no POST), and focus moves to the
 * first unmarked pending question of the same card; the last mark sends the card as ONE POST. The
 * bottom Send answer sends what is marked, one POST per card. Techniques: DT (pending count 1 vs 2+ ×
 * Send / Skip × source row kind), ST (unmarked -> marked -> re-marked -> sent -> gone; refused ->
 * still marked), EP (where the marks live: remount, reload in the same tab, a new tab, stale marks),
 * BVA (pending count 1 | 2, the bottom button at 0 | 1 marks).
 */
const MARK = Object.freeze({
  question: 'data-fishball-ask-question', marked: 'data-fishball-ask-marked', send: 'data-fishball-asks-send',
  answered: 'answered', skipped: 'skipped', storageKey: 'fishball-asks:marked',
  /** The bottom button's label (the redesign, the user, 2026-11-29). */
  bottomLabel: 'Send answered questions', skippedWord: 'Skipped',
  /** Its progress indicator: role progressbar, now = marked count, max = pending questions of batched cards. */
  progress: 'progressbar',
})
const BIG = Object.freeze({
  third: { id: 'owner', question: 'Who owns the rollout?', options: [{ label: 'Ops' }, { label: 'Dev' }] },
  fourth: { id: 'window', question: 'Which window should it use?', options: [{ label: 'Night' }, { label: 'Day' }] },
})
const four = card('four-card', [FORM.first, FORM.second, BIG.third, BIG.fourth])
const two = card('two-card', [...batch])
/**
 * A second own question card for the cross-card rows. NO-DIRECT-TO-USER (the user, 2026-11-30): a managed
 * session's question is never a row, so these rows (once "own + managed") are own + own now.
 */
let others = 0
const otherCard = (questions) => card('other-card-' + ++others, questions)
/**
 * A managed session's question card as the removed phase-2 frame carried it (kind 'managed-question', a handle):
 * R5 (2026-11-30) draws no card whose kind is not 'question', so rows only check it is ignored.
 */
const REMOVED_KIND = Object.freeze({ managed: 'managed-question' })
const managedCard = (questions) => ({ ...card('managed-card-' + ++others, questions), kind: REMOVED_KIND.managed, handle: 'fbtest-managed-handle-' + others })

/** The row of question \`q\` on \`ask\` (by the card's handle and the question hook), whatever its title. */
function rowOf(page, ask, q) {
  const matches = page.rows().filter((row) => String(row.props[ASK.card]) === String(ask.handle) &&
    findAll([row], (node) => String(node.props[MARK.question]) === q.id).length > 0)
  assert.equal(matches.length, 1, 'expected one row for ' + ask.handle + '/' + q.id)
  return matches[0]
}
const hookOf = (page, ask, q) => findAll([rowOf(page, ask, q)], (node) => String(node.props[MARK.question]) === q.id)[0]
const markOf = (page, ask, q) => hookOf(page, ask, q).props[MARK.marked] ?? null
const isOpenRow = (page, ask, q) => String(disclosure(rowOf(page, ask, q)).props[ASK.expanded]) === 'true'
async function openRow(page, ask, q) {
  if (!isOpenRow(page, ask, q)) await press(disclosure(rowOf(page, ask, q)))
  assert.ok(isOpenRow(page, ask, q), 'the row did not open: ' + q.id)
}
const inRow = (page, ask, q, predicate) => findAll(rowOf(page, ask, q).children, predicate)
const choiceOf = (page, ask, q, label) => inRow(page, ask, q, (node) => node.tag === 'input' && node.props.value === label)[0]
async function pick(page, ask, q, label) {
  await openRow(page, ask, q)
  const input = choiceOf(page, ask, q, label)
  assert.ok(input && !input.props.disabled, 'no actionable choice ' + label)
  const target = { checked: !input.props.checked, value: input.props.value }
  input.props.onChange({ target, currentTarget: target })
  await settle()
}
async function typeAnswer(page, ask, q, text) {
  await openRow(page, ask, q)
  const [field] = inRow(page, ask, q, (node) => node.tag === 'textarea')
  assert.ok(field && !field.props.disabled, 'no answer box on ' + q.id)
  edit(field, text)
  await settle()
}
const actionOf = (page, ask, q, label) => visibleButton(rowOf(page, ask, q).children, label)
async function act(page, ask, q, label) { await openRow(page, ask, q); await press(actionOf(page, ask, q, label)) }
const answerFor = (ask, q, label) => (label === UI.skip ? { id: q.id, selected: [] } : undefined)

/** The bottom Send answer button, and whether a user can see it (present, not inside a hidden subtree). */
function bottomOf(page) {
  const tree = page.dock()
  const [button] = byAttr(tree, MARK.send)
  if (!button) return { button: undefined, shown: false }
  const parents = parentsOf(tree)
  let shown = true
  for (let at = button; at; at = parents.get(at)) if (at.props.hidden === true) shown = false
  return { button, shown, parent: parents.get(button), parents }
}
const posts = (page) => page.answers()
/** Alerts in the dock carrying `text`, and those of them inside a row. */
const alertsWith = (page, text) => findAll(page.dock(), (node) => node.props.role === UI.alert && textOf(node).includes(text))
const inAnyRow = (page, node) => page.rows().some((row) => findAll([row], (n) => n === node).length > 0)
/** A send's refusal: shown exactly once, beside the footer (in the bottom button's area), in no row. */
function expectFooterRefusal(page, text) {
  const alerts = alertsWith(page, text)
  assert.equal(alerts.length, 1, 'the refusal is shown exactly once: ' + alerts.length)
  assert.equal(inAnyRow(page, alerts[0]), false, 'the refusal is not inside a row')
  const { parent, parents } = bottomOf(page)
  assert.ok(parent, 'the footer (bottom button) is shown beside the refusal')
  const area = parents.get(parent) ?? parent
  assert.ok(findAll([area], (n) => n === alerts[0]).length > 0, 'the refusal sits in the footer area beside the bottom button')
}
/** A sent row awaiting its frame: Confirm / Skip absent or disabled. */
function expectLocked(page, ask, q) {
  for (const label of [UI.send, UI.skip]) {
    const button = actionOf(page, ask, q, label)
    assert.ok(!button || button.props.disabled, q.id + ': ' + label + ' is locked after its send')
  }
}
const byCard = (bodies) => [...bodies].sort((a, b) => String(a.cardId ?? a.handle).localeCompare(String(b.cardId ?? b.handle)))

/** The last focused element is \`ask\`/\`q\`'s header button, scrolled into view; that row alone is open. */
function expectFocusOn(page, ask, q) {
  const toggle = disclosure(rowOf(page, ask, q))
  assert.ok(isOpenRow(page, ask, q), 'focus moved to ' + q.id + ' but its row is not expanded')
  assert.equal(page.rows().filter((row) => String(disclosure(row)?.props[ASK.expanded]) === 'true').length, 1, 'the other rows collapse')
  const focused = page.lastFocused()
  assert.ok(focused, 'nothing received focus')
  assert.equal(focused.localName, 'button', 'focus is on a button')
  // The page DOM writes a host prop as ./fake-dom does: true as '', a string as itself (harness rule).
  const written = (value) => (value === true ? '' : String(value))
  assert.ok(focused.hasAttribute(ASK.expanded), 'the focused button is a row header')
  for (const name of [ASK.expanded, UI.controls, 'id']) {
    if (typeof toggle.props[name] === 'string' || toggle.props[name] === true) {
      assert.equal(focused.getAttribute(name), written(toggle.props[name]), 'the focused button is not the header of ' + q.id + ' (' + name + ')')
    }
  }
  // That the row is scrolled into view is layout, measured in Chromium (ASK-BATCH-LIVE-01).
}

// Updated for the merged send (the user, 2026-11-30, E): after an accepted send the row stays locked as answered
// until the next frame drops it (no longer "no mark").
caseTest('ASK-BATCH-DT-01', 'one pending question: Send', 'a card whose pending questions number exactly one: its Confirm POSTs at once with that one answer; the row then stays answered and locked until the next frame drops it', async (t) => {
  const page = await openPage(t)
  await page.show([free])
  await typeAnswer(page, free, FORM.free, FORM.text)
  await act(page, free, FORM.free, UI.send)
  assert.deepEqual(posts(page), [postFor(free, freeAnswers[0])])
  assert.equal(markOf(page, free, FORM.free), MARK.answered, 'the sent row shows as answered')
  expectLocked(page, free, FORM.free)
  await page.show([{ ...free, state: ASK.state.answered }])
  assert.deepEqual(page.rows(), [], 'the next frame drops it')
})

caseTest('ASK-BATCH-DT-01', 'one pending of two: Skip', 'a two-question card with one question left pending (BVA 1): Skip POSTs at once {id, selected: []}', async (t) => {
  const page = await openPage(t)
  await page.show([{ ...two, questions: [FORM.second] }])
  await act(page, two, FORM.second, UI.skip)
  assert.deepEqual(posts(page), [postFor(two, { id: FORM.second.id, selected: [] })])
})

for (const label of [UI.send, UI.skip]) {
  caseTest('ASK-BATCH-DT-01', 'two pending: ' + label, 'a card with two pending questions (BVA 2): ' + label + ' on the first row does not POST; the row is marked ' + (label === UI.send ? 'answered' : 'skipped') + ', stays in the pile, and focus moves to the second row (expanded, its header focused; the scroll is ASK-BATCH-LIVE-01)', async (t) => {
    const page = await openPage(t)
    await page.show([two])
    if (label === UI.send) await pick(page, two, FORM.first, FORM.first.options[1].label)
    await act(page, two, FORM.first, label)
    assert.deepEqual(posts(page), [], 'marking does not POST')
    assert.equal(markOf(page, two, FORM.first), label === UI.send ? MARK.answered : MARK.skipped)
    assert.equal(markOf(page, two, FORM.second), null)
    // The redesign (the user, 2026-11-29): a marked row's title line shows the given answer, or "Skipped".
    const given = label === UI.send ? FORM.first.options[1].label : MARK.skippedWord
    assert.ok(visibleText(disclosure(rowOf(page, two, FORM.first))).includes(given), 'the marked row shows ' + given)
    expectPile(page, 2)
    expectFocusOn(page, two, FORM.second)
  })
}

// Updated for panel-wide batching (the user, 2026-11-30): focus goes to the first unmarked row of the whole
// panel, whichever card holds it; the last mark sends both cards at once, the 4-question card still in question order.
caseTest('ASK-BATCH-ST-01', 'focus order', 'a 2-question card above a 4-question card: marking four/Q3 moves focus to the panel\'s first unmarked row (two/Q1); marking four/Q1 leaves it there; marking two/Q1, two/Q2 then four/Q2 moves it to two/Q2, four/Q2, then four/Q4; marking four/Q4 sends ONE POST {cards} (merged send, 2026-11-30), the 4-question card\'s answers in question order', async (t) => {
  const page = await openPage(t)
  const cards = [two, four]
  await page.show(cards)
  const [q1, q2, q3, q4] = four.questions
  await pick(page, four, q3, q3.options[0].label)
  await act(page, four, q3, UI.send)
  expectFocusOnFirstUnmarked(page, cards, [two, FORM.first])
  await pick(page, four, q1, q1.options[1].label)
  await act(page, four, q1, UI.send)
  expectFocusOnFirstUnmarked(page, cards, [two, FORM.first])
  await act(page, two, FORM.first, UI.skip)
  expectFocusOnFirstUnmarked(page, cards, [two, FORM.second])
  await act(page, two, FORM.second, UI.skip)
  expectFocusOnFirstUnmarked(page, cards, [four, q2])
  await act(page, four, q2, UI.skip)
  expectFocusOnFirstUnmarked(page, cards, [four, q4])
  assert.deepEqual(posts(page), [], 'nothing is sent before the last mark of the panel')
  await typeAnswer(page, four, q4, FORM.text)
  await act(page, four, q4, UI.send)
  assert.deepEqual(posts(page), [ownPost(
    { cardId: two.cardId, answers: [{ id: FORM.first.id, selected: [] }, { id: FORM.second.id, selected: [] }] },
    { cardId: four.cardId, answers: [
      { id: q1.id, selected: [q1.options[1].label] }, { id: q2.id, selected: [] },
      { id: q3.id, selected: [q3.options[0].label] }, { id: q4.id, selected: [], custom: FORM.text },
    ] },
  )], 'ONE POST {cards} in panel order; every marked answer in question order, the skips as {id, selected: []}')
})

caseTest('ASK-BATCH-ST-02', 're-mark', 'a marked row re-opened shows its marked values; changing it and marking again replaces the mark (answered -> answered with the new choice -> skipped); the auto send carries the last mark', async (t) => {
  const page = await openPage(t)
  await page.show([two])
  const [preview, stable] = FORM.first.options.map(({ label }) => label)
  await pick(page, two, FORM.first, preview)
  await act(page, two, FORM.first, UI.send)
  await openRow(page, two, FORM.first)
  assert.equal(choiceOf(page, two, FORM.first, preview).props.checked, true, 'the marked choice is shown again')
  await pick(page, two, FORM.first, stable)
  await act(page, two, FORM.first, UI.send)
  assert.equal(markOf(page, two, FORM.first), MARK.answered)
  await openRow(page, two, FORM.first)
  assert.equal(choiceOf(page, two, FORM.first, stable).props.checked, true, 'the new mark replaced the old one')
  await act(page, two, FORM.first, UI.skip)
  assert.equal(markOf(page, two, FORM.first), MARK.skipped, 'Skip replaces an answered mark')
  assert.deepEqual(posts(page), [])
  await pick(page, two, FORM.second, FORM.second.options[0].label)
  await act(page, two, FORM.second, UI.send)
  assert.deepEqual(posts(page), [ownPost({ cardId: two.cardId, answers: [{ id: FORM.first.id, selected: [] }, { id: FORM.second.id, selected: [FORM.second.options[0].label] }] })])
})

// Re-baselined by R5 (2026-11-30): a frame with only a (removed) permission card draws no pile, so no bottom button.
caseTest('ASK-BATCH-BVA-01', 'bottom button', 'the bottom Send answer: absent with only a removed permission card and while the pile is folded; shown and disabled at 0 marks (a filled but unmarked draft does not count); enabled at 1 mark', async (t) => {
  const page = await openPage(t, { open: false })
  await page.show([removedPermissionCard({ sessionId: FORM.sessionId })], { unfold: false })
  assert.equal(bottomOf(page).shown, false, 'no question row: no bottom button')
  await page.show([two], { unfold: false })
  await press(page.pile().toggle)
  assert.equal(pileOpen(page), 'true')
  let bottom = bottomOf(page)
  assert.ok(bottom.shown, 'a question row in the open pile shows the bottom button')
  assert.ok(bottom.button.props.disabled, 'nothing marked: disabled')
  assert.equal(textOf(bottom.button).trim(), MARK.bottomLabel, 'it says ' + MARK.bottomLabel)
  await pick(page, two, FORM.first, FORM.first.options[0].label)
  assert.ok(bottomOf(page).button.props.disabled, 'a draft that was not marked does not enable it')
  await act(page, two, FORM.first, UI.send)
  bottom = bottomOf(page)
  assert.ok(bottom.shown && !bottom.button.props.disabled, 'one mark enables it')
  const [progress] = findAll(page.dock(), (node) => node.props.role === MARK.progress)
  assert.ok(progress, 'a progress indicator beside the bottom button')
  assert.deepEqual([String(progress.props['aria-valuenow']), String(progress.props['aria-valuemax'])], ['1', String(two.questions.length)], 'progress: 1 of the 2 pending questions')
  assert.ok(!byAttr(rowOf(page, two, FORM.first).children, MARK.send).length, 'the bottom button is not a row control')
  await press(page.pile().toggle)
  assert.equal(bottomOf(page).shown, false, 'a folded pile shows no bottom button')
})

// Updated for panel-wide batching (the user, 2026-11-30): after the new frame the panel's first unmarked
// row is the other card's question, so the jump after marking four/Q2 goes there, not to four/Q4.
caseTest('ASK-BATCH-ST-03', 'partial send', 'marks on two cards, a draft on a third question: the bottom button sends ONE POST {cards} with only the marked answers (merged send, 2026-11-30); the next frame drops them and clears the marks; a later mark and bottom send carries only the newly marked answer', async (t) => {
  const page = await openPage(t)
  await page.show([two, four])
  const [q1, q2, q3, q4] = four.questions
  await act(page, four, q1, UI.skip)
  await pick(page, four, q3, q3.options[1].label)
  await act(page, four, q3, UI.send)
  await pick(page, two, FORM.second, FORM.second.options[1].label)
  await act(page, two, FORM.second, UI.send)
  await typeAnswer(page, four, q4, FORM.text)
  assert.deepEqual(posts(page), [])
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page), [ownPost(
    { cardId: two.cardId, answers: [{ id: FORM.second.id, selected: [FORM.second.options[1].label] }] },
    { cardId: four.cardId, answers: [{ id: q1.id, selected: [] }, { id: q3.id, selected: [q3.options[1].label] }] },
  )], 'ONE POST {cards} in panel order, only the marked answers; the unmarked draft is not sent')
  await page.show([{ ...two, questions: [FORM.first] }, { ...four, questions: [q2, q4] }])
  expectPile(page, 3)
  assert.ok(bottomOf(page).button.props.disabled, 'the sent marks are cleared')
  for (const q of [q2, q4]) assert.equal(markOf(page, four, q), null)
  await openRow(page, four, q4)
  const [box] = inRow(page, four, q4, (node) => node.tag === 'textarea')
  assert.equal(box.props.value, FORM.text, 'the unmarked draft stays open on the card')
  await act(page, four, q2, UI.skip)
  expectFocusOnFirstUnmarked(page, [{ ...two, questions: [FORM.first] }, { ...four, questions: [q2, q4] }], [two, FORM.first])
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page).slice(1), [postFor(four, { id: q2.id, selected: [] })], 'a later send carries only the newly marked one')
})

// ASK-BATCH-EP-01 'managed questions' withdrawn: NO-DIRECT-TO-USER (the user, 2026-11-30), a managed session's
// question is never a row; own cards' batching is ASK-BATCH-DT/ST, a permission acting at once ASK-PILE-ST-01.
// R5 of that day: the asks chunk keeps no managed-question / plan-review row kind, glyph, plan body or locale key.
// Part 2 (R5, the user, 2026-11-30): the permission row is removed too: no header.permission key, no Allow once
// (permission.allow) / Reject (permission.reject) strings, no DSH source line hook. Own-question keys stay.
const NO_DIRECT_UI = Object.freeze({
  chunk: path.join(import.meta.dirname, '..', 'client.asks.js'),
  removed: Object.freeze(["'managed-question'", "'plan-review'", 'managedTextMaxChars', "'header.managed-question'", "'header.plan-review'",
    "'plan.approve'", "'plan.reject'", "'plan.feedback'", "'plan.hint'", 'data-fishball-ask-plan',
    "'header.permission'", 'Allow once', 'data-fishball-ask-source', 'data-fishball-ask-choice']),
  kept: Object.freeze(["'header.question'", "'question.skip'", "'question.submit'"]),
})
caseTest('ASK-NODIRECT-UI-01', 'removed row kinds', 'client.asks.js names no managed-question, plan-review or permission kind, glyph, plan body, plan.* or header.managed-question / header.plan-review / header.permission key, no Allow once, no source or choice hook and no managedTextMaxChars; the own-question keys stay', async () => {
  const text = await readFile(NO_DIRECT_UI.chunk, 'utf8')
  assert.deepEqual(NO_DIRECT_UI.removed.filter((token) => text.includes(token)), [])
  assert.deepEqual(NO_DIRECT_UI.kept.filter((token) => !text.includes(token)), [])
})

caseTest('ASK-BATCH-EP-02', 'marks survive', 'marks are kept in sessionStorage "fishball-asks:marked": they survive a remount and a reload of the same tab (and then complete the card); a new tab starts without marks', async (t) => {
  const store = memoryStorage()
  const first = await openPage(t, { storage: STORAGE.working(store) })
  await first.show([four])
  const [q1, q2, q3, q4] = four.questions
  await pick(first, four, q2, q2.options[0].label)
  await act(first, four, q2, UI.send)
  await act(first, four, q4, UI.skip)
  assert.notEqual(store.getItem(MARK.storageKey), null, 'the marks are written under ' + MARK.storageKey)
  await first.remount()
  await first.show([four])
  assert.deepEqual([q2, q4].map((q) => markOf(first, four, q)), [MARK.answered, MARK.skipped], 'marks survive a remount')

  const reloaded = await openPage(t, { storage: STORAGE.working(store) })
  await reloaded.show([four])
  assert.deepEqual(four.questions.map((q) => markOf(reloaded, four, q)), [null, MARK.answered, null, MARK.skipped], 'marks survive a reload of the tab')
  await openRow(reloaded, four, q2)
  assert.equal(choiceOf(reloaded, four, q2, q2.options[0].label).props.checked, true, 'the marked value is shown after the reload')
  await act(reloaded, four, q1, UI.skip)
  await act(reloaded, four, q3, UI.skip)
  assert.deepEqual(posts(reloaded), [ownPost({ cardId: four.cardId, answers: [
    { id: q1.id, selected: [] }, { id: q2.id, selected: [q2.options[0].label] }, { id: q3.id, selected: [] }, { id: q4.id, selected: [] },
  ] })], 'the restored marks complete the card')

  const fresh = await openPage(t)
  await fresh.show([four])
  assert.deepEqual(four.questions.map((q) => markOf(fresh, four, q)), [null, null, null, null], 'a new tab has no marks')
  assert.ok(bottomOf(fresh).button.props.disabled)
})

caseTest('ASK-BATCH-EP-03', 'stale marks', 'a reload whose frame no longer lists a marked question ignores that mark: the bottom button stays disabled, and the one question left pending answers at once with only its own answer', async (t) => {
  const store = memoryStorage()
  const first = await openPage(t, { storage: STORAGE.working(store) })
  await first.show([two])
  await act(first, two, FORM.first, UI.skip)
  const reloaded = await openPage(t, { storage: STORAGE.working(store) })
  await reloaded.show([{ ...two, questions: [FORM.second] }])
  assert.ok(bottomOf(reloaded).button.props.disabled, 'a mark of a question no longer pending is ignored')
  await act(reloaded, two, FORM.second, UI.skip)
  assert.deepEqual(posts(reloaded), [postFor(two, { id: FORM.second.id, selected: [] })])
})

caseTest('ASK-BATCH-ST-04', 'stale stream', 'while the stream is stale nothing can be sent: row Confirm / Skip and the bottom button are disabled, marks stay; a live frame enables them again', async (t) => {
  const page = await openPage(t)
  await page.show([four])
  await act(page, four, four.questions[0], UI.skip)
  await page.fail(false)
  await openRow(page, four, four.questions[1])
  for (const label of [UI.send, UI.skip]) assert.ok(actionOf(page, four, four.questions[1], label).props.disabled, label + ' is locked')
  assert.ok(bottomOf(page).button.props.disabled, 'the bottom button is locked')
  assert.deepEqual(posts(page), [])
  await page.show([four])
  assert.equal(markOf(page, four, four.questions[0]), MARK.skipped, 'the mark survives the stale period')
  assert.ok(!bottomOf(page).button.props.disabled)
})

const refusedReply = () => ({ status: UI.conflict, json: { ok: false, code: UI.expired } })
// Updated for the merged send (the lead, 2026-11-30): an automatic send's refusal shows once beside the footer, not in a row.
caseTest('ASK-BATCH-ST-05', 'refused auto send', 'the auto send refused: the marks stay, the refusal text shows once (role=alert) beside the footer and in no row, and marking again after it re-sends the whole card', async (t) => {
  let reply = refusedReply
  const page = await openPage(t, { answer: () => reply() })
  await page.show([two])
  await act(page, two, FORM.first, UI.skip)
  await act(page, two, FORM.second, UI.skip)
  assert.equal(posts(page).length, 1)
  assert.deepEqual([FORM.first, FORM.second].map((q) => markOf(page, two, q)), [MARK.skipped, MARK.skipped], 'a refused send keeps the marks')
  expectFooterRefusal(page, UI.expiredText)
  reply = answered
  await act(page, two, FORM.second, UI.skip)
  assert.deepEqual(posts(page).at(-1), ownPost({ cardId: two.cardId, answers: [{ id: FORM.first.id, selected: [] }, { id: FORM.second.id, selected: [] }] }))
})

caseTest('ASK-BATCH-ST-06', 'refused bottom send', 'a bottom send refused: the marks stay and the refusal text shows (role=alert) beside the bottom button; a retry from the bottom button sends the same marks', async (t) => {
  let reply = refusedReply
  const page = await openPage(t, { answer: () => reply() })
  await page.show([four])
  await act(page, four, four.questions[1], UI.skip)
  await press(bottomOf(page).button)
  const expected = postFor(four, { id: four.questions[1].id, selected: [] })
  assert.deepEqual(posts(page), [expected])
  assert.equal(markOf(page, four, four.questions[1]), MARK.skipped, 'the mark stays')
  // Review fix (the lead's relay, 2026-11-29): a bottom send's refusal is shown once, beside the button, not also in a row.
  await openRow(page, four, four.questions[1])
  expectFooterRefusal(page, UI.expiredText)
  assert.ok(!bottomOf(page).button.props.disabled, 'the bottom button can retry')
  reply = answered
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page).at(-1), expected)
})

caseTest('ASK-BATCH-ST-07', 'sent, awaiting the frame', 'after an accepted send and before the next frame drops them, the sent questions stay shown as answered and locked; marking the remaining question neither re-sends them nor moves focus to them; the bottom button stays disabled (nothing unsent); the next frame removes them', async (t) => {
  const page = await openPage(t)
  const [q1, q2, q3] = four.questions
  const three = { ...four, questions: [q1, q2, q3] }
  await page.show([three])
  await act(page, three, q1, UI.skip)
  await act(page, three, q2, UI.skip)
  await press(bottomOf(page).button)
  const sent = ownPost({ cardId: three.cardId, answers: [{ id: q1.id, selected: [] }, { id: q2.id, selected: [] }] })
  assert.deepEqual(posts(page), [sent])
  for (const q of [q1, q2]) {
    assert.equal(markOf(page, three, q), MARK.skipped, q.id + ' still shows as answered')
    await openRow(page, three, q)
    for (const label of [UI.send, UI.skip]) {
      const button = actionOf(page, three, q, label)
      assert.ok(!button || button.props.disabled, q.id + ': ' + label + ' is locked after its send')
    }
  }
  assert.ok(bottomOf(page).button.props.disabled, 'nothing is unsent: the bottom button stays disabled')
  const focusBefore = page.focusCount()
  await act(page, three, q3, UI.skip)
  assert.deepEqual(posts(page).slice(1), [postFor(three, { id: q3.id, selected: [] })], 'the remaining question is sent alone; the sent ones are not re-sent')
  for (const q of [q1, q2]) assert.ok(!isOpenRow(page, three, q) || page.focusCount() === focusBefore || page.lastFocused()?.getAttribute('aria-controls') !== String(disclosure(rowOf(page, three, q)).props['aria-controls']), 'focus did not jump to the sent ' + q.id)
  await page.show([{ ...three, state: ASK.state.answered }])
  assert.deepEqual(page.rows(), [], 'the next frame drops them')
})

// Re-baselined by NO-DIRECT-TO-USER (the user, 2026-11-30): the replaced managed offer half is withdrawn (a managed
// session's question is never a row); the stale-label half stays.
caseTest('ASK-BATCH-EP-04', 'stale labels', 'a stored mark whose chosen label is no longer an option of its question is ignored', async (t) => {
  const store = memoryStorage()
  const [m1, m2] = [FORM.first, FORM.second]
  const own = card('label-card', [m1, m2])
  const second = await openPage(t, { storage: STORAGE.working(store) })
  await second.show([own])
  await pick(second, own, m1, m1.options[1].label)
  await act(second, own, m1, UI.send)
  assert.equal(markOf(second, own, m1), MARK.answered)
  const relabelled = { ...own, questions: [{ ...m1, options: [m1.options[0], { label: 'Canary' }] }, m2] }
  const reloaded = await openPage(t, { storage: STORAGE.working(store) })
  await reloaded.show([relabelled])
  assert.equal(markOf(reloaded, relabelled, relabelled.questions[0]), null, 'a mark naming a label that is no longer an option is ignored')
  assert.ok(bottomOf(reloaded).button.props.disabled, 'nothing is marked')
})

// ===================================================== R2 in Chromium: the jump scrolls the row into view
const TEN = card('ten-card', Array.from({ length: 10 }, (_x, i) => ({ id: 'q' + (i + 1), question: 'Question ' + (i + 1) + '?', options: [{ label: 'Yes' }, { label: 'No' }] })))
caseTest('ASK-BATCH-LIVE-01', 'jump out of view', 'in Chromium, a 10-question card: Skip on Q1..Q8 in turn; the last jump moves focus to Q9 below the fold: Q9 is expanded, its header is focused and visible inside the pile\'s scroller', async (t) => {
  if (!chromeBinary()) { t.skip(LIVE_BROWSER.skipNoChrome); return }
  const page = await live.open(t, TEN, { needsBox: false })
  const state = await page.evaluate('(' + String(async function jump() {
    // The row's header is its first button (LITE's harness React drops an aria-expanded of false).
    const header = (id) => document.querySelector('[data-fishball-ask-question="' + id + '"] button')
    const row = (id) => document.querySelector('[data-fishball-ask-question="' + id + '"]')
    const settle = () => new Promise((resolve) => setTimeout(resolve, 120))
    // Unfold the pile (its section carries data-fishball-asks-open while open) before measuring.
    for (let i = 0; i < 40 && !document.querySelector('[data-fishball-asks-open]'); i++) {
      if (i % 5 === 0) document.querySelector('[data-fishball-asks-toggle]')?.click()
      await settle()
    }
    if (!document.querySelector('[data-fishball-asks-open]')) return { missing: 'an open pile' }
    for (let i = 0; i < 40 && !header('q10'); i++) await settle()
    if (!row('q1')) return { missing: 'rows' }
    // LITE's harness React rebuilds the DOM on each render: every element is looked up again after an action.
    const scrollerOf = () => { let at = row('q1')?.parentElement; while (at && !['auto', 'scroll'].includes(getComputedStyle(at).overflowY)) at = at.parentElement; return at }
    if (!scrollerOf()) return { missing: 'scroller' }
    // Skip Q1..Q8 one after the other: each Skip jumps to the next unmarked row, the last one to Q9. LITE's harness
    // React rebuilds the DOM (scroller back at the top) on each render, so Q9, below the fold, is only in view if the
    // jump scrolls the pile's scroller to it.
    const inView = (el) => { const r = el.getBoundingClientRect(); const s = scrollerOf().getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1 }
    header('q1').click(); await settle()
    for (let n = 1; n <= 8; n++) {
      const skip = [...row('q' + n).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Skip')
      if (!skip) return { missing: 'Skip on q' + n }
      skip.click(); await settle()
    }
    const active = document.activeElement
    const scroller = scrollerOf()
    return {
      overflows: scroller.scrollHeight > scroller.clientHeight, scrollTop: scroller.scrollTop,
      focusedRow: active?.closest('[data-fishball-ask-question]')?.getAttribute('data-fishball-ask-question') ?? null,
      focusedIsHeader: active === header(active?.closest('[data-fishball-ask-question]')?.getAttribute('data-fishball-ask-question') ?? ''),
      // The open row carries data-fishball-ask-expanded (LITE's React writes true as '' and drops false).
      expanded: row('q9')?.hasAttribute('data-fishball-ask-expanded') ?? false,
      marked: row('q8')?.getAttribute('data-fishball-ask-marked'),
      after: header('q9') ? inView(header('q9')) : null,
    }
  }) + ')()')
  assert.equal(state.missing, undefined, JSON.stringify(state))
  assert.ok(state.overflows, 'precondition: the pile scrolls: ' + JSON.stringify(state))
  assert.equal(state.marked, MARK.skipped, 'Q8 is marked skipped')
  assert.deepEqual([state.focusedRow, state.focusedIsHeader, state.expanded], ['q9', true, true], 'focus is on Q9\'s expanded header: ' + JSON.stringify(state))
  assert.equal(state.after, true, 'Q9 (below the fold) is scrolled into view inside the pile: ' + JSON.stringify(state))
  assert.deepEqual(await page.errors(), [])
})

// ===================================================== R10: the growing answer box (live Chromium)
/**
 * R10 as the user changed it (2026-11-29, relayed by the lead): EVERY answer box (a question's own answer,
 * a permission's reason, a plan review's feedback) is 2 text lines tall when empty, grows with its text to
 * 4 lines, then stays at 4 lines and scrolls inside itself (it is then marked data-fishball-ask-scrollable);
 * text wraps, overflow-x hidden; the native scrollbar is hidden and an overlay thumb shows only while the
 * pointer is over the box or it scrolls (data-fishball-ask-scrollbar). BVA over the text: 0, 1, 4, 5, 8 lines.
 * Measured in Chromium: clientHeight / scrollHeight against the box's own computed line height and padding.
 */
const BOX = Object.freeze({ epsilonPx: 1, emptyLines: 2, growMax: 4, longWord: 'x'.repeat(400), idleMs: 6000,
  lines: (n) => Array.from({ length: n }, (_x, i) => 'line ' + (i + 1)).join('\n') })
const live = asksLive()
after(() => live.stop())
const near = (a, b) => Math.abs(a - b) <= BOX.epsilonPx
const linesTall = (m, n) => m.padTop + m.padBottom + n * m.lineHeight
const show = (m) => JSON.stringify(m)
/** One open answer box of each kind (the lone row of the pile starts open). */
const BOX_KINDS = Object.freeze([
  ['question', () => card('box-question', [FORM.free])],
  // 'plan feedback' and 'permission reason' withdrawn: NO-DIRECT-TO-USER parts 1 and 2 (the user, 2026-11-30, R5).
])

for (const [kind, make] of BOX_KINDS) {
  caseTest('ASK-BOX-BVA-01', kind + ': 0, 1, 4, 5 and 8 lines', 'the ' + kind + ' box: empty and 1 line -> 2 lines tall; 4 lines -> 4 lines tall, not scrollable; 5 and 8 lines -> stays 4 lines, scrolls inside (scrollable); a 400-character word wraps, overflow-x hidden', async (t) => {
    if (!chromeBinary()) { t.skip(LIVE_BROWSER.skipNoChrome); return }
    const box = await live.open(t, make())
    const empty = await box.metrics()
    assert.equal(empty.missing, undefined, 'no answer box')
    assert.equal(empty.boxes, 1, 'one open answer box')
    assert.ok(near(empty.clientHeight, linesTall(empty, BOX.emptyLines)), 'empty: 2 lines tall, got ' + show(empty))
    const one = await box.type('one line')
    assert.ok(near(one.clientHeight, linesTall(one, BOX.emptyLines)), '1 line: still 2 lines tall, got ' + show(one))
    const four_ = await box.type(BOX.lines(BOX.growMax))
    assert.ok(near(four_.clientHeight, linesTall(four_, BOX.growMax)), '4 lines: 4 lines tall, got ' + show(four_))
    assert.ok(four_.scrollHeight <= four_.clientHeight + BOX.epsilonPx, '4 lines fit without scrolling')
    assert.equal(four_.scrollable, false, '4 lines: not scrollable')
    for (const n of [BOX.growMax + 1, 2 * BOX.growMax]) {
      const m = await box.type(BOX.lines(n))
      assert.ok(near(m.clientHeight, linesTall(m, BOX.growMax)), n + ' lines: the height stays at 4 lines, got ' + show(m))
      assert.ok(m.scrollHeight >= m.clientHeight + m.lineHeight - BOX.epsilonPx, n + ' lines scroll inside the box')
      assert.equal(m.scrollable, true, n + ' lines: marked scrollable')
      assert.ok(['auto', 'scroll'].includes(m.overflowY), n + ' lines: it scrolls vertically (overflow-y ' + m.overflowY + ')')
    }
    const wide = await box.type(BOX.longWord)
    assert.equal(wide.overflowX, 'hidden', 'no horizontal scrollbar')
    assert.ok(wide.scrollWidth <= wide.clientWidth + BOX.epsilonPx, 'a long word wraps: ' + show(wide))
    assert.deepEqual(await box.errors(), [])
  })
}

caseTest('ASK-BOX-ST-01', 'overlay scrollbar', 'hovered at 4 lines (no overflow): no thumb; with 8 lines: the native scrollbar is hidden; the overlay thumb is invisible normally, visible while the pointer is over the box, invisible after it leaves, visible while it scrolls and invisible again after a pause', async (t) => {
  if (!chromeBinary()) { t.skip(LIVE_BROWSER.skipNoChrome); return }
  const box = await live.open(t, card('bar-card', [FORM.free]))
  await box.leave()
  // Review fix (the lead's relay, 2026-11-29): the thumb needs overflow AND hover/scroll; at 4 lines (no overflow) a hover shows nothing.
  await box.type(BOX.lines(BOX.growMax))
  await box.hover()
  const fits = await box.until(String((m) => m.thumbOpacity !== 0), 400)
  assert.equal(fits.thumbOpacity, 0, 'hovered without overflow: the thumb stays invisible, got ' + show(fits))
  await box.leave()
  const idle = await box.type(BOX.lines(2 * BOX.growMax))
  assert.equal(idle.scrollbarWidth, 'none', 'the native scrollbar is hidden: ' + show(idle))
  assert.equal(idle.thumbOpacity, 0, 'not hovered: the overlay thumb is invisible, got ' + show(idle))
  const visible = String((m) => m.scrollbarShown && m.thumbOpacity > 0)
  const invisible = String((m) => !m.scrollbarShown && m.thumbOpacity === 0)
  await box.hover()
  const hovered = await box.until(visible)
  assert.ok(hovered.scrollbarShown && hovered.thumbOpacity > 0, 'hovered: the thumb shows, got ' + show(hovered))
  await box.leave()
  const left = await box.until(invisible)
  assert.ok(!left.scrollbarShown && left.thumbOpacity === 0, 'the pointer left: invisible again, got ' + show(left))
  await box.scroll()
  const scrolling = await box.until(visible)
  assert.ok(scrolling.scrollbarShown && scrolling.thumbOpacity > 0, 'while scrolling: the thumb shows, got ' + show(scrolling))
  const after_ = await box.until(invisible, BOX.idleMs)
  assert.ok(!after_.scrollbarShown && after_.thumbOpacity === 0, 'after scrolling stops: invisible again, got ' + show(after_))
})


// ===================================================== the whole panel decides (the user, 2026-11-30: R1–R6)
/**
 * Black-box rows from the requirements alone. Auto-send now waits for EVERY pending question row of the
 * "Waiting for you" panel, across every one of Fishball's own cards ({cardId, answers}; a managed session's
 * question is never a row since NO-DIRECT-TO-USER, 2026-11-30, so the rows once "own + managed" use two own
 * cards); until then Confirm / Skip only marks and focus goes to the first unmarked question row of the
 * panel, top to bottom (read from the drawn row order), whichever card holds it. Techniques: DT (which card
 * is marked last × Confirm / Skip), ST (a card arrives mid-answer: marked → still marked → all sent),
 * BVA (1 | 2 question rows in the panel, a permission row beside the one), EP (the skip shape and the
 * never-touched / drafted-but-unmarked question).
 */
const PANEL = Object.freeze({
  /** Test data: a third own card's lone question and labels marked "(Recommended)". */
  extra: { id: 'panel-extra', question: 'Should the panel test add a changelog?', options: [{ label: 'Yes' }, { label: 'No' }] },
  recommended: { id: 'panel-rec', question: 'Which mirror should the panel test use?', options: [{ label: 'North (Recommended)' }, { label: 'South' }] },
  recommendedMulti: { id: 'panel-rec-multi', question: 'Which regions should the panel test cover?', multi_select: true, options: [{ label: 'East (Recommended)' }, { label: 'West' }] },
  selected: 'data-selected',
})
/** Every question row of the panel in drawn order: {handle, id, mark}. */
const panelOrder = (page) => page.rows().flatMap((row) => findAll([row], (node) => node.props[MARK.question] !== undefined).slice(0, 1)
  .map((hook) => ({ handle: String(row.props[ASK.card]), id: String(hook.props[MARK.question]), mark: hook.props[MARK.marked] ?? null })))
/** Focus is on the first unmarked question row of the panel, top to bottom; `expected` (optional) names it. */
function expectFocusOnFirstUnmarked(page, cards, expected) {
  const first = panelOrder(page).find((row) => row.mark === null)
  assert.ok(first, 'no unmarked question row is left')
  const ask = cards.find((c) => String(c.handle) === first.handle)
  const q = ask.questions.find((item) => item.id === first.id)
  if (expected) assert.deepEqual([first.handle, first.id], [String(expected[0].handle), expected[1].id], 'the first unmarked row of the panel')
  expectFocusOn(page, ask, q)
}
/** Give `q` an answer (its first option, or text when it has none) and press `label`; answers the expected item. */
async function markRow(page, ask, q, label) {
  if (label === UI.send) {
    if (q.options?.length) await pick(page, ask, q, q.options[0].label)
    else await typeAnswer(page, ask, q, FORM.text)
  }
  await act(page, ask, q, label)
  if (label === UI.skip) return { id: q.id, selected: [] }
  return q.options?.length ? { id: q.id, selected: [q.options[0].label] } : { id: q.id, selected: [], custom: FORM.text }
}
// NO-DIRECT-TO-USER (R2/R5, 2026-11-30): only Fishball's own cards are rows, so every body is the merged {cards} send.
const bodyKey = (ask) => ({ cardId: ask.cardId })
/** The one POST body for `ask` alone: {cards: [{cardId, answers}]}. */
const bodyFor = (ask, answers) => ownPost({ cardId: ask.cardId, answers })
/** The POSTed bodies as one entry per card. */
const sentCards = (bodies) => bodies.flatMap((body) => (Array.isArray(body.cards) ? body.cards : [body]))
/** R3: compare entries by card, each card's answers keyed by question id (their order is not the subject). */
const keyed = (bodies) => byCard(bodies).map((body) => ({ ...body, answers: [...body.answers].sort((a, b) => a.id.localeCompare(b.id)) }))
/**
 * The POSTs since `from` carry exactly `entries` (one per card); the merged send (2026-11-30): every card
 * travels in ONE {cards} POST, never as a {cardId, answers} body, and no body carries a handle (no managed send).
 */
function expectSent(page, from, entries, message) {
  const bodies = posts(page).slice(from)
  assert.deepEqual(keyed(sentCards(bodies)), keyed(entries), message)
  assert.equal(bodies.length, entries.length ? 1 : 0, 'the cards travel in exactly one POST: ' + JSON.stringify(bodies))
  for (const body of bodies) assert.deepEqual(Object.keys(body), ['cards'], 'a POST is {cards: [...]}: ' + JSON.stringify(body))
}
/** The POST count when `cards` are sent together: one for every card at once. */
const postCount = (cards) => (cards.length ? 1 : 0)

// Updated for the merged send (the lead, 2026-11-30, final rule 1/2): Fishball's {cards} POST waits for every question row.
for (const label of [UI.send, UI.skip]) {
  for (const last of ['two-question', 'one-question']) {
    caseTest('ASK-PANEL-DT-01', label + ', ' + last + ' card marked last', 'own two-question card + another own one-question card: ' + label + ' marks without a POST (even the one-question card\'s only row while the other card is pending); focus goes to the first unmarked row of the panel; the last mark sends both cards at once in one {cards} POST, each with only its own answers', async (t) => {
      const page = await openPage(t)
      // The lone question shares its id with the two-question card's first (FORM.free / FORM.first: 'branch'): answers stay per card.
      const lone = otherCard([FORM.free])
      const cards = [two, lone]
      await page.show(cards)
      const steps = last === 'two-question'
        ? [[lone, FORM.free], [two, FORM.first], [two, FORM.second]]
        : [[two, FORM.first], [two, FORM.second], [lone, FORM.free]]
      const given = new Map(cards.map((c) => [c, []]))
      for (const [index, [ask, q]] of steps.entries()) {
        given.get(ask).push(await markRow(page, ask, q, label))
        if (index === steps.length - 1) break
        assert.equal(markOf(page, ask, q), label === UI.send ? MARK.answered : MARK.skipped, 'the row is marked')
        assert.deepEqual(posts(page), [], 'nothing is sent while a row is unmarked (after ' + ask.handle + '/' + q.id + ')')
        expectFocusOnFirstUnmarked(page, cards)
      }
      assert.equal(posts(page).length, postCount(cards), 'both cards go in one send: ' + JSON.stringify(posts(page)))
      expectSent(page, 0, cards.map((c) => ({ ...bodyKey(c), answers: given.get(c) })), 'both cards in one {cards} POST, each with only its own answers')
    })
  }
}

caseTest('ASK-PANEL-DT-02', 'three cards, focus across cards', 'own 2-question card, another own 2-question card, own 1-question card: marking rows out of order always moves focus to the first unmarked question row of the whole panel, top to bottom, in whichever card it is; one {cards} POST only after the last mark', async (t) => {
  const page = await openPage(t)
  const middle = otherCard([BIG.third, BIG.fourth])
  const lone = card('panel-lone', [PANEL.extra])
  const cards = [two, middle, lone]
  await page.show(cards)
  const order = panelOrder(page)
  assert.equal(order.length, 5, 'five question rows: ' + JSON.stringify(order))
  const find = ({ handle, id }) => { const ask = cards.find((c) => String(c.handle) === handle); return [ask, ask.questions.find((q) => q.id === id)] }
  // Mark the last drawn row first, then the first, then the middle ones from the bottom up.
  const sequence = [order[4], order[0], order[3], order[2], order[1]].map(find)
  const given = new Map(cards.map((c) => [c, []]))
  for (const [index, [ask, q]] of sequence.entries()) {
    const label = index % 2 ? UI.skip : UI.send
    given.get(ask).push(await markRow(page, ask, q, label))
    if (index === sequence.length - 1) break
    assert.deepEqual(posts(page), [], 'no POST after mark ' + (index + 1))
    expectFocusOnFirstUnmarked(page, cards)
  }
  assert.equal(posts(page).length, postCount(cards), 'one {cards} POST for every card (merged send, 2026-11-30)')
  expectSent(page, 0, cards.map((c) => ({ ...bodyKey(c), answers: given.get(c) })), 'each card its own answers')
})

/** BVA over the panel's question rows: exactly 1 sends at once; 2 (on two one-question cards) waits. */
const LONE_PANELS = Object.freeze([
  ['1 own row', () => [card('panel-one', [PANEL.extra])], true],
  // R5: a (removed) permission card beside it draws no row, so the own row is still the panel's only one.
  ['1 own row beside a removed permission card', () => [card('panel-one-p', [PANEL.extra]), removedPermissionCard({ sessionId: FORM.sessionId })], true],
  ['2 rows on two own one-question cards', () => [card('panel-two-a', [PANEL.extra]), card('panel-two-b', [FORM.free])], false],
])
for (const [name, make, atOnce] of LONE_PANELS) {
  for (const label of [UI.send, UI.skip]) {
    const outcome = atOnce ? 'sends it at once (one POST)' : 'only marks it (no POST) and focus goes to the other row'
    caseTest('ASK-PANEL-BVA-01', name + ': ' + label, 'a panel with ' + name + ': ' + label + ' on the first question row ' + outcome, async (t) => {
      const page = await openPage(t)
      const cards = make()
      await page.show(cards)
      const [ask] = cards
      const q = ask.questions[0]
      const item = await markRow(page, ask, q, label)
      if (atOnce) {
        assert.deepEqual(posts(page), [bodyFor(ask, [item])], 'the only question row sends at once')
      } else {
        assert.deepEqual(posts(page), [], 'two question rows in the panel: the first mark does not send')
        expectFocusOnFirstUnmarked(page, cards, [cards[1], cards[1].questions[0]])
      }
    })
  }
}

/** R2: what arrives mid-answer (an own card; the managed-card partition was withdrawn 2026-11-30) × the earlier marks. */
for (const [kind, arriving] of [['own', () => card('panel-arrived', [PANEL.extra])]]) {
  caseTest('ASK-PANEL-ST-01', 'a ' + kind + ' card arrives mid-answer', 'Q1 of a two-question card answered, then a frame adds a ' + kind + ' card: Q1 keeps its mark and its chosen value; skipping Q2 does NOT send and focus jumps to the new card\'s question; marking it sends both cards at once', async (t) => {
    const page = await openPage(t)
    await page.show([two])
    const first = await markRow(page, two, FORM.first, UI.send)
    assert.deepEqual(posts(page), [])
    const added = arriving()
    const cards = [two, added]
    await page.show(cards)
    assert.equal(markOf(page, two, FORM.first), MARK.answered, 'the new card does not reset an earlier mark')
    assert.equal(markOf(page, two, FORM.second), null)
    assert.equal(markOf(page, added, PANEL.extra), null, 'the new card\'s question is pending')
    await openRow(page, two, FORM.first)
    assert.equal(choiceOf(page, two, FORM.first, FORM.first.options[0].label).props.checked, true, 'the marked value is kept')
    const second = await markRow(page, two, FORM.second, UI.skip)
    assert.equal(markOf(page, two, FORM.second), MARK.skipped)
    assert.deepEqual(posts(page), [], 'finishing the earlier card does not send while the new own card\'s question is pending')
    expectFocusOnFirstUnmarked(page, cards, [added, PANEL.extra])
    const third = await markRow(page, added, PANEL.extra, UI.send)
    assert.equal(posts(page).length, postCount(cards), 'both cards are sent once, in one {cards} POST')
    expectSent(page, 0, [{ ...bodyKey(two), answers: [first, second] }, { ...bodyKey(added), answers: [third] }])
  })
}

caseTest('ASK-PANEL-ST-02', 'arrivals keep skips and drafts', 'two frames add cards one after the other while marks and a draft exist: skipped and answered marks stay, the unmarked draft stays unmarked and unsent, the bottom button still counts only the marks', async (t) => {
  const page = await openPage(t)
  const first = otherCard([BIG.third, BIG.fourth])
  await page.show([first])
  await markRow(page, first, BIG.third, UI.skip)
  const lone = card('panel-later', [PANEL.extra])
  await page.show([first, lone])
  await pick(page, lone, PANEL.extra, PANEL.extra.options[1].label)
  const later = card('panel-latest', [FORM.free])
  await page.show([first, lone, later])
  assert.deepEqual([markOf(page, first, BIG.third), markOf(page, first, BIG.fourth), markOf(page, lone, PANEL.extra), markOf(page, later, FORM.free)],
    [MARK.skipped, null, null, null], 'only the skip is a mark; the draft is not')
  await openRow(page, lone, PANEL.extra)
  assert.equal(choiceOf(page, lone, PANEL.extra, PANEL.extra.options[1].label).props.checked, true, 'the draft survives two arrivals')
  assert.deepEqual(posts(page), [])
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page), [bodyFor(first, [{ id: BIG.third.id, selected: [] }])], 'the bottom button sends only the mark')
})

caseTest('ASK-PANEL-ST-03', 'bottom button across cards', 'marks on two own cards with other rows pending: the bottom button sends one POST per card with marks (only the marked answers); the unmarked rows stay pending and a card with no marks gets no POST', async (t) => {
  const page = await openPage(t)
  const second = otherCard([BIG.third, BIG.fourth])
  const untouched = card('panel-untouched', [PANEL.extra])
  await page.show([two, second, untouched])
  const own = await markRow(page, two, FORM.second, UI.send)
  const skipped = await markRow(page, second, BIG.fourth, UI.skip)
  assert.deepEqual(posts(page), [])
  await press(bottomOf(page).button)
  assert.equal(posts(page).length, 1, 'one {cards} POST for every card with marks: ' + JSON.stringify(posts(page)))
  expectSent(page, 0, [{ ...bodyKey(two), answers: [own] }, { ...bodyKey(second), answers: [skipped] }])
  for (const [ask, q] of [[two, FORM.first], [second, BIG.third], [untouched, PANEL.extra]]) assert.equal(markOf(page, ask, q), null, q.id + ' stays pending')
})

/** R6: Skip's shape whatever the draft (EP: no draft, an option, typed text, both) on an own card (the managed partition was withdrawn 2026-11-30). */
const DRAFTS = Object.freeze([
  ['no draft', async () => {}],
  ['an option picked', async (page, ask, q) => pick(page, ask, q, q.options[0].label)],
  ['text typed', async (page, ask, q) => typeAnswer(page, ask, q, FORM.text)],
  ['an option and text', async (page, ask, q) => { await pick(page, ask, q, q.options[0].label); await typeAnswer(page, ask, q, FORM.text) }],
])
for (const [kind, make] of [['own', (qs) => card('panel-skip', qs)]]) {
  for (const [draft, prepare] of DRAFTS) {
    caseTest('ASK-PANEL-EP-01', kind + ' card, ' + draft, 'Skip on a ' + kind + ' card\'s row after ' + draft + ' sends {id, selected: []} with no custom, alone (one-row panel) and as a mark completed by a second row', async (t) => {
      const page = await openPage(t)
      const ask = make([PANEL.recommended, PANEL.extra])
      await page.show([ask])
      await prepare(page, ask, PANEL.recommended)
      await act(page, ask, PANEL.recommended, UI.skip)
      assert.equal(markOf(page, ask, PANEL.recommended), MARK.skipped)
      await act(page, ask, PANEL.extra, UI.skip)
      assert.deepEqual(posts(page), [bodyFor(ask, [{ id: PANEL.recommended.id, selected: [] }, { id: PANEL.extra.id, selected: [] }])])
      for (const item of sentCards(posts(page))[0].answers) assert.ok(!('custom' in item), 'a skip carries no custom: ' + JSON.stringify(item))
    })
  }
}

caseTest('ASK-PANEL-EP-02', 'untouched and drafted rows are never sent', 'two own cards: one row confirmed, one skipped, one drafted but not marked, one never touched; the bottom button sends only the two marks; the drafted and the untouched rows are in no POST', async (t) => {
  const page = await openPage(t)
  const second = otherCard([BIG.third, BIG.fourth])
  await page.show([two, second])
  const confirmed = await markRow(page, two, FORM.first, UI.send)
  await pick(page, two, FORM.second, FORM.second.options[1].label)
  const skipped = await markRow(page, second, BIG.fourth, UI.skip)
  assert.deepEqual(posts(page), [])
  await press(bottomOf(page).button)
  expectSent(page, 0, [{ ...bodyKey(two), answers: [confirmed] }, { ...bodyKey(second), answers: [skipped] }])
  const sentIds = sentCards(posts(page)).flatMap((body) => body.answers.map((a) => body.cardId + '/' + a.id))
  for (const [ask, q] of [[two, FORM.second], [second, BIG.third]]) assert.ok(!sentIds.includes(ask.handle + '/' + q.id), q.id + ' was never marked and is not sent')
})

for (const [kind, make] of [['own', (qs) => card('panel-fresh', qs)]]) {
  caseTest('ASK-PANEL-EP-03', kind + ' card: nothing pre-selected', 'a ' + kind + ' card whose first options end in "(Recommended)" (single and multi): opened, no option is checked or data-selected, Confirm is disabled, and nothing is sent', async (t) => {
    const page = await openPage(t)
    const ask = make([PANEL.recommended, PANEL.recommendedMulti])
    await page.show([ask])
    for (const q of ask.questions) {
      await openRow(page, ask, q)
      const inputs = inRow(page, ask, q, (node) => node.tag === 'input')
      assert.equal(inputs.length, q.options.length, 'one control per option')
      assert.deepEqual(inputs.filter((node) => isSet(node, 'checked')).map((node) => node.props.value), [], 'no option is checked on render: ' + q.id)
      assert.deepEqual(inRow(page, ask, q, (node) => isSet(node, PANEL.selected)).map(textOf), [], 'no option is data-selected on render: ' + q.id)
      assert.deepEqual(inRow(page, ask, q, (node) => String(node.props['aria-checked']) === 'true').map(textOf), [], 'no option reads as checked: ' + q.id)
      assert.ok(actionOf(page, ask, q, UI.send).props.disabled, 'Confirm waits for a choice: ' + q.id)
    }
    assert.deepEqual(posts(page), [])
  })
}

// ===================================================== R2 in Chromium: a card arrives mid-answer
const PANEL_LIVE = Object.freeze({
  manager: 'fbtest-live-manager', shotEnv: 'FB_SHOT_DIR', shot: 'ASK-PANEL-LIVE-01.png',
  a: card('live-panel-a', [{ id: 'la1', question: 'Live A first?', options: [{ label: 'Yes' }, { label: 'No' }] }, { id: 'la2', question: 'Live A second?', options: [{ label: 'Yes' }, { label: 'No' }] }]),
  b: card('live-panel-b', [{ id: 'lb1', question: 'Live B only?', options: [{ label: 'Yes' }, { label: 'No' }] }]),
})
caseTest('ASK-PANEL-LIVE-01', 'card arrives mid-answer', 'in Chromium: own card A (2 questions), Skip A1; a frame adds card B (1 question); Skip A2 → no POST, and focus is on B\'s question header, expanded (a PNG of the panel goes to $FB_SHOT_DIR when set)', async (t) => {
  if (!chromeBinary()) { t.skip(LIVE_BROWSER.skipNoChrome); return }
  const page = await live.open(t, PANEL_LIVE.a, { needsBox: false })
  const own = (c) => ({ ...c, sessionId: PANEL_LIVE.manager })
  const frame = { managerSessionId: PANEL_LIVE.manager, cards: [own(PANEL_LIVE.a), own(PANEL_LIVE.b)] }
  const state = await page.evaluate('(' + String(async function arrive(frame) {
    const posted = window.__panelPosts = []
    // Uncaught page errors (a render that throws empties the panel); reported with the state.
    const thrown = []
    window.addEventListener('error', (e) => thrown.push(String(e.error?.stack ?? e.message).split('\n').slice(0, 2).join(' ')))
    const base = window.fetch.bind(window)
    // Record the answer POSTs and accept them (200 {ok:true}); other requests go through.
    window.fetch = async (url, init = {}) => {
      if (String(init.method ?? 'GET').toUpperCase() !== 'POST') return base(url, init)
      posted.push({ url: String(url), body: (() => { try { return JSON.parse(init.body) } catch { return String(init.body) } })() })
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const settle = () => new Promise((resolve) => setTimeout(resolve, 120))
    // LITE's harness React rebuilds the DOM on each render: every element is looked up again after an action.
    const row = (id) => document.querySelector('[data-fishball-ask-question="' + id + '"]')
    const header = (id) => row(id)?.querySelector('button')
    const skipOf = (id) => [...(row(id)?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Skip')
    for (let i = 0; i < 40 && !document.querySelector('[data-fishball-asks-open]'); i++) {
      if (i % 5 === 0) document.querySelector('[data-fishball-asks-toggle]')?.click()
      await settle()
    }
    for (let i = 0; i < 40 && !row('la2'); i++) await settle()
    if (!row('la1')) return { missing: 'A rows' }
    const skip = async (id) => {
      if (!skipOf(id)) { header(id)?.click(); await settle() }
      const button = skipOf(id)
      if (!button) return false
      button.click(); await settle()
      return true
    }
    if (!await skip('la1')) return { missing: 'Skip on la1' }
    const afterFirst = posted.length
    window.asksProbe.deliver(frame)
    for (let i = 0; i < 40 && !row('lb1'); i++) await settle()
    if (!row('lb1')) return { missing: 'B row' }
    const beforeSecond = ['la1', 'la2', 'lb1'].map((id) => row(id)?.getAttribute('data-fishball-ask-marked') ?? null)
    if (!await skip('la2')) return { missing: 'Skip on la2' }
    await settle()
    const active = document.activeElement
    const focusedRow = active?.closest('[data-fishball-ask-question]')?.getAttribute('data-fishball-ask-question') ?? null
    return {
      afterFirst, posts: posted.length, bodies: posted,
      marks: ['la1', 'la2', 'lb1'].map((id) => row(id)?.getAttribute('data-fishball-ask-marked') ?? null),
      focusedRow, focusedIsHeader: Boolean(active) && active === header('lb1'),
      expanded: row('lb1')?.hasAttribute('data-fishball-ask-expanded') ?? false,
      headerExpanded: header('lb1')?.getAttribute('aria-expanded') ?? null,
      beforeSecond, rowsLeft: document.querySelectorAll('[data-fishball-ask-question]').length, thrown,
    }
  }) + ')(' + JSON.stringify(frame) + ')')
  const dir = process.env[PANEL_LIVE.shotEnv]
  if (dir) await page.screenshot(path.join(dir, PANEL_LIVE.shot))
  assert.equal(state.missing, undefined, JSON.stringify(state))
  assert.equal(state.afterFirst, 0, 'Skip on A1 of a 2-question panel does not POST')
  assert.deepEqual(state.beforeSecond, [MARK.skipped, null, null], 'the arriving frame keeps A1 skipped: ' + JSON.stringify(state))
  assert.deepEqual(state.thrown, [], 'the page threw (rows left: ' + state.rowsLeft + '): ' + JSON.stringify(state))
  assert.equal(state.posts, 0, 'no POST while B\'s question is pending: ' + JSON.stringify(state.bodies))
  assert.deepEqual(state.marks, [MARK.skipped, MARK.skipped, null], 'A1 and A2 skipped, B pending: ' + JSON.stringify(state))
  assert.deepEqual([state.focusedRow, state.focusedIsHeader, state.expanded], ['lb1', true, true], 'focus is on B\'s expanded header: ' + JSON.stringify(state))
  assert.deepEqual(await page.errors(), [])
})


// ===================================================== merged send (the user, 2026-11-30: A–E; the lead's final rules)
/**
 * Black-box rows from the requirements alone. Confirm / Skip only stores a local mark (the row shows the answer or
 * "Skipped", stays editable; Undo removes an unsent mark). Fishball's own cards travel in ONE POST
 * {cards: [{cardId, answers}]} (panel order, question order): automatically once every own question row is marked
 * (an unmarked managed row does not hold it back, the lead's final rule 1), or from the footer with only the marks so
 * far. A managed card still POSTs {handle, answers} once every question row of the panel is marked, or from the
 * footer. A send's refusal shows once beside the footer and keeps the marks. Regression rows B1–B3 are the user's
 * staging reports. Techniques: BVA (1 | 2 | 3 own cards; 0 | some | all rows marked), DT (row kind × what is still
 * unmarked → sends or waits), ST (unmarked → marked → undone / re-marked → sent → locked → dropped; refused → still
 * marked), EP (where marks live: re-render, a new card, a reload, a frame without a manager; en / zh labels).
 */
const MERGED = Object.freeze({
  undo: 'data-fishball-ask-undo',
  label: Object.freeze({ en: Object.freeze({ undo: 'Undo', send: MARK.bottomLabel }), zh: Object.freeze({ undo: '撤销', send: '发送已回答的问题' }) }),
  third: card('merged-third', [{ id: 'merged-q', question: 'Should the merged send test tag the build?', options: [{ label: 'Tag' }, { label: 'Skip tag' }] }]),
})
/** The Undo control of an open row (by its hook; visible, not inside a hidden subtree), or undefined. */
function undoOf(page, ask, q) {
  const row = rowOf(page, ask, q)
  const parents = parentsOf([row])
  return findAll(row.children, (node) => node.props[MERGED.undo] !== undefined).find((node) => {
    for (let at = node; at; at = parents.get(at)) if (at.props.hidden === true) return false
    return true
  })
}
/**
 * The last focused element is `button` (a row action of `ask`/`q`): a button inside that row's hook element
 * (data-fishball-ask-question), not its header, and carrying the same attributes the action's host props set.
 */
function expectFocusOnAction(page, ask, q, button, name) {
  const focused = page.lastFocused()
  assert.ok(focused, 'nothing received focus')
  assert.equal(focused.localName, 'button', 'focus is on a button')
  assert.equal(focused.hasAttribute(ASK.expanded), false, 'focus is not on the row header')
  // The page DOM's parent is the nearest host element with a ref (fake-dom hostRef), so the row hook is not an
  // ancestor there; the button is told apart by the attributes its host props write (variant, disabled, data-/aria-).
  const written = (value) => (value === true ? '' : String(value))
  const own = Object.entries(button.props).filter(([key, value]) => /^(data-|aria-)/.test(key) && (typeof value === 'string' || value === true))
  for (const [key, value] of own) assert.equal(focused.getAttribute(key), written(value), 'the focused button is not ' + name + ' (' + key + ')')
  assert.equal(focused.hasAttribute('disabled'), Boolean(button.props.disabled), 'the focused button is not ' + name + ' (disabled)')
  for (const other of [UI.send, UI.skip].filter((label) => label !== name)) {
    const node = actionOf(page, ask, q, other)
    const distinct = node && Object.entries(node.props).filter(([key, value]) => /^(data-|aria-)/.test(key) && (typeof value === 'string' || value === true) && button.props[key] !== value)
    if (distinct?.length) assert.ok(distinct.some(([key, value]) => focused.getAttribute(key) !== written(value)), 'focus is on ' + other + ', not ' + name)
  }
}
/** Every own card's answers given so far, in one {cards} body: `entries` is [[ask, [answers…]], …] in panel order. */
const cardsBody = (entries) => ownPost(...entries.map(([ask, answers]) => ({ cardId: ask.cardId, answers })))
const marksOf = (page, ask) => ask.questions.map((q) => markOf(page, ask, q))

for (const label of [UI.send, UI.skip]) {
  caseTest('ASK-MERGED-REG-B1', label + ' with several rows pending', 'regression B1: two own cards (three rows): ' + label + ' on one row stores the mark only — no POST at all; the row stays in the pile marked, its value shown; the footer is enabled', async (t) => {
    const page = await openPage(t)
    await page.show([two, free])
    await markRow(page, two, FORM.second, label)
    assert.deepEqual(posts(page), [], 'a mark with other rows pending is not sent (nor queued)')
    assert.equal(markOf(page, two, FORM.second), label === UI.send ? MARK.answered : MARK.skipped)
    const shown = label === UI.send ? FORM.second.options[0].label : MARK.skippedWord
    assert.ok(visibleText(disclosure(rowOf(page, two, FORM.second))).includes(shown), 'the marked row shows ' + shown)
    expectPile(page, 3)
    assert.ok(!bottomOf(page).button.props.disabled, 'a mark enables the footer')
    assert.notEqual(page.storage().getItem(MARK.storageKey), null, 'the mark is stored in ' + MARK.storageKey)
  })
}

caseTest('ASK-MERGED-REG-B2', 'footer with some confirmed', 'regression B2: three own cards, two rows confirmed on two cards (one skipped, one answered), others untouched or drafted: the footer sends exactly ONE POST {cards} with exactly those two, in panel order; the other rows stay pending and unmarked; the footer is then disabled (nothing unsent)', async (t) => {
  const page = await openPage(t)
  const cards = [two, free, MERGED.third]
  await page.show(cards)
  const [q3] = MERGED.third.questions
  const skipped = await markRow(page, MERGED.third, q3, UI.skip)
  const answeredItem = await markRow(page, two, FORM.first, UI.send)
  await pick(page, two, FORM.second, FORM.second.options[1].label)
  assert.deepEqual(posts(page), [])
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page), [cardsBody([[two, [answeredItem]], [MERGED.third, [skipped]]])], 'one POST, only the marked answers, panel order')
  assert.deepEqual([markOf(page, two, FORM.second), markOf(page, free, FORM.free)], [null, null], 'the unmarked rows stay unmarked')
  assert.ok(bottomOf(page).button.props.disabled, 'nothing unsent: the footer is disabled')
  await page.show([{ ...two, questions: [FORM.second] }, free])
  expectPile(page, 2)
  await openRow(page, two, FORM.second)
  assert.equal(choiceOf(page, two, FORM.second, FORM.second.options[1].label).props.checked, true, 'the unmarked draft is kept')
})

for (const count of [2, 3]) {
  caseTest('ASK-MERGED-REG-B3', count + ' cards all answered', 'regression B3: ' + count + ' own cards, every row marked out of order: the last mark sends exactly ONE POST {cards} carrying every card (panel order, answers in question order), not only the first card', async (t) => {
    const page = await openPage(t)
    const cards = [two, free, MERGED.third].slice(0, count)
    await page.show(cards)
    const rows = cards.flatMap((ask) => ask.questions.map((q) => [ask, q])).reverse()
    const given = new Map(cards.map((ask) => [ask, []]))
    for (const [index, [ask, q]] of rows.entries()) {
      given.get(ask).unshift(await markRow(page, ask, q, index % 2 ? UI.skip : UI.send))
      if (index < rows.length - 1) assert.deepEqual(posts(page), [], 'no POST before the last own row is marked')
    }
    assert.deepEqual(posts(page), [cardsBody(cards.map((ask) => [ask, given.get(ask)]))], 'exactly one POST with every card')
  })
}

caseTest('ASK-MERGED-ST-01', 'Undo', 'Undo: absent on an unmarked row; on a marked unsent row it reads "Undo", and pressing it makes the row pending again (no mark, no POST), keeps the undone values as an editable draft and puts focus on that row\'s Confirm; the other marks stay; finishing the remaining rows then does not send (the undone row is pending)', async (t) => {
  const page = await openPage(t)
  await page.show([two, free])
  await openRow(page, two, FORM.first)
  assert.equal(undoOf(page, two, FORM.first), undefined, 'no Undo on an unmarked row')
  const kept = await markRow(page, two, FORM.first, UI.send)
  await markRow(page, free, FORM.free, UI.skip)
  await openRow(page, two, FORM.first)
  const undo = undoOf(page, two, FORM.first)
  assert.ok(undo, 'a marked unsent row offers Undo')
  assert.equal(textOf(undo).trim(), MERGED.label.en.undo)
  const focusBefore = page.focusCount()
  await press(undo)
  // A focus move may be scheduled after the render (a frame later in a browser); give it one quiet pause.
  await new Promise((resolve) => setTimeout(resolve, 50))
  await settle()
  assert.equal(markOf(page, two, FORM.first), null, 'Undo removes the mark')
  assert.equal(markOf(page, free, FORM.free), MARK.skipped, 'the other mark stays')
  assert.deepEqual(posts(page), [])
  assert.ok(isOpenRow(page, two, FORM.first), 'the undone row stays open')
  assert.equal(choiceOf(page, two, FORM.first, kept.selected[0]).props.checked, true, 'the undone value is the draft')
  assert.ok(!actionOf(page, two, FORM.first, UI.send).props.disabled, 'the draft can be confirmed again')
  assert.equal(undoOf(page, two, FORM.first), undefined, 'no Undo once the row is pending again')
  assert.ok(page.focusCount() > focusBefore, 'Undo moves focus')
  const focused = page.lastFocused()
  assert.equal(focused?.localName, 'button', 'focus is on a button')
  assert.equal(focused.hasAttribute(ASK.expanded), false, 'focus is on the row\'s Confirm, not its header')
  await markRow(page, two, FORM.second, UI.skip)
  assert.deepEqual(posts(page), [], 'the undone row is pending, so nothing is sent')
  await act(page, two, FORM.first, UI.send)
  assert.deepEqual(posts(page), [cardsBody([[two, [kept, { id: FORM.second.id, selected: [] }]], [free, [{ id: FORM.free.id, selected: [] }]]])])
})

caseTest('ASK-MERGED-ST-02', 'edit a confirmed mark', 'a confirmed row reopened shows its mark as the draft; a new pick + Confirm replaces the mark and the row shows the new answer, still with no POST; Skip then replaces it again; the final send carries only the last mark', async (t) => {
  const page = await openPage(t)
  await page.show([two, free])
  const [preview, stable] = FORM.first.options.map(({ label: l }) => l)
  await pick(page, two, FORM.first, preview)
  await act(page, two, FORM.first, UI.send)
  await openRow(page, two, FORM.first)
  assert.equal(choiceOf(page, two, FORM.first, preview).props.checked, true)
  await pick(page, two, FORM.first, stable)
  await act(page, two, FORM.first, UI.send)
  assert.ok(visibleText(disclosure(rowOf(page, two, FORM.first))).includes(stable), 'the row shows the new answer')
  assert.deepEqual(posts(page), [])
  await act(page, two, FORM.first, UI.skip)
  assert.equal(markOf(page, two, FORM.first), MARK.skipped)
  const second = await markRow(page, two, FORM.second, UI.send)
  const third = await markRow(page, free, FORM.free, UI.send)
  assert.deepEqual(posts(page), [cardsBody([[two, [{ id: FORM.first.id, selected: [] }, second]], [free, [third]]])])
})

caseTest('ASK-MERGED-ST-03', 'in flight, sent, dropped', 'a footer send in flight: the footer is disabled and the marked rows offer no Undo and cannot be re-confirmed; accepted: the sent rows stay answered and locked (no Undo) and the footer stays disabled until the next frame drops them; an unmarked row stays answerable', async (t) => {
  const gate = deferred()
  const page = await openPage(t, { answer: () => gate.promise })
  await page.show([two, free])
  const item = await markRow(page, two, FORM.first, UI.skip)
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page), [cardsBody([[two, [item]]])])
  assert.ok(bottomOf(page).button.props.disabled, 'disabled while the send is in flight')
  await openRow(page, two, FORM.first)
  assert.equal(undoOf(page, two, FORM.first), undefined, 'no Undo while the send is in flight')
  expectLocked(page, two, FORM.first)
  gate.resolve(answered())
  await settle()
  await openRow(page, two, FORM.first)
  assert.equal(markOf(page, two, FORM.first), MARK.skipped, 'the sent row stays shown as answered')
  assert.equal(undoOf(page, two, FORM.first), undefined, 'no Undo on a sent row')
  expectLocked(page, two, FORM.first)
  assert.ok(bottomOf(page).button.props.disabled, 'nothing unsent')
  await openRow(page, free, FORM.free)
  await typeAnswer(page, free, FORM.free, FORM.text)
  assert.ok(!actionOf(page, free, FORM.free, UI.send).props.disabled, 'an unmarked row stays answerable')
  await page.show([{ ...two, questions: [FORM.second] }, free])
  assert.equal(page.rows().filter((row) => String(row.props[ASK.card]) === two.handle).length, 1, 'the next frame drops the sent row')
})

caseTest('ASK-MERGED-ST-04', 'refused combined send', 'every own row marked: the ONE {cards} POST is refused (409 expired): every mark stays (unsent, Undo offered again), the refusal shows once beside the footer and in no row; the footer retry sends the same body once more', async (t) => {
  let reply = refusedReply
  const page = await openPage(t, { answer: () => reply() })
  await page.show([two, free])
  const given = [await markRow(page, two, FORM.first, UI.send), await markRow(page, two, FORM.second, UI.skip), await markRow(page, free, FORM.free, UI.send)]
  const body = cardsBody([[two, given.slice(0, 2)], [free, given.slice(2)]])
  assert.deepEqual(posts(page), [body])
  assert.deepEqual([...marksOf(page, two), ...marksOf(page, free)], [MARK.answered, MARK.skipped, MARK.answered], 'a refused send keeps every mark')
  expectFooterRefusal(page, UI.expiredText)
  await openRow(page, two, FORM.second)
  assert.ok(undoOf(page, two, FORM.second), 'the refused marks are unsent: Undo is offered')
  assert.ok(!bottomOf(page).button.props.disabled, 'the footer can retry')
  reply = answered
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page), [body, body], 'the retry sends the same body once')
  assert.equal(alertsWith(page, UI.expiredText).length, 0, 'the refusal is gone once the marks are sent')
})

caseTest('ASK-MERGED-EP-01', 'marks persist', 'marks live in sessionStorage "fishball-asks:marked": a re-render, a new own card arriving, a frame with managerSessionId null and a reload of the same tab all keep them (value shown, Undo offered); after the reload, marking the rest sends ONE {cards} POST with the restored marks', async (t) => {
  const store = memoryStorage()
  const first = await openPage(t, { storage: STORAGE.working(store) })
  await first.show([two])
  const a = await markRow(first, two, FORM.first, UI.send)
  await first.remount()
  await first.show([two])
  assert.equal(markOf(first, two, FORM.first), MARK.answered, 'kept across a re-render')
  await first.show([two, free])
  assert.equal(markOf(first, two, FORM.first), MARK.answered, 'kept when a new card arrives')
  await first.frame({ managerSessionId: null, cards: [] })
  await first.show([two, free])
  assert.equal(markOf(first, two, FORM.first), MARK.answered, 'a frame without a manager does not erase the marks')
  const b = await markRow(first, free, FORM.free, UI.skip)
  assert.deepEqual(posts(first), [], 'two.second is still pending')

  const reloaded = await openPage(t, { storage: STORAGE.working(store) })
  await reloaded.show([two, free])
  assert.deepEqual([markOf(reloaded, two, FORM.first), markOf(reloaded, two, FORM.second), markOf(reloaded, free, FORM.free)], [MARK.answered, null, MARK.skipped], 'kept across a reload of the tab')
  await openRow(reloaded, two, FORM.first)
  assert.equal(choiceOf(reloaded, two, FORM.first, a.selected[0]).props.checked, true, 'the marked value is shown after the reload')
  assert.ok(undoOf(reloaded, two, FORM.first), 'a restored mark is unsent: Undo is offered')
  const c = await markRow(reloaded, two, FORM.second, UI.skip)
  assert.deepEqual(posts(reloaded), [cardsBody([[two, [a, c]], [free, [b]]])], 'one POST with the restored marks')
})

// Re-baselined by NO-DIRECT-TO-USER (R2/R5, 2026-11-30): a managed card or a permission is never a row. With them
// in the frame, the footer sends ONE {cards} POST for the own marks and nothing else (no {handle} POST, no choice).
caseTest('ASK-MERGED-EP-02', 'own cards beside non-question cards', 'two own cards beside a managed-question card and a removed permission card in the frame: neither of those is drawn; the footer sends ONE {cards} POST for both own cards\' marks and no other POST; unmarked rows stay pending', async (t) => {
  const page = await openPage(t)
  const managed = managedCard([BIG.third, BIG.fourth])
  const approval = removedPermissionCard({ sessionId: FORM.sessionId })
  await page.show([two, managed, free, approval])
  assert.deepEqual(page.rows().filter((row) => [managed.handle, approval.handle].includes(String(row.props[ASK.card]))), [], 'a non-question card has a row')
  const own1 = await markRow(page, two, FORM.second, UI.send)
  const own2 = await markRow(page, free, FORM.free, UI.send)
  assert.deepEqual(posts(page), [], 'an own row is still unmarked: nothing automatic yet')
  await press(bottomOf(page).button)
  assert.deepEqual(page.answers(), [cardsBody([[two, [own1]], [free, [own2]]])], 'one {cards} POST, nothing for the non-question cards')
  assert.equal(markOf(page, two, FORM.first), null, 'unmarked own rows stay pending')
})
caseTest('ASK-MERGED-DT-01', 'own rows decide the send', 'DT over what else is in the frame when the last own row is marked: a managed-question card → the {cards} POST goes (that card is not a row); a removed permission card → it goes; another own row unmarked → nothing goes', async (t) => {
  for (const [name, extra, sends] of [['managed-question card', () => managedCard([BIG.third]), true], ['removed permission card', () => removedPermissionCard({ sessionId: FORM.sessionId }), true], ['another own row unmarked', () => MERGED.third, false]]) {
    await t.test(name, async (st) => {
      const page = await openPage(st)
      const other = extra()
      await page.show([two, other])
      const given = [await markRow(page, two, FORM.first, UI.skip), await markRow(page, two, FORM.second, UI.skip)]
      assert.deepEqual(page.answers(), sends ? [cardsBody([[two, given]])] : [], name)
    })
  }
})
caseTest('ASK-MERGED-EP-03', 'zh labels', 'in zh the footer reads "发送已回答的问题" and a marked row\'s Undo reads "撤销"', async (t) => {
  const page = await openPage(t)
  await page.show([two, free])
  await markRow(page, two, FORM.first, UI.skip)
  await page.setLang('zh')
  await page.show([two, free])
  assert.equal(textOf(bottomOf(page).button).trim(), MERGED.label.zh.send)
  await openRow(page, two, FORM.first)
  const undo = undoOf(page, two, FORM.first)
  assert.ok(undo, 'Undo on the marked row')
  assert.equal(textOf(undo).trim(), MERGED.label.zh.undo)
})


caseTest('ASK-MERGED-ST-01b', 'Undo after Skip', 'a row marked with Skip, reopened, Undo -> the row is pending (no mark, no POST), the draft is empty so Confirm is disabled, and focus lands on that row\'s Skip button (not lost); the other row\'s mark stays', async (t) => {
  const page = await openPage(t)
  await page.show([two, free])
  await markRow(page, two, FORM.first, UI.skip)
  await markRow(page, free, FORM.free, UI.skip)
  await openRow(page, two, FORM.first)
  const undo = undoOf(page, two, FORM.first)
  assert.ok(undo, 'a skipped, unsent row offers Undo')
  const focusBefore = page.focusCount()
  await press(undo)
  assert.equal(markOf(page, two, FORM.first), null, 'Undo removes the skip')
  assert.equal(markOf(page, free, FORM.free), MARK.skipped, 'the other mark stays')
  assert.deepEqual(posts(page), [])
  assert.ok(isOpenRow(page, two, FORM.first), 'the undone row stays open')
  assert.ok(FORM.first.options.every(({ label: l }) => !choiceOf(page, two, FORM.first, l).props.checked), 'a skip leaves no draft')
  assert.ok(actionOf(page, two, FORM.first, UI.send).props.disabled, 'Confirm is disabled with an empty draft')
  const skip = actionOf(page, two, FORM.first, UI.skip)
  assert.ok(skip && !skip.props.disabled, 'Skip is offered again')
  assert.ok(page.focusCount() > focusBefore, 'Undo moves focus (it is not lost)')
  expectFocusOnAction(page, two, FORM.first, skip, 'Skip')
})


// ===================================================== returned answers and the batch refusal (the user, 2026-11-30, final: R3, R5)
/**
 * R3: a card that comes back carries returnedAnswers [{id, selected, custom?, returnedAt}]; its rows show up MARKED with
 * those answers (unsent), so ONE footer press re-sends them in one {cards} POST; an Undo of a returned mark stays undone
 * across re-renders of the same frame, and a later return (a new returnedAt) marks the row again. R5: a refused combined
 * send shows one alert beside the footer starting with the "Nothing was sent…" sentence (en / zh), then the reason;
 * the marks are kept. Techniques: ST (returned → marked → sent; returned → undone → re-rendered → returned again),
 * EP (answered / skipped / custom returned answers; en / zh), DT (refusal reason partitions).
 */
const RETURNED = Object.freeze({
  at: Date.UTC(2026, 0, 2),
  later: Date.UTC(2026, 0, 3),
  refusal: Object.freeze({
    en: 'Nothing was sent: Fishball refused these answers as a whole. Your answers are kept; check the rows and send again.',
    zh: '没有发送任何回答：Fishball 整体拒绝了这些回答。你的回答已保留，请检查后重新发送。',
  }),
})
const returnedCard = (ask, answers, at = RETURNED.at) => ({ ...ask, returnedAnswers: answers.map((answer) => ({ ...answer, returnedAt: at })) })

caseTest('ASK-RETURNED-ST-01', 'returned rows arrive marked', 'R3: two own cards come back with returnedAnswers (an answered, a skipped and a custom answer) beside an untouched row: those rows show MARKED with the returned answers (answered / skipped), the untouched one is pending; nothing is sent on arrival; ONE footer press re-sends exactly the returned answers in one {cards} POST', async (t) => {
  const page = await openPage(t)
  const back = [{ id: FORM.first.id, selected: [FORM.first.options[1].label] }, { id: FORM.second.id, selected: [] }]
  const backFree = [{ id: FORM.free.id, selected: [], custom: FORM.text }]
  await page.show([returnedCard(two, back), returnedCard(free, backFree), MERGED.third])
  assert.deepEqual(posts(page), [], 'a returned card is not sent on arrival')
  assert.deepEqual([...marksOf(page, two), ...marksOf(page, free), ...marksOf(page, MERGED.third)], [MARK.answered, MARK.skipped, MARK.answered, null], 'returned rows are marked, the untouched one is not')
  assert.ok(visibleText(disclosure(rowOf(page, two, FORM.first))).includes(FORM.first.options[1].label), 'the returned answer is shown')
  await openRow(page, two, FORM.first)
  assert.equal(choiceOf(page, two, FORM.first, FORM.first.options[1].label).props.checked, true, 'the returned pick is the draft')
  assert.ok(undoOf(page, two, FORM.first), 'a returned mark is unsent: Undo is offered')
  const bottom = bottomOf(page)
  assert.ok(bottom.shown && !bottom.button.props.disabled, 'the footer can send them')
  await press(bottom.button)
  assert.deepEqual(posts(page), [cardsBody([[two, back], [free, backFree]])], 'one press, one {cards} POST with the returned answers')
})

caseTest('ASK-RETURNED-ST-02', 'Undo of a returned mark, then a new return', 'R3: Undo on a returned row makes it pending and it stays pending across re-renders and repeated frames with the SAME returnedAt; a frame with a NEW returnedAt marks it again', async (t) => {
  const page = await openPage(t)
  const back = [{ id: FORM.first.id, selected: [FORM.first.options[0].label] }]
  await page.show([returnedCard(two, back), free])
  assert.equal(markOf(page, two, FORM.first), MARK.answered, 'precondition: the returned row is marked')
  await openRow(page, two, FORM.first)
  await press(undoOf(page, two, FORM.first))
  assert.equal(markOf(page, two, FORM.first), null, 'Undo removes the returned mark')
  await page.remount()
  await page.show([returnedCard(two, back), free])
  assert.equal(markOf(page, two, FORM.first), null, 'the undo survives a re-render with the same returnedAt')
  await page.show([returnedCard(two, back), free, MERGED.third])
  assert.equal(markOf(page, two, FORM.first), null, 'the undo survives another frame with the same returnedAt')
  assert.deepEqual(posts(page), [])
  await page.show([returnedCard(two, back, RETURNED.later), free, MERGED.third])
  assert.equal(markOf(page, two, FORM.first), MARK.answered, 'a new return marks the row again')
})

caseTest('ASK-RETURNED-ST-03', 'returned rows complete the panel', 'R3 + C: when every own row is marked by returned answers plus the user\'s own marks, the last own mark sends ONE {cards} POST with both', async (t) => {
  const page = await openPage(t)
  const back = [{ id: FORM.first.id, selected: [] }, { id: FORM.second.id, selected: [FORM.second.options[0].label] }]
  await page.show([returnedCard(two, back), free])
  assert.deepEqual(posts(page), [])
  const item = await markRow(page, free, FORM.free, UI.send)
  assert.deepEqual(posts(page), [cardsBody([[two, back], [free, [item]]])])
})

for (const lang of ['en', 'zh']) {
  for (const [why, reply, reason] of [
    ['409 expired', () => ({ status: UI.conflict, json: { ok: false, code: UI.expired } }), UI.expiredText],
    ['409 already-settled', () => ({ status: UI.conflict, json: { ok: false, code: 'already-settled' } }), null],
  ]) {
    caseTest('ASK-REFUSAL-EP-01', lang + ', ' + why, 'R5 (' + lang + '): a refused combined footer send shows ONE alert beside the footer starting with the "nothing was sent" sentence, followed by the reason; in no row; every mark kept', async (t) => {
      const page = await openPage(t, { answer: reply })
      await page.show([two, free])
      // The row helpers find Confirm / Skip by their English labels; the language changes before the send.
      await markRow(page, two, FORM.first, UI.skip)
      await markRow(page, free, FORM.free, UI.skip)
      if (lang !== 'en') { await page.setLang(lang); await page.show([two, free]) }
      assert.equal(posts(page).length, 0, 'two.second is unmarked, so nothing is automatic')
      await press(bottomOf(page).button)
      assert.equal(posts(page).length, 1)
      const alerts = findAll(page.dock(), (node) => node.props.role === UI.alert)
      assert.equal(alerts.length, 1, 'one alert: ' + alerts.map(textOf).join(' | '))
      assert.equal(inAnyRow(page, alerts[0]), false, 'not inside a row')
      const { parent, parents } = bottomOf(page)
      assert.ok(findAll([parents.get(parent) ?? parent], (n) => n === alerts[0]).length > 0, 'beside the footer')
      const text = squeeze(textOf(alerts[0]))
      assert.ok(text.startsWith(RETURNED.refusal[lang]), 'the alert starts with the batch sentence: ' + text)
      const rest = text.slice(RETURNED.refusal[lang].length).trim()
      assert.ok(rest.length > 0, 'the reason follows the sentence: ' + text)
      if (reason && lang === 'en') assert.ok(rest.includes(reason), 'the reason is the refusal text: ' + text)
      assert.deepEqual([markOf(page, two, FORM.first), markOf(page, free, FORM.free)], [MARK.skipped, MARK.skipped], 'the marks are kept')
    })
  }
}


// ===================================================== no managed partial send (NO-DIRECT-TO-USER, R2/R5, 2026-11-30)
/**
 * The footer's managed partial send (R7 of the questions-merged-send work: a managed card's unmarked questions
 * filled with "not answered yet — ask again later" in a {handle, answers} POST) is gone with the managed rows: a
 * managed session's question is never a row, so nothing is ever sent for it. The ASK-FILLER rows now pin its absence:
 * BVA over the own marks beside a managed card (0 | 1 | 2), EP (automatic send), and the chunk's own words.
 */
const FILLER = Object.freeze({ custom: 'not answered yet \u2014 ask again later', chunk: path.join(import.meta.dirname, '..', 'client.asks.js') })
const MANAGED3 = Object.freeze([FORM.first, BIG.third, BIG.fourth])
/** Every POSTed answer, flattened. */
const allAnswers = (page) => posts(page).flatMap((body) => (Array.isArray(body.cards) ? body.cards.flatMap((c) => c.answers) : body.answers ?? []))
function expectNoManagedSend(page, managed) {
  assert.deepEqual(posts(page).filter((body) => 'handle' in body), [], 'a {handle} POST')
  assert.deepEqual(allAnswers(page).filter((a) => a.custom === FILLER.custom), [], 'a filler answer was sent')
  assert.deepEqual(posts(page).flatMap((body) => body.cards ?? []).filter((c) => c.cardId === managed.cardId), [], 'the managed card was sent')
}

for (const marked of [0, 1, 2]) {
  caseTest('ASK-FILLER-BVA-01', marked + ' own mark(s) beside a managed card', 'NO-DIRECT-TO-USER: a managed 3-question card in the frame beside an own 3-question card with ' + marked + ' row(s) marked: the managed card draws no row, and the footer sends ' + (marked ? 'ONE {cards} POST with only the own marks' : 'nothing (disabled)') + '; never a {handle} POST or a filler', async (t) => {
    const page = await openPage(t)
    const managed = managedCard([...MANAGED3])
    const own = otherCard([...MANAGED3])
    await page.show([managed, own])
    assert.equal(page.rows().filter((row) => String(row.props[ASK.card]) === String(managed.handle)).length, 0, 'the managed card has a row')
    const given = []
    for (const q of MANAGED3.slice(0, marked)) given.push(await markRow(page, own, q, given.length ? UI.skip : UI.send))
    if (marked) await press(bottomOf(page).button)
    else assert.ok(bottomOf(page).button?.props.disabled !== false, 'with no mark the footer sends nothing')
    assert.deepEqual(page.answers(), marked ? [cardsBody([[own, given]])] : [])
    expectNoManagedSend(page, managed)
  })
}
caseTest('ASK-FILLER-EP-02', 'automatic send has no filler', 'every own row marked beside a managed card: the automatic send is ONE {cards} POST with exactly the marks; no filler, no {handle} POST', async (t) => {
  const page = await openPage(t)
  const managed = managedCard([BIG.third, BIG.fourth])
  await page.show([managed, free])
  const own = await markRow(page, free, FORM.free, UI.send)
  assert.deepEqual(page.answers(), [cardsBody([[free, [own]]])])
  expectNoManagedSend(page, managed)
})
caseTest('ASK-FILLER-EP-03', 'no filler words', 'client.asks.js holds no "not answered yet — ask again later" filler text', async () => {
  const text = await readFile(FILLER.chunk, 'utf8')
  assert.equal(text.includes(FILLER.custom), false)
  assert.equal(text.includes('not answered yet'), false)
})


// ===================================================== B2: the approving option's marker (the user, 2026-12-01)
/**
 * An option with approve: true shows a small marker: an element with data-fishball-ask-approves holding a shield svg and
 * the text "Choosing this approves one high-risk request" (zh "选择此项即批准一个高风险请求"); an option without
 * approve: true has none. Choosing it is still an ordinary choice (marked, sent as its label). Techniques: EP over the
 * option (approve true / false / absent) × language; ST (pick → Confirm → sent).
 */
const APPROVES = Object.freeze({
  hook: 'data-fishball-ask-approves',
  text: Object.freeze({ en: 'Choosing this approves one high-risk request', zh: '选择此项即批准一个高风险请求' }),
  question: Object.freeze({
    id: 'fbtest-approve-q', question: 'FBTEST Allow the deploy?',
    request: Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '1'.repeat(32) }),
    options: Object.freeze([{ label: 'Approve', approve: true }, { label: 'Decline', approve: false }, { label: 'Ask me later' }]),
  }),
})
/** The option's own box: the nearest ancestor of its input that is not shared with another option's input. */
function optionBox(page, ask, q, label) {
  const row = rowOf(page, ask, q)
  const parents = parentsOf([row])
  const inputs = inRow(page, ask, q, (node) => node.tag === 'input' && q.options.some((o) => o.label === node.props.value))
  let box = choiceOf(page, ask, q, label)
  while (parents.get(box) && findAll([parents.get(box)], (n) => inputs.includes(n)).length === 1) box = parents.get(box)
  return box
}
for (const lang of ['en', 'zh']) {
  caseTest('ASK-APPROVES-EP-01', lang, '(' + lang + ') the approve: true option shows one marker [' + APPROVES.hook + '] with a shield svg and "' + APPROVES.text[lang] + '"; the approve: false and plain options show none', async (t) => {
    const page = await openPage(t, { lang })
    const ask = card('approves-card', [APPROVES.question])
    await page.show([ask])
    await openRow(page, ask, APPROVES.question)
    const markers = inRow(page, ask, APPROVES.question, (node) => node.props[APPROVES.hook] !== undefined)
    assert.equal(markers.length, 1, 'markers: ' + markers.length)
    const [marker] = markers
    assert.ok(findAll([optionBox(page, ask, APPROVES.question, 'Approve')], (n) => n === marker).length === 1, 'the marker is not in the Approve option')
    assert.ok(findAll([marker], (n) => n.tag === 'svg').length >= 1, 'no svg glyph in the marker')
    assert.ok(textOf(marker).includes(APPROVES.text[lang]), 'marker text: ' + JSON.stringify(textOf(marker)))
    for (const label of ['Decline', 'Ask me later']) {
      assert.deepEqual(findAll([optionBox(page, ask, APPROVES.question, label)], (n) => n.props[APPROVES.hook] !== undefined), [], label + ' has a marker')
    }
  })
}
caseTest('ASK-APPROVES-EP-02', 'no approve option', 'a card with no approve option draws no marker at all', async (t) => {
  const page = await openPage(t)
  await page.show([multi])
  for (const prompt of batch) {
    await opened(page, prompt)
    assert.deepEqual(byAttr(page.dock(), APPROVES.hook), [], 'a marker on ' + prompt.id)
  }
})
caseTest('ASK-APPROVES-ST-01', 'choosing it is ordinary', 'picking the marked option and pressing Confirm sends it as an ordinary choice: {cards: [{cardId, answers: [{id, selected: ["Approve"]}]}]}', async (t) => {
  const page = await openPage(t)
  const ask = card('approves-send', [APPROVES.question])
  await page.show([ask])
  await pick(page, ask, APPROVES.question, 'Approve')
  assert.equal(choiceOf(page, ask, APPROVES.question, 'Approve').props.checked, true)
  await act(page, ask, APPROVES.question, UI.send)
  assert.deepEqual(page.answers(), [ownPost({ cardId: ask.cardId, answers: [{ id: APPROVES.question.id, selected: ['Approve'] }] })])
})


// ===================================================== multi-choice questions (the lead, 2026-12-01, R5: fix-ask-user-multiselect)
/**
 * Black-box rows from the requirement alone. A multi_select question draws checkboxes inside role="group"; a single-choice
 * one (multi_select absent or false) radios inside role="radiogroup". Ticking several checkboxes then Confirm sends selected
 * with all of them in the order they were ticked; Confirm is disabled with 0 ticked and no text, enabled with >= 1 ticked
 * (or text), and disabled again after unticking back to 0; Skip sends selected: []. Already covered elsewhere: a radio
 * answer replaces the previous one (ASK-QUESTIONS-ST-02), nothing pre-checked and Confirm disabled on render
 * (ASK-PANEL-EP-03), Skip's shape on a single-choice row (ASK-PANEL-EP-01). Techniques: EP (multi_select true / false /
 * absent), BVA (ticked 0 / 1 / 2 / 5 of 5, back to 0), ST (tick → untick → tick → Confirm), DT (ticked × text → Confirm).
 */
const CHOICE = Object.freeze({
  five: { id: 'multi-five', question: 'Which checks should run before the release?', multi_select: true,
    options: ['Lint', 'Unit tests', 'Smoke tests', 'Docs build', 'Benchmarks'].map((label) => ({ label })) },
  single: { id: 'multi-single', question: 'Which branch gets the release?', options: [{ label: 'Preview' }, { label: 'Stable' }] },
  singleFalse: { id: 'multi-single-false', question: 'Which mirror serves the release?', multi_select: false, options: [{ label: 'North' }, { label: 'South' }] },
  role: Object.freeze({ multi: 'group', single: 'radiogroup' }),
  type: Object.freeze({ multi: 'checkbox', single: 'radio' }),
})
const labelsOf = (q) => q.options.map(({ label }) => label)
/** The option inputs of `q`'s open row, and the element with `role` that holds every one of them. */
function choiceGroup(page, ask, q, role) {
  const inputs = inRow(page, ask, q, (node) => node.tag === 'input' && labelsOf(q).includes(node.props.value))
  assert.equal(inputs.length, q.options.length, 'one input per option: ' + q.id)
  const groups = inRow(page, ask, q, (node) => node.props.role === role && inputs.every((input) => findAll([node], (n) => n === input).length === 1))
  return { inputs, groups }
}
const confirmDisabled = (page, ask, q) => Boolean(actionOf(page, ask, q, UI.send).props.disabled)

for (const [kind, q, role, type] of [
  ['multi_select true', CHOICE.five, CHOICE.role.multi, CHOICE.type.multi],
  ['multi_select absent', CHOICE.single, CHOICE.role.single, CHOICE.type.single],
  ['multi_select false', CHOICE.singleFalse, CHOICE.role.single, CHOICE.type.single],
]) {
  caseTest('ASK-MULTI-EP-01', kind, 'a question with ' + kind + ': every option is an input of type ' + type + ' inside one element with role="' + role + '"; no ' + (type === CHOICE.type.multi ? 'radio' : 'checkbox') + ' and no role="' + (role === CHOICE.role.multi ? CHOICE.role.single : CHOICE.role.multi) + '" around them', async (t) => {
    const page = await openPage(t)
    const ask = card('multi-ep-' + q.id, [q])
    await page.show([ask])
    await openRow(page, ask, q)
    const { inputs, groups } = choiceGroup(page, ask, q, role)
    assert.deepEqual(inputs.map((node) => node.props.type), q.options.map(() => type), 'input types')
    assert.ok(groups.length >= 1, 'no role="' + role + '" holds the options')
    const other = role === CHOICE.role.multi ? CHOICE.role.single : CHOICE.role.multi
    assert.deepEqual(choiceGroup(page, ask, q, other).groups, [], 'a role="' + other + '" holds the options')
  })
}

caseTest('ASK-MULTI-ST-01', 'ticking order', 'a 5-option multi_select question: tick C, A, E (out of option order) then Confirm -> ONE POST whose selected is [C, A, E], the order of ticking; every ticked box stays checked', async (t) => {
  const page = await openPage(t)
  const ask = card('multi-order', [CHOICE.five])
  await page.show([ask])
  const [a, , c, , e] = labelsOf(CHOICE.five)
  for (const label of [c, a, e]) await pick(page, ask, CHOICE.five, label)
  assert.deepEqual(labelsOf(CHOICE.five).filter((label) => choiceOf(page, ask, CHOICE.five, label).props.checked), [a, c, e], 'several boxes stay ticked')
  await act(page, ask, CHOICE.five, UI.send)
  assert.deepEqual(posts(page), [postFor(ask, { id: CHOICE.five.id, selected: [c, a, e] })])
})

for (const count of [1, 2, 5]) {
  caseTest('ASK-MULTI-BVA-01', count + ' of 5 ticked', 'a 5-option multi_select question with ' + count + ' box(es) ticked: Confirm is enabled and sends exactly those ' + count + ' labels in ticking order', async (t) => {
    const page = await openPage(t)
    const ask = card('multi-bva-' + count, [CHOICE.five])
    await page.show([ask])
    await openRow(page, ask, CHOICE.five)
    assert.equal(confirmDisabled(page, ask, CHOICE.five), true, '0 ticked, no text: disabled')
    const ticked = labelsOf(CHOICE.five).slice(0, count).reverse()
    for (const label of ticked) await pick(page, ask, CHOICE.five, label)
    assert.equal(confirmDisabled(page, ask, CHOICE.five), false, count + ' ticked: enabled')
    await act(page, ask, CHOICE.five, UI.send)
    assert.deepEqual(posts(page), [postFor(ask, { id: CHOICE.five.id, selected: ticked })])
  })
}

caseTest('ASK-MULTI-ST-02', 'untick back to 0', 'multi_select: 0 ticked -> disabled; tick A -> enabled; tick B -> enabled; untick A -> enabled; untick B (0) -> disabled again and nothing sent; tick B again and Confirm sends [B]', async (t) => {
  const page = await openPage(t)
  const ask = card('multi-untick', [CHOICE.five])
  await page.show([ask])
  const [a, b] = labelsOf(CHOICE.five)
  await openRow(page, ask, CHOICE.five)
  const steps = [[null, true], [a, false], [b, false], [a, false], [b, true]]
  for (const [label, disabled] of steps) {
    if (label) await pick(page, ask, CHOICE.five, label)
    assert.equal(confirmDisabled(page, ask, CHOICE.five), disabled, 'after toggling ' + label + ': Confirm disabled = ' + disabled)
  }
  assert.deepEqual(labelsOf(CHOICE.five).filter((label) => choiceOf(page, ask, CHOICE.five, label).props.checked), [], 'nothing is ticked')
  assert.deepEqual(posts(page), [])
  await pick(page, ask, CHOICE.five, b)
  await act(page, ask, CHOICE.five, UI.send)
  assert.deepEqual(posts(page), [postFor(ask, { id: CHOICE.five.id, selected: [b] })], 'an unticked label is not sent')
})

caseTest('ASK-MULTI-DT-01', 'text with 0 or 2 ticked', 'multi_select, decision table ticked × text: 0 ticked + text -> enabled, sends {selected: [], custom}; 2 ticked + text -> sends both labels and the custom text', async (t) => {
  for (const [label, ticked] of [['0 ticked', []], ['2 ticked', labelsOf(CHOICE.five).slice(1, 3)]]) {
    await t.test(label, async (st) => {
      const page = await openPage(st)
      const ask = card('multi-text-' + ticked.length, [CHOICE.five])
      await page.show([ask])
      for (const item of ticked) await pick(page, ask, CHOICE.five, item)
      await typeAnswer(page, ask, CHOICE.five, FORM.text)
      assert.equal(confirmDisabled(page, ask, CHOICE.five), false, 'text enables Confirm')
      await act(page, ask, CHOICE.five, UI.send)
      assert.deepEqual(posts(page), [postFor(ask, { id: CHOICE.five.id, selected: ticked, custom: FORM.text })])
    })
  }
})

caseTest('ASK-MULTI-EP-02', 'Skip with boxes ticked', 'a multi_select question with two boxes ticked: Skip sends {id, selected: []} with no custom', async (t) => {
  const page = await openPage(t)
  const ask = card('multi-skip', [CHOICE.five])
  await page.show([ask])
  for (const label of labelsOf(CHOICE.five).slice(0, 2)) await pick(page, ask, CHOICE.five, label)
  await act(page, ask, CHOICE.five, UI.skip)
  assert.deepEqual(posts(page), [postFor(ask, { id: CHOICE.five.id, selected: [] })])
})
