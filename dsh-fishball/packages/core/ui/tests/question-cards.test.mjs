// Fishball's question forms in the composer dock, with the page stream and answer route scripted.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { BROWSER as LIVE_BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { FORM, batch, batchAnswers, freeBatch, freeAnswers } from 'fishball-test-helpers/manager-question-cards'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { byAttr, deferred, edit, findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { settle } from 'fishball-test-helpers/scripted-page'
import { ASK, askCard, askCards, askFrame } from './support/ask-card.mjs'
import { ASK_SOURCE } from './support/b-targets.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'
import { asksLive } from './support/asks-live.mjs'

const UI = Object.freeze({
  manager: 'manager-dock', other: 'other-dock',
  when: Date.UTC(2026, 0, 1), post: 'POST', ok: 200,
  pileTitle: 'Waiting for you', send: 'Send answer', skip: 'Skip', allow: 'Allow once', reject: 'Reject',
  countLimit: 99, conflict: 409, expired: 'expired', expiredText: 'This request is no longer open.', alert: 'alert',
  /** One-line rows (the user, 2026-11-28): "<session> · <header or question text>". */
  separator: ' · ', ownSession: 'Fishball', kindTag: 'Tag', questionKind: 'Question', permissionKind: 'Permission',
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
async function openPage(t, { open = true, storage = STORAGE.working(), answer = answered } = {}) {
  const focused = []
  const scrolled = []
  const p = await uiPage(t, {
    // Host elements with a ref are page DOM elements (./fake-dom), so focus and scrolling are seen as a browser's.
    hostRefs: true,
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
const isPermission = (prompt) => Array.isArray(prompt.choices)
const titleOf = (prompt) => isPermission(prompt)
  ? (prompt.sessionTitle ?? prompt.sessionId) + UI.separator + prompt.question
  : UI.ownSession + UI.separator + (prompt.header?.trim() || prompt.question)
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
const postFor = (ask, answer) => ({ cardId: ask.cardId, answers: [answer] })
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

/** An open question row shows the question, options with descriptions, the custom box, Send answer and Skip. */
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
// row's Send answer only marks it; the card is sent once every pending question is marked. A one-question
// card still sends at once. The drafts stay separate as before.
caseTest('ASK-QUESTIONS-ST-02', 'answer forms', 'single-choice, multi-choice and free-text drafts stay separate even when cards share a question id; the one-question card sends at once, the two-question card once both rows are marked', async (t) => {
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
  assert.deepEqual(page.answers(), [], 'a row of a two-question card only marks its answer')
  await opened(page, FORM.free)
  assert.equal(textField(page, FORM.free).props.value, FORM.text, 'the other card must retain its draft')
  await press(rowAction(page, FORM.free, UI.send))
  assert.deepEqual(page.answers(), [postFor(free, freeAnswers[0])], 'a one-question card sends at once')
  await page.show([multi, { ...free, state: ASK.state.answered }])
  expectPile(page, 2)
  await opened(page, FORM.second)
  assert.ok(FORM.second.options.every(({ label }) => option(page, FORM.second, label).props.checked), 'the sibling row must retain its draft after another Send')
  await press(rowAction(page, FORM.second, UI.send))
  assert.deepEqual(page.answers(), [postFor(free, freeAnswers[0]), { cardId: multi.cardId, answers: batchAnswers }], 'the last mark sends the whole card once')
  await page.show([{ ...multi, state: ASK.state.answered }])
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
// Skip comes first, then the primary Send answer; on a card with several pending questions Skip marks the
// question skipped (R2) and the bottom button sends the marks (R4), still in the skip wire shape.
caseTest('ASK-QUESTIONS-ST-04', 'one-step skip', 'Skip (secondary) then Send answer (primary) share the bottom line; Skip marks the skip shape at once, whatever the draft, and the bottom button sends it', async (t) => {
  const page = await openPage(t)
  await page.show([long])
  await expand(page, LONG.skip)
  const send = rowAction(page, LONG.skip, UI.send)
  const skip = rowAction(page, LONG.skip, UI.skip)
  assert.ok(send && skip, 'an open question row offers Send answer and Skip')
  const parents = parentsOf(page.dock())
  const line = parents.get(send)
  assert.equal(parents.get(skip), line, 'Skip and Send answer must sit in the same row container')
  assert.ok(line.children.indexOf(skip) < line.children.indexOf(send), 'Skip comes first')
  assert.equal(send.props[STAND_IN.variant], UI.primary, 'Send answer is the primary action')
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
  assert.deepEqual(page.answers(), [{ cardId: long.cardId, answers: [{ id: LONG.notes.id, selected: [] }, { id: LONG.skip.id, selected: [] }] }],
    'the skip wire shape, both skips in question order in one POST')
  const remaining = long.questions.filter((prompt) => prompt !== LONG.skip && prompt !== LONG.notes)
  await page.show([{ ...long, questions: remaining }])
  expectPile(page, remaining.length)
  assert.deepEqual(namedRows(page, LONG.skip), [], 'only the answered questions leave the pile')
})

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

caseTest('ASK-PILE-BVA-01', '0, 1, 2, 99 and 100', 'one shared Waiting for you heading counts open permission and question rows and caps only the badge', async (t) => {
  const page = await openPage(t)
  assert.deepEqual(pileHeading(page.dock()), [], 'no empty heading')
  await page.show([free])
  expectPile(page, 1)
  toggleOf(page, FORM.free, true)
  const approvals = askCards(UI.countLimit)
  const history = askCard({ state: ASK.state.answered })
  for (const count of [batch.length, batch.length + 1, UI.countLimit, UI.countLimit + 1]) {
    await page.show([multi, ...approvals.slice(0, count - batch.length), history])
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

caseTest('ASK-PILE-ST-01', 'mixed accordion', 'permission and question rows disclose exclusively and keep their distinct controls', async (t) => {
  const page = await openPage(t)
  const approval = askCard()
  await page.show([multi, approval])
  expectPile(page, batch.length + 1)
  assert.equal(rowAction(page, approval, UI.allow), undefined)
  for (const [prompt, type] of [[FORM.first, 'radio'], [FORM.second, 'checkbox']]) {
    await expand(page, prompt)
    const fieldset = fieldFor(rowFor(page, prompt).children, prompt)
    assert.ok(fieldset, 'missing choice group for ' + prompt.question)
    assert.equal(findAll([fieldset], (node) => node.props.type === type || node.props.role === type).length, prompt.options.length)
    assert.ok(rowAction(page, prompt, UI.send), 'the answer action must visibly say Send answer')
  }

  await expand(page, approval)
  toggleOf(page, FORM.second, false)
  assert.ok(!textField(page, approval).props.required, 'approval provides an optional reason field')
  for (const [label, choice] of [[UI.allow, ASK.choices.allow], [UI.reject, ASK.choices.reject]]) {
    const button = rowAction(page, approval, label)
    assert.ok(button, 'the approval action must visibly say ' + label)
    assert.equal(button.props[ASK.choice], choice, 'approval actions must remain distinct')
  }
  assert.deepEqual(page.answers(), [], 'disclosure does not send a question or approval reply')
  await writeAnswer(page, approval, FORM.text)
  await press(rowAction(page, approval, UI.allow))
  assert.deepEqual(page.answers(ASK_SOURCE.answerPath), [{ handle: approval.handle, choice: ASK.choices.allow, text: FORM.text }])
})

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

/** EP over a permission's session: titled, title null, title absent (the session id stands in). */
const PERMISSIONS = Object.freeze([
  ['with sessionTitle', () => askCard({ arguments: ROWS.argumentsText })],
  ['sessionTitle null', () => askCard({ arguments: ROWS.argumentsText, sessionTitle: null })],
  ['no sessionTitle', () => { const { sessionTitle, ...rest } = askCard({ arguments: ROWS.argumentsText }); return rest }],
])
for (const [label, make] of PERMISSIONS) {
  caseTest('ASK-ROWS-EP-02', 'permission ' + label, 'a permission row is one title line "<session> · <question>" with no badge; open, it shows the question, arguments, reason, reason box and choices', async (t) => {
    const page = await openPage(t)
    const lone = make()
    const sibling = askCard()
    await page.show([lone, sibling])
    expectPile(page, 2)
    for (const permission of [lone, sibling]) {
      expectCollapsedRow(page, permission)
      assert.ok(!titleLineOf(disclosure(rowFor(page, permission)))[0].props.title.includes(UI.separator + UI.permissionKind), 'no generic "Permission" title')
    }
    await expand(page, lone)
    expectTitleLine(page, lone)
    const row = rowFor(page, lone)
    const shown = visibleText(row)
    assert.deepEqual([lone.question, lone.arguments, lone.reason].filter((word) => !shown.includes(word)), [], 'the open permission row shows its details')
    assert.ok(showsKind(row, UI.permissionKind), 'the Permission kind stays in the open body')
    assert.equal(findAll(row.children, (node) => node.tag === 'textarea').length, 1, 'the reason box')
    for (const label of [UI.allow, UI.reject]) assert.ok(rowAction(page, lone, label), label)
    assert.equal(rowAction(page, lone, UI.skip), undefined, 'a permission has no Skip')
    expectCollapsedRow(page, sibling)
  })
}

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
    await page.show(askCards(count))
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
  assert.deepEqual(page.answers(), [postFor(long, { id: LONG.skip.id, selected: [LONG.skip.options[0].label] })])
  await page.show([free])
  expectPile(page, 1)
})

caseTest('ASK-WITHDRAW-UI-02', 'late click', 'answering a row already withdrawn on the server (409 expired) shows "This request is no longer open." in that row', async (t) => {
  const page = await openPage(t, { answer: () => ({ status: UI.conflict, json: { ok: false, code: UI.expired } }) })
  await page.show([free])
  await press(rowAction(page, FORM.free, UI.skip))
  const alerts = findAll(rowFor(page, FORM.free).children, (node) => node.props.role === UI.alert)
  assert.equal(alerts.length, 1)
  assert.ok(textOf(alerts[0]).includes(UI.expiredText), textOf(alerts[0]))
})

// ===================================================== batched answers (the user, 2026-11-29: R1–R7)
/**
 * Black-box rows from the requirements alone. A card is "batched" while it has two or more pending
 * questions: a row's Send answer / Skip then only marks that question (no POST), and focus moves to the
 * first unmarked pending question of the same card; the last mark sends the card as ONE POST. The
 * bottom Send answer sends what is marked, one POST per card. Techniques: DT (pending count 1 vs 2+ ×
 * Send / Skip × source row kind), ST (unmarked -> marked -> re-marked -> sent -> gone; refused ->
 * still marked), EP (where the marks live: remount, reload in the same tab, a new tab, stale marks),
 * BVA (pending count 1 | 2, the bottom button at 0 | 1 marks).
 */
const MARK = Object.freeze({
  question: 'data-fishball-ask-question', marked: 'data-fishball-ask-marked', send: 'data-fishball-asks-send',
  answered: 'answered', skipped: 'skipped', storageKey: 'fishball-asks:marked', managed: 'managed-question', permission: 'Allow once',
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
/** A managed session's question card (ask-card.d.ts ManagedAskCard): rows per question, answered by {handle, answers}. */
const managedCard = (questions) => askCard({ kind: MARK.managed, questions })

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

caseTest('ASK-BATCH-DT-01', 'one pending question: Send', 'a card whose pending questions number exactly one: its Send answer POSTs at once with that one answer; no mark', async (t) => {
  const page = await openPage(t)
  await page.show([free])
  await typeAnswer(page, free, FORM.free, FORM.text)
  await act(page, free, FORM.free, UI.send)
  assert.deepEqual(posts(page), [postFor(free, freeAnswers[0])])
  assert.equal(markOf(page, free, FORM.free), null, 'a sent answer is not a mark')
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

caseTest('ASK-BATCH-ST-01', 'focus order', 'on a 4-question card, marking Q3 then Q1 then Q2 moves focus to Q1, Q2, then Q4 (the first unmarked, top to bottom, of the same card, never another card); marking Q4 sends ONE POST with all four in question order', async (t) => {
  const page = await openPage(t)
  await page.show([two, four])
  const [q1, q2, q3, q4] = four.questions
  await pick(page, four, q3, q3.options[0].label)
  await act(page, four, q3, UI.send)
  expectFocusOn(page, four, q1)
  await pick(page, four, q1, q1.options[1].label)
  await act(page, four, q1, UI.send)
  expectFocusOn(page, four, q2)
  await act(page, four, q2, UI.skip)
  expectFocusOn(page, four, q4)
  assert.deepEqual(posts(page), [], 'nothing is sent before the last mark')
  for (const q of two.questions) assert.equal(markOf(page, two, q), null, 'the other card is untouched')
  await typeAnswer(page, four, q4, FORM.text)
  await act(page, four, q4, UI.send)
  assert.deepEqual(posts(page), [{ cardId: four.cardId, answers: [
    { id: q1.id, selected: [q1.options[1].label] }, { id: q2.id, selected: [] },
    { id: q3.id, selected: [q3.options[0].label] }, { id: q4.id, selected: [], custom: FORM.text },
  ] }], 'one POST, every marked answer in question order, the skip as {id, selected: []}')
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
  assert.deepEqual(posts(page), [{ cardId: two.cardId, answers: [{ id: FORM.first.id, selected: [] }, { id: FORM.second.id, selected: [FORM.second.options[0].label] }] }])
})

caseTest('ASK-BATCH-BVA-01', 'bottom button', 'the bottom Send answer: absent with only permission rows and while the pile is folded; shown and disabled at 0 marks (a filled but unmarked draft does not count); enabled at 1 mark', async (t) => {
  const page = await openPage(t, { open: false })
  await page.show([askCard()], { unfold: false })
  await press(page.pile().toggle)
  assert.equal(bottomOf(page).shown, false, 'no question row: no bottom button')
  await page.show([askCard(), two], { unfold: false })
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

caseTest('ASK-BATCH-ST-03', 'partial send', 'marks on two cards, a draft on a third question: the bottom button POSTs once per card with only its marked answers; the next frame drops them and clears the marks; a later mark and bottom send carries only the newly marked answer', async (t) => {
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
  assert.deepEqual(byCard(posts(page)), byCard([
    { cardId: four.cardId, answers: [{ id: q1.id, selected: [] }, { id: q3.id, selected: [q3.options[1].label] }] },
    { cardId: two.cardId, answers: [{ id: FORM.second.id, selected: [FORM.second.options[1].label] }] },
  ]), 'one POST per card, only the marked answers; the unmarked draft is not sent')
  await page.show([{ ...two, questions: [FORM.first] }, { ...four, questions: [q2, q4] }])
  expectPile(page, 3)
  assert.ok(bottomOf(page).button.props.disabled, 'the sent marks are cleared')
  for (const q of [q2, q4]) assert.equal(markOf(page, four, q), null)
  await openRow(page, four, q4)
  const [box] = inRow(page, four, q4, (node) => node.tag === 'textarea')
  assert.equal(box.props.value, FORM.text, 'the unmarked draft stays open on the card')
  await act(page, four, q2, UI.skip)
  expectFocusOn(page, four, q4)
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page).slice(2), [{ cardId: four.cardId, answers: [{ id: q2.id, selected: [] }] }], 'a later send carries only the newly marked one')
})

caseTest('ASK-BATCH-EP-01', 'managed questions', 'a managed session\'s 3-question card: marking + focus jump; the bottom button sends {handle, answers: [marked only]}; with the rest listed, marking every pending one auto-sends them as one {handle, answers}; a permission row still answers at once', async (t) => {
  const page = await openPage(t)
  const [m1, m2, m3] = [FORM.first, FORM.second, BIG.third]
  const managed = managedCard([m1, m2, m3])
  const approval = askCard()
  await page.show([managed, approval])
  assert.equal(bottomOf(page).shown, true, 'a managed question row shows the bottom button')
  await pick(page, managed, m2, m2.options[0].label)
  await act(page, managed, m2, UI.send)
  assert.equal(markOf(page, managed, m2), MARK.answered)
  expectFocusOn(page, managed, m1)
  assert.deepEqual(posts(page), [])
  await press(bottomOf(page).button)
  assert.deepEqual(posts(page), [{ handle: managed.handle, answers: [{ id: m2.id, selected: [m2.options[0].label] }] }])
  await page.show([{ ...managed, questions: [m1, m3] }, approval])
  await act(page, managed, m3, UI.skip)
  expectFocusOn(page, managed, m1)
  await pick(page, managed, m1, m1.options[0].label)
  await act(page, managed, m1, UI.send)
  assert.deepEqual(posts(page).slice(1), [{ handle: managed.handle, answers: [{ id: m1.id, selected: [m1.options[0].label] }, { id: m3.id, selected: [] }] }],
    'every pending question marked: one auto send in question order')
  await page.show([approval])
  await opened(page, approval)
  await press(rowAction(page, approval, MARK.permission))
  const reply = page.answers(ASK_SOURCE.answerPath).at(-1)
  assert.deepEqual({ handle: reply?.handle, choice: reply?.choice }, { handle: approval.handle, choice: ASK.choices.allow }, 'a permission row acts at once')
  assert.ok(!('answers' in reply), 'a permission answer is not a batch')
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
  assert.deepEqual(posts(reloaded), [{ cardId: four.cardId, answers: [
    { id: q1.id, selected: [] }, { id: q2.id, selected: [q2.options[0].label] }, { id: q3.id, selected: [] }, { id: q4.id, selected: [] },
  ] }], 'the restored marks complete the card')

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

caseTest('ASK-BATCH-ST-04', 'stale stream', 'while the stream is stale nothing can be sent: row Send answer / Skip and the bottom button are disabled, marks stay; a live frame enables them again', async (t) => {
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
caseTest('ASK-BATCH-ST-05', 'refused auto send', 'the auto send refused: the marks stay, the refusal text shows (role=alert) in that card\'s row, and marking again after it re-sends the whole card', async (t) => {
  let reply = refusedReply
  const page = await openPage(t, { answer: () => reply() })
  await page.show([two])
  await act(page, two, FORM.first, UI.skip)
  await act(page, two, FORM.second, UI.skip)
  assert.equal(posts(page).length, 1)
  assert.deepEqual([FORM.first, FORM.second].map((q) => markOf(page, two, q)), [MARK.skipped, MARK.skipped], 'a refused send keeps the marks')
  const alerts = [FORM.first, FORM.second].flatMap((q) => inRow(page, two, q, (node) => node.props.role === UI.alert))
  assert.ok(alerts.some((node) => textOf(node).includes(UI.expiredText)), 'the refusal shows in the card\'s row')
  const open = [FORM.first, FORM.second].find((q) => isOpenRow(page, two, q))
  if (open) assert.ok(inRow(page, two, open, (node) => node.props.role === UI.alert).length > 0, 'the alert is in the expanded row')
  reply = answered
  await act(page, two, FORM.second, UI.skip)
  assert.deepEqual(posts(page).at(-1), { cardId: two.cardId, answers: [{ id: FORM.first.id, selected: [] }, { id: FORM.second.id, selected: [] }] })
})

caseTest('ASK-BATCH-ST-06', 'refused bottom send', 'a bottom send refused: the marks stay and the refusal text shows (role=alert) beside the bottom button; a retry from the bottom button sends the same marks', async (t) => {
  let reply = refusedReply
  const page = await openPage(t, { answer: () => reply() })
  await page.show([four])
  await act(page, four, four.questions[1], UI.skip)
  await press(bottomOf(page).button)
  const expected = { cardId: four.cardId, answers: [{ id: four.questions[1].id, selected: [] }] }
  assert.deepEqual(posts(page), [expected])
  assert.equal(markOf(page, four, four.questions[1]), MARK.skipped, 'the mark stays')
  const { parent, button } = bottomOf(page)
  const near = findAll(parentsOf(page.dock()).get(parent) ? [parentsOf(page.dock()).get(parent)] : [parent], (node) => node.props.role === UI.alert)
    .filter((node) => !page.rows().some((row) => findAll([row], (n) => n === node).length))
  assert.ok(near.some((node) => textOf(node).includes(UI.expiredText)), 'the refusal shows near the bottom button')
  // Review fix (the lead's relay, 2026-11-29): a bottom send's refusal is shown once, beside the button, not also in a row.
  await openRow(page, four, four.questions[1])
  const inRows = page.rows().flatMap((row) => findAll([row], (node) => node.props.role === UI.alert && textOf(node).includes(UI.expiredText)))
  assert.deepEqual(inRows, [], 'the bottom send refusal is not repeated in the expanded row')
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
  const sent = { cardId: three.cardId, answers: [{ id: q1.id, selected: [] }, { id: q2.id, selected: [] }] }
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
  assert.deepEqual(posts(page).slice(1), [{ cardId: three.cardId, answers: [{ id: q3.id, selected: [] }] }], 'the remaining question is sent alone; the sent ones are not re-sent')
  for (const q of [q1, q2]) assert.ok(!isOpenRow(page, three, q) || page.focusCount() === focusBefore || page.lastFocused()?.getAttribute('aria-controls') !== String(disclosure(rowOf(page, three, q)).props['aria-controls']), 'focus did not jump to the sent ' + q.id)
  await page.show([{ ...three, state: ASK.state.answered }])
  assert.deepEqual(page.rows(), [], 'the next frame drops them')
})

const offerOf = (managed, offerId) => ({ ...managed, offerId })
caseTest('ASK-BATCH-EP-04', 'replaced offer and stale labels', 'a managed card whose offer is replaced (same handle, new offerId) starts with no marks; a stored mark whose chosen label is no longer an option of its question is ignored', async (t) => {
  const store = memoryStorage()
  const [m1, m2] = [FORM.first, FORM.second]
  const managed = managedCard([m1, m2])
  const first = await openPage(t, { storage: STORAGE.working(store) })
  await first.show([managed])
  await act(first, managed, m2, UI.skip)
  assert.equal(markOf(first, managed, m2), MARK.skipped)
  await first.show([offerOf(managed, managed.offerId + '.replaced')])
  assert.equal(markOf(first, managed, m2), null, 'a replaced offer starts without marks')
  assert.ok(bottomOf(first).button.props.disabled)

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
  ['permission reason', () => askCard()],
  ['plan feedback', () => askCard({ kind: 'plan-review', questions: [{ id: 'plan', question: 'Approve this plan?', detail: '1. migrate\n2. test' }] })],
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
