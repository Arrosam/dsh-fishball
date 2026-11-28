// Fishball's question forms in the composer dock, with the page stream and answer route scripted.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FORM, batch, batchAnswers, freeBatch, freeAnswers } from 'fishball-test-helpers/manager-question-cards'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { byAttr, deferred, edit, findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { settle } from 'fishball-test-helpers/scripted-page'
import { ASK, askCard, askCards, askFrame } from './support/ask-card.mjs'
import { ASK_SOURCE } from './support/b-targets.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'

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
  const p = await uiPage(t, {
    prepareWorld(world) {
      world.onSandbox = storage
      world.route(FORM.answer, answer, { method: UI.post })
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
const namedRows = (page, prompt) => page.rows().filter((row) => textOf(disclosure(row)).trim() === titleOf(prompt))
const visibleButton = (tree, label) => findAll(tree, (node) => node.tag === 'button' && textOf(node).trim() === label)[0]
/** Text a user can see: `hidden` subtrees (a folded pile, a collapsed row's body) show nothing. */
const visibleText = (node) => (typeof node === 'string' ? node : node.props.hidden === true ? '' : (node.children ?? []).map(visibleText).join(''))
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

/**
 * A row header is one title line: one text-bearing element whose text and title are the title,
 * kept to one line with an ellipsis, and no count badge (no Tag) beside it.
 */
function expectTitleLine(page, prompt) {
  const toggle = disclosure(rowFor(page, prompt))
  const title = titleOf(prompt)
  const lines = findAll([toggle], (node) => node.children.some((child) => typeof child === 'string' && child.trim() !== ''))
  assert.deepEqual(lines.map(textOf), [title], 'the row header shows exactly one text line, its title')
  assert.equal(lines[0].props.title, title, 'the title line carries its full text in its title attribute')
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
  assert.equal(squeeze(visibleText(rowFor(page, prompt))), titleOf(prompt), 'a collapsed row shows only its title line')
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
  assert.ok(kindTags(row).includes(UI.questionKind), 'the Question kind tag stays in the open body')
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

caseTest('ASK-QUESTIONS-ST-02', 'answer forms', 'single-choice, multi-choice and free-text drafts stay separate even when cards share a question id', async (t) => {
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
  const expected = [postFor(multi, batchAnswers[0])]
  assert.deepEqual(page.answers(), expected)
  for (const prompt of [FORM.second, FORM.free]) rowFor(page, prompt)
  await page.show([{ ...multi, questions: [FORM.second] }, free])
  expectPile(page, 2)
  await expand(page, FORM.free)
  assert.equal(textField(page, FORM.free).props.value, FORM.text, 'the other card must retain its draft after a Send')
  await press(rowAction(page, FORM.free, UI.send))
  expected.push(postFor(free, freeAnswers[0]))
  assert.deepEqual(page.answers(), expected)
  rowFor(page, FORM.second)
  await page.show([{ ...multi, questions: [FORM.second] }, { ...free, state: ASK.state.answered }])
  expectPile(page, 1)
  const remaining = disclosure(rowFor(page, FORM.second))
  if (String(remaining.props[ASK.expanded]) === 'false') await expand(page, FORM.second)
  assert.ok(FORM.second.options.every(({ label }) => option(page, FORM.second, label).props.checked), 'the sibling row must retain its draft after another Send')
  await press(rowAction(page, FORM.second, UI.send))
  expected.push(postFor(multi, batchAnswers[1]))
  assert.deepEqual(page.answers(), expected)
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

function fieldFor(tree, question) {
  return findAll(tree, (node) => node.tag === 'fieldset' &&
    node.children.some((child) => child.tag === 'legend' && textOf(child) === question.question))[0]
}

caseTest('ASK-QUESTIONS-ST-03', 'long-card reachability', 'four questions share a bounded pile and reveal only one question form at a time', async (t) => {
  const page = await openPage(t)
  await page.show([long])
  expectPile(page, long.questions.length)
  for (const prompt of long.questions) {
    await expand(page, prompt)
    const pile = expectPile(page, long.questions.length)
    const { ancestry, styleOf } = dockLayout(page.dock(), page.styles())
    assert.ok(hasHeightBound(styleOf(pile)) && scrollsY(styleOf(pile)), 'the shared pile must be height-bounded and scroll vertically')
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

// Requirement B (the user, 2026-11-28): Skip is one step, beside and after the primary Send answer.
caseTest('ASK-QUESTIONS-ST-04', 'one-step skip', 'Send answer (primary) then Skip (secondary) share the bottom line; Skip posts the skip shape at once, whatever the draft', async (t) => {
  const page = await openPage(t)
  await page.show([long])
  await expand(page, LONG.skip)
  const send = rowAction(page, LONG.skip, UI.send)
  const skip = rowAction(page, LONG.skip, UI.skip)
  assert.ok(send && skip, 'an open question row offers Send answer and Skip')
  const parents = parentsOf(page.dock())
  const line = parents.get(send)
  assert.equal(parents.get(skip), line, 'Skip and Send answer must sit in the same row container')
  assert.ok(line.children.indexOf(send) < line.children.indexOf(skip), 'Send answer comes first')
  assert.equal(send.props[STAND_IN.variant], UI.primary, 'Send answer is the primary action')
  assert.equal(skip.props[STAND_IN.variant], UI.secondary, 'Skip is the secondary action')
  assert.equal(skip.props[UI.pressed], undefined, 'Skip has no toggled state')
  assert.ok(send.props.disabled, 'Send waits for an answer')
  assert.ok(!skip.props.disabled, 'Skip needs no answer')
  await press(skip)
  assert.deepEqual(page.answers(), [postFor(long, { id: LONG.skip.id, selected: [] })], 'Skip posts the unchanged skip wire shape')

  // A draft does not turn Skip into Send: the skip shape still carries no selection and no text.
  await expand(page, LONG.notes)
  await writeAnswer(page, LONG.notes, FORM.text)
  await press(rowAction(page, LONG.notes, UI.skip))
  assert.deepEqual(page.answers().at(-1), postFor(long, { id: LONG.notes.id, selected: [] }))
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
  const headerText = textOf(header).replace(UI.pileTitle, '').replace(/[\s()]/g, '')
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
      assert.match(surface['background-color'] ?? surface.background ?? '', /var\(--dsw-[\w-]*layer-1\b/,
        'the pile should sit on one neutral layer-1 surface')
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
    assert.equal(textOf(toggle).trim(), UI.ownSession + UI.separator + expected, label)
    assert.ok(!textOf(toggle).includes(UI.separator + UI.questionKind), label + ': no generic "Question" fallback')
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
      assert.ok(!textOf(disclosure(rowFor(page, permission))).includes(UI.separator + UI.permissionKind), 'no generic "Permission" title')
    }
    await expand(page, lone)
    expectTitleLine(page, lone)
    const row = rowFor(page, lone)
    const shown = visibleText(row)
    assert.deepEqual([lone.question, lone.arguments, lone.reason].filter((word) => !shown.includes(word)), [], 'the open permission row shows its details')
    assert.ok(kindTags(row).includes(UI.permissionKind), 'the Permission kind tag stays in the open body')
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
  assert.equal(squeeze(visibleText(section)).replace(/\s/g, ''), (UI.pileTitle + expected).replace(/\s/g, ''), 'only the title and the count show')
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
  assert.deepEqual(page.rows().filter((row) => row.props[ASK.card] === long.handle).map((row) => textOf(disclosure(row)).trim()), kept.map(titleOf),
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