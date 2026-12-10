// Fishball's question cards in the composer dock, with the page stream and answer route scripted.
//
// Re-baselined by the owner's composer answers (2026-12-09; DESIGN.md "Answering through the composer"): an opened
// question takes the whole page above DSH's composer and quotes itself into the draft; its options only type their
// label at the caret; closing a question clears a draft that is still only its quote; nothing is marked, batched or
// sent from the pile. The rows of the removed behaviour were retired with it: ASK-QUESTIONS-ST-02/-ST-04/-DT-01 (answer
// forms, Skip, Send / Skip enablement), ASK-PILE-ST-06 (drafts survive folding), ASK-WITHDRAW-UI-02 (a refused late
// send), ASK-BATCH-*, ASK-BOX-* (the answer box), ASK-PANEL-*, ASK-MERGED-*, ASK-RETURNED-*, ASK-REFUSAL-*,
// ASK-FILLER-BVA-01/-EP-02 (sends), ASK-APPROVES-ST-01 (Confirm) and ASK-MULTI-* (radios / checkboxes); ASK-ROWS-ST-02
// now pins that rows start collapsed. The composer rows are ASK-COMPOSER-* at the end of this file.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { FORM, batch, freeBatch } from 'fishball-test-helpers/manager-question-cards'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { byAttr, findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { settle } from 'fishball-test-helpers/scripted-page'
import { ASK, askCard, askCards, askFrame, removedPermissionCard } from './support/ask-card.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'

const UI = Object.freeze({
  manager: 'manager-dock', other: 'other-dock',
  when: Date.UTC(2026, 0, 1), post: 'POST', ok: 200,
  pileTitle: 'Waiting for you',
  /** The removed answer controls' labels (en): none may be drawn any more (2026-12-09). */
  removedActions: Object.freeze(['Confirm', 'Skip', 'Send', 'Send answered questions', 'Undo']),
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
  // Each conversation's own DSH composer (the session slot's input face).
  const composer = composerOf(world.React)
  const otherComposer = composerOf(world.React)
  const mountManager = () => p.mountAll(UI.manager, FORM.slot, { sessionId: FORM.sessionId, ...composer.props })
  await mountManager()
  await p.mountAll(UI.other, FORM.slot, { sessionId: FORM.otherSessionId, ...otherComposer.props })
  const rows = (name = UI.manager) => byAttr(world.entries(FORM.slot).flatMap((_entry, i) => world.shim.treeOf(name + i)), ASK.card)
  const pile = () => {
    const tree = p.tree()
    return { section: byAttr(tree, UI.pile.section)[0], toggle: byAttr(tree, UI.pile.toggle)[0], region: byAttr(tree, UI.pile.rows)[0] }
  }
  const page = {
    composer,
    otherComposer,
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

/**
 * DSH's Quote in the draft (useInput state.draft, the clipboard projection): every line of the text behind "> ", then
 * ONE space, after which the user's own text continues on the quote's last line (the owner, 2026-12-10).
 */
const COMPOSER = Object.freeze({ quotePrefix: '> ', newline: '\n', afterQuote: ' ', separator: ', ' })
/** DSH's published InputState.phase values: 'sending' is an ordinary message awaiting the Host; the rest but 'plain' are slash-command paths. */
const PHASE = Object.freeze({ plain: 'plain', adjudicating: 'adjudicating', claimed: 'claimed', submitting: 'submitting', sending: 'sending' })
/** Send-like actions the double records; the pile must call none of them. */
const NO_SEND_METHODS = Object.freeze(['send', 'submit', 'sendMessage', 'submitDraft'])
const quoteOf = (text) => text.split(COMPOSER.newline).map((line) => COMPOSER.quotePrefix + line).join(COMPOSER.newline)

/** How DSH's insertQuote answers (EP): accepted, refused (returns false), or throwing. */
const QUOTE_OUTCOME = Object.freeze({
  accepted: () => true,
  refused: () => false,
  throws: () => { throw new Error('fixture: insertQuote failed') },
})
/**
 * DSH's span coordinates ("detect"): every chip, a quote chip or a reference chip, counts as ONE character. The draft
 * (useInput state.draft) is the clipboard projection: a quote chip appears as its full "> " lines text, a reference
 * chip as its occurrence text (useInput state.occurrences, { offset, length } in the draft). `chips` are both kinds,
 * by offset; `detectLength` is the draft's length in detect coordinates, `toClipboard` maps a detect position back
 * to the draft string (the double applies insertText there).
 */
const byOffset = (chips) => [...chips].sort((a, b) => a.offset - b.offset)
const detectLength = (draft, chips) => chips.reduce((length, { length: chip }) => length - chip + 1, draft.length)
function toClipboard(chips, at) {
  let shift = 0
  for (const { offset, length } of byOffset(chips)) {
    if (offset - shift >= at) break
    shift += length - 1
  }
  return at + shift
}
/**
 * DSH's captured span (TokenSpan) by default: collapsed at DSH's caret. The caret is where the user's last edit left it
 * (the end after typing, setDraft or insertQuote) and is STALE after a programmatic insertText: it keeps reporting the
 * pre-insert position (seen on dev-1, 2026-12-10). The function gets { at: caret, length: detect length, draftRev }.
 */
const dshCaret = ({ at, draftRev }) => ({ start: at, end: at, draftRev })

/** Where the quote chips `quotes` (their clipboard texts, in order) lie in `draft`; a text not found is no chip. */
function locate(draft, quotes) {
  const found = []
  let from = 0
  for (const text of quotes) {
    const offset = draft.indexOf(text, from)
    if (offset < 0) continue
    found.push({ offset, length: text.length })
    from = offset + text.length
  }
  return found
}
/** A quote DSH wrote is still a chip when its whole text is followed by the draft's end or white space. */
const chipBoundary = /^(\s|$)/

/**
 * DSH's session input face as a session slot receives it (inputActions, useInput): a test double that records every
 * call and keeps the draft as DSH does: insertQuote writes a quote chip and one space (unless `quoteOutcome` refuses
 * or throws), captureInsertion returns `caret(view)` in detect coordinates (dshCaret by default: stale after
 * insertText), insertText(text, span) replaces span.start..span.end (detect, mapped back to the draft) with the text,
 * setDraft replaces the draft. Every edit bumps draftRev. `type(text, occurrences, quotes)` is the user editing the
 * draft (caret at its end); `spans` are the spans insertText received, `captured` the spans captureInsertion returned
 * and `lengths` the draft's detect length at each capture.
 * DSH's send pipeline (InputState.phase, default 'plain'): `drive(phase, draft)` moves the phase and, when `draft` is
 * given, the draft too, in one published state ('' clears it as DSH does on an accepted send). The double also offers
 * recording send / submit actions so a case can prove the pile never sends (NO_SEND_METHODS).
 */
function composerOf(React) {
  let state = { draft: '', draftRev: 0, occurrences: [], phase: PHASE.plain }
  let quotes = []
  let caret = 0
  const listeners = new Set()
  const calls = []
  const spans = []
  const captured = []
  const lengths = []
  const chips = () => byOffset([...quotes, ...state.occurrences])
  const length = () => detectLength(state.draft, chips())
  const publish = () => { for (const fn of [...listeners]) fn() }
  const set = (draft, occurrences, quoteChips, phase = state.phase) => {
    state = { draft, draftRev: state.draftRev + 1, occurrences, phase }
    quotes = quoteChips
    publish()
  }
  /** The user's (or DSH's) edit to `text`: quote chips are the given texts, else the quotes DSH wrote still whole in it. */
  const edit = (text, occurrences, quoteTexts, phase) => {
    const known = quoteTexts ?? locate(text, quotes.map(({ text: quote }) => quote))
      .filter(({ offset, length: size }) => chipBoundary.test(text.slice(offset + size))).map(({ offset, length: size }) => text.slice(offset, offset + size))
    set(text, occurrences, locate(text, known).map((chip) => ({ ...chip, text: text.slice(chip.offset, chip.offset + chip.length) })), phase)
    caret = length()
  }
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
  const double = {
    calls,
    spans,
    captured,
    lengths,
    quoteOutcome: QUOTE_OUTCOME.accepted,
    caret: dshCaret,
    draft: () => state.draft,
    phase: () => state.phase,
    /** Every chip of the current draft (quote and reference chips, clipboard offsets). */
    chips,
    /**
     * The user edits the draft to `text`, holding reference chips at `occurrences` and quote chips whose texts are
     * `quotes` (default: the quotes DSH wrote that the text still holds whole); the caret ends at the draft's end.
     */
    async type(text, occurrences = [], quoteTexts) {
      edit(text, occurrences, quoteTexts)
      await settle()
    },
    /** DSH publishes `phase`, and the draft `draft` with it when given (its chips kept as `type` keeps them). */
    async drive(phase, draft) {
      if (draft === undefined) { state = { ...state, phase }; publish() } else edit(draft, draft === state.draft ? state.occurrences : [], undefined, phase)
      await settle()
    },
  }
  const inputActions = {
    insertQuote(text) {
      calls.push({ method: 'insertQuote', text })
      const accepted = double.quoteOutcome()
      if (accepted) {
        const quote = quoteOf(text)
        set(state.draft + quote + COMPOSER.afterQuote, state.occurrences, [...quotes, { offset: state.draft.length, length: quote.length, text: quote }])
        caret = length()
      }
      return accepted
    },
    insertText(text, span) {
      calls.push({ method: 'insertText', text })
      spans.push(span)
      const all = chips()
      const start = toClipboard(all, span.start)
      const end = toClipboard(all, span.end)
      const delta = text.length - (end - start)
      // Chips before the span keep their offsets, chips after it move with the text, chips inside it are replaced.
      const moved = (list) => list.filter(({ offset, length: size }) => offset + size <= start || offset >= end)
        .map((chip) => (chip.offset >= end ? { ...chip, offset: chip.offset + delta } : chip))
      set(state.draft.slice(0, start) + text + state.draft.slice(end), moved(state.occurrences), moved(quotes))
      // DSH's caret is not moved by a programmatic insertText (stale).
      return true
    },
    setDraft(text) { calls.push({ method: 'setDraft', text }); set(text, [], []); caret = length() },
    // Never DSH's way to send for a slot; recorded so a call from the pile would show (it must never happen).
    ...Object.fromEntries(NO_SEND_METHODS.map((method) => [method, (...args) => { calls.push({ method, args }) }])),
    captureInsertion() {
      const span = double.caret({ at: caret, length: length(), draftRev: state.draftRev })
      captured.push(span)
      lengths.push(length())
      return span
    },
  }
  double.props = { inputActions, useInput: (select) => select(React.useSyncExternalStore(subscribe, () => state)) }
  return double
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

const rowAction = (page, prompt, label) => visibleButton(rowFor(page, prompt).children, label)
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

/** An option's button in an open row: its label is the button's own bold text. */
const labelOf = (button) => findAll([button], (node) => node.tag === 'b').map(textOf)[0]
const optionButton = (node, label) => findAll([node], (n) => n.tag === 'button' && n.props[ASK.expanded] === undefined && labelOf(n) === label)[0]

/**
 * An open question row shows the question and its options with descriptions, each option a button; the composer is
 * the reply box, so no answer box, choice input, Confirm, Skip, Send or Undo is drawn.
 */
function expectQuestionBody(page, prompt) {
  const row = rowFor(page, prompt)
  const shown = visibleText(row)
  const words = [prompt.question, ...(prompt.options ?? []).flatMap(({ label, description }) => (description ? [label, description] : [label]))]
  assert.deepEqual(words.filter((word) => !shown.includes(word)), [], 'the open row must show its question and options')
  for (const { label } of prompt.options ?? []) assert.ok(optionButton(row, label), 'option ' + label + ' is a button')
  assert.deepEqual(findAll(row.children, (node) => ['textarea', 'input'].includes(node.tag)).map((node) => node.tag), [], 'no answer box or choice input')
  for (const label of UI.removedActions) assert.equal(rowAction(page, prompt, label), undefined, label)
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
    assert.deepEqual(findAll(rowFor(page, prompt).children, (node) => node.tag === 'button' && node.props[ASK.expanded] === undefined && visibleText(node) !== ''), [], 'a collapsed question shows no option')
  }
  await expand(page, FORM.first)
  await expand(page, FORM.second)
  toggleOf(page, FORM.first, false)
  await press(toggleOf(page, FORM.second, true))
  toggleOf(page, FORM.second, false)
  assert.deepEqual(page.answers(), [], 'expanding and collapsing should not answer anything')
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

caseTest('ASK-QUESTIONS-ST-03', 'long-card reachability', 'four questions share a bounded pile and reveal only one question\'s options at a time', async (t) => {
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
    for (const control of [field]) {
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
  // Rows start collapsed (2026-12-09), a lone one too.
  toggleOf(page, FORM.free, false)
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
caseTest('ASK-PILE-EP-02', 'only own questions are actionable', 'foreign and untyped cards never make an actionable dock; an own card still works beside them', async (t) => {
  const page = await openPage(t)
  const ignored = NOT_QUESTIONS.map(([, make]) => make())
  await page.show(ignored)
  assert.deepEqual(pileHeading(page.dock()), [], 'no heading for foreign cards')
  assert.deepEqual(page.rows(), [])
  await page.show([...ignored, free])
  const pile = expectPile(page, 1)
  assert.equal(byAttr([pile], ASK.card)[0].props[ASK.card], free.handle)
  const tree = page.dock()
  for (const word of [ASK.removed.allowOnce, ASK.removed.reject]) assert.equal(visibleButton(tree, word), undefined, word)
  assert.deepEqual(byAttr(tree, ASK.choice), [])
  assert.deepEqual(byAttr(tree, ASK.source), [])
  assert.ok(!tree.map(visibleText).join('').includes(ASK.removed.permission), 'no visible Permission label')
  await opened(page, FORM.free)
  expectQuestionBody(page, FORM.free)
  assert.deepEqual(page.answers(), [])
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

caseTest('ASK-ROWS-ST-01', 'three-question card', 'a 3-question card is 3 collapsed one-line rows; opening one shows its question and its options (buttons) with descriptions, no answer box or Confirm / Skip, while the others stay one line', async (t) => {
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

caseTest('ASK-ROWS-ST-02', 'lone row', 'a lone question row starts collapsed (DESIGN, 2026-12-09: rows start collapsed) and the frame touches no composer; opening it shows its whole body under the one title line', async (t) => {
  const page = await openPage(t)
  const [, prompt] = HEADERS[1]
  await page.show([card(ROWS.cardId, [prompt])])
  expectPile(page, 1)
  expectCollapsedRow(page, prompt)
  assert.deepEqual(page.composer.calls, [], 'a frame quotes nothing')
  await expand(page, prompt)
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
  await press(page.pile().toggle)
  await page.show(askCards(UI.countLimit + 1, { sessionId: FORM.sessionId }), { unfold: false })
  expectFolded(page, UI.countLimit + 1)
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
    toggleOf(page, FORM.free, false)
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

// ===================================================== withdrawn questions (the user, 2026-11-28)
caseTest('ASK-WITHDRAW-UI-01', 'live removal', 'a frame without the withdrawn questions removes their rows and lowers the count; the rest stay shown and can be opened', async (t) => {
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
  expectQuestionBody(page, LONG.skip)
  assert.deepEqual(page.answers(), [], 'the pile sends nothing')
  await page.show([])
  assert.deepEqual(page.rows(), [])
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
  // The composer answers (2026-12-09) removed the Skip and Confirm keys; the own-question header key stays.
  kept: Object.freeze(["'header.question'"]),
})
caseTest('ASK-NODIRECT-UI-01', 'removed row kinds', 'client.asks.js names no managed-question, plan-review or permission kind, glyph, plan body, plan.* or header.managed-question / header.plan-review / header.permission key, no Allow once, no source or choice hook and no managedTextMaxChars; the own-question keys stay', async () => {
  const text = await readFile(NO_DIRECT_UI.chunk, 'utf8')
  assert.deepEqual(NO_DIRECT_UI.removed.filter((token) => text.includes(token)), [])
  assert.deepEqual(NO_DIRECT_UI.kept.filter((token) => !text.includes(token)), [])
})

// ASK-FILLER-EP-03 (NO-DIRECT-TO-USER): the footer's managed filler answer is gone, and its words with it.
const FILLER = Object.freeze({ custom: 'not answered yet \u2014 ask again later', chunk: path.join(import.meta.dirname, '..', 'client.asks.js') })
caseTest('ASK-FILLER-EP-03', 'no filler words', 'client.asks.js holds no "not answered yet — ask again later" filler text', async () => {
  const text = await readFile(FILLER.chunk, 'utf8')
  assert.equal(text.includes(FILLER.custom), false)
  assert.equal(text.includes('not answered yet'), false)
})

/** The question hook on a row, naming its question id. */
const QUESTION_HOOK = 'data-fishball-ask-question'
/** The row of question `q` on `ask` (by the card's handle and the question hook), whatever its title. */
function rowOf(page, ask, q) {
  const matches = page.rows().filter((row) => String(row.props[ASK.card]) === String(ask.handle) &&
    findAll([row], (node) => String(node.props[QUESTION_HOOK]) === q.id).length > 0)
  assert.equal(matches.length, 1, 'expected one row for ' + ask.handle + '/' + q.id)
  return matches[0]
}
const isOpenRow = (page, ask, q) => String(disclosure(rowOf(page, ask, q)).props[ASK.expanded]) === 'true'
async function openRow(page, ask, q) {
  if (!isOpenRow(page, ask, q)) await press(disclosure(rowOf(page, ask, q)))
  assert.ok(isOpenRow(page, ask, q), 'the row did not open: ' + q.id)
}
const inRow = (page, ask, q, predicate) => findAll(rowOf(page, ask, q).children, predicate)

// ===================================================== B2: the approving option's marker (the user, 2026-12-01)
/**
 * An option with approve: true shows a small marker: an element with data-fishball-ask-approves holding a shield svg and
 * the text "Choosing this approves one high-risk request" (zh "选择此项即批准一个高风险请求"); an option without
 * approve: true has none. Pressing it only types its label into the composer (ASK-COMPOSER-DT-02). Techniques: EP over
 * the option (approve true / false / absent) × language.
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
/** The option's own box: its button (2026-12-09: an option is one button). */
const optionBox = (page, ask, q, label) => optionButton(rowOf(page, ask, q), label)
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

// ===================================================== answering through DSH's composer (the owner, 2026-12-09)
/**
 * Black-box rows from the owner's requirements (DESIGN.md "Answering through the composer"): opening a question row
 * makes the pile take the whole page ([data-fishball-asks-full]) and inserts DSH's Quote of the question into the
 * composer (inputActions.insertQuote); the same row toggle closes it and clears the draft (setDraft('')) only while it is
 * still exactly that quote; an option press only types its label at the caret (inputActions.insertText), after ", "
 * when the draft already holds an answer besides the quote; it selects, marks or sends nothing; review rows contributed
 * by an amenity open in place. The composer is a recording double of DSH's input face (composerOf).
 * Techniques: ST ASK-COMPOSER-ST-01 (closed -> open -> closed), -ST-02 (one open row -> another), -ST-03 (multi-choice
 * presses); DT -DT-01 (the draft at closing -> cleared or kept), -DT-02 (the draft at a press -> separator or not);
 * EP -EP-01 (row kind -> full page), -EP-02 (a multi-line question), -EP-03 (the approving option); UC -UC-01.
 */
const FULL = 'data-fishball-asks-full'
const CQ = Object.freeze({
  pick: Object.freeze({ id: 'cq-pick', question: 'FBTEST Which branch gets the release?', options: Object.freeze([{ label: 'Preview', description: 'FBTEST early builds' }, { label: 'Stable' }]) }),
  multi: Object.freeze({ id: 'cq-multi', question: 'FBTEST Which checks should run?', multi_select: true, options: Object.freeze([{ label: 'Lint' }, { label: 'Unit tests' }, { label: 'Docs build' }]) }),
  lines: Object.freeze({ id: 'cq-lines', question: 'FBTEST Anything else?\nSay it in your own words.' }),
})
const composerCard = card('composer-card', [CQ.pick, CQ.multi, CQ.lines])
/** The draft DSH holds right after quoting `q` into an empty composer. */
const bareQuote = (q) => quoteOf(q.question) + COMPOSER.afterQuote
const fullOf = (page) => isSet(page.pile().section, FULL)
/** Press `label` of the open question `q`. */
async function pressOption(page, q, label) {
  const button = optionButton(rowFor(page, q), label)
  assert.ok(button, 'no option button ' + label)
  await press(button)
}
/** What a press must never do: post an answer, touch another conversation's composer, or mark an option chosen. */
function expectNothingAnswered(page, q) {
  assert.deepEqual(page.answers(), [], 'nothing is sent from the pile')
  assert.deepEqual(page.otherComposer.calls, [], 'another conversation\'s composer is untouched')
  const chosen = (q.options ?? []).map(({ label }) => optionButton(rowFor(page, q), label))
    .filter((button) => ['aria-pressed', 'aria-checked', 'aria-selected', 'data-selected'].some((name) => isSet(button, name) && String(button.props[name]) !== 'false'))
  assert.deepEqual(chosen.map(labelOf), [], 'an option press selects nothing')
}
const callsAfter = (page, from) => page.composer.calls.slice(from)
/**
 * Where an option press types (the owner, 2026-12-10): always at the end. DSH's captured caret is stale after a
 * programmatic insertText, so for a collapsed capture the press computes the draft's end in detect coordinates
 * (draft.length minus each chip's length - 1) while this question's quote is found and no other quote line lies outside
 * it, else it falls back to the captured end; in every fixture here both equal the draft's detect length at the press.
 * When that collapsed end is past 0 and the draft ends in plain text, the press rewrites the draft's last character
 * with itself plus the text (span end-1..end) — DSH maps the very end before text that follows a quote chip; otherwise
 * (an empty draft, a draft ending in a quote or a reference chip) it types the text alone at end..end. A ranged capture
 * (a selection) types the text alone at the capture's end: a selection is never replaced.
 */
const END = Object.freeze({ plain: true, notPlain: false })
/** The last press typed `typed` into `draft` (the draft at the press) at the end END says, at the captured revision. */
function expectTyped(page, draft, typed, plainEnd) {
  const captured = page.composer.captured.at(-1)
  assert.ok(captured, 'the insertion point is captured (captureInsertion)')
  const { draftRev } = captured
  const collapsed = captured.start === captured.end
  const end = collapsed ? page.composer.lengths.at(-1) : captured.end
  const rewrites = plainEnd && collapsed && end > 0
  assert.deepEqual(page.composer.calls.at(-1), { method: 'insertText', text: rewrites ? draft.at(-1) + typed : typed })
  // The span is built in the page's realm; compare its fields, not its prototype.
  assert.deepEqual({ ...page.composer.spans.at(-1) }, { start: rewrites ? end - 1 : end, end, draftRev }, 'a selection is never replaced')
}
const methodsAfter = (page, from) => callsAfter(page, from).map(({ method }) => method)

caseTest('ASK-COMPOSER-ST-01', 'open, then close', 'closed -> opening a question quotes its text into the composer (one insertQuote) and makes the pile full-page; the same toggle closes it: the bare quote is cleared (setDraft("")) and the pile is no longer full-page; nothing is sent', async (t) => {
  const page = await openPage(t)
  await page.show([composerCard])
  assert.equal(fullOf(page), false, 'closed: not full-page')
  assert.deepEqual(page.composer.calls, [], 'a frame touches no composer')
  await expand(page, CQ.pick)
  assert.deepEqual(page.composer.calls, [{ method: 'insertQuote', text: CQ.pick.question }])
  assert.equal(page.composer.draft(), bareQuote(CQ.pick))
  assert.equal(fullOf(page), true, 'an open question takes the whole page')
  expectQuestionBody(page, CQ.pick)
  await press(toggleOf(page, CQ.pick, true))
  assert.deepEqual(callsAfter(page, 1), [{ method: 'setDraft', text: '' }])
  assert.equal(page.composer.draft(), '')
  assert.equal(fullOf(page), false, 'closed again: not full-page')
  expectNothingAnswered(page, CQ.pick)
})

for (const [label, edit, cleared] of [
  ['still only the quote', (draft) => draft, true],
  ['the quote and an answer', (draft) => draft + 'Stable', false],
  ['the quote and only white space after it (BVA)', (draft) => draft + '   ', true],
  ['the quote removed, other words', () => 'FBTEST something else', false],
  ['only another question\'s quote', () => bareQuote(CQ.multi), false],
  ['the quote with one character changed', (draft) => draft.replace('release', 'Release'), false],
]) {
  caseTest('ASK-COMPOSER-DT-01', 'close with ' + label, 'a question opened, the draft then ' + label + ', the row closed -> the draft is ' + (cleared ? 'cleared (setDraft(""))' : 'kept as the user left it (no setDraft)'), async (t) => {
    const page = await openPage(t)
    await page.show([composerCard])
    await expand(page, CQ.pick)
    const draft = edit(page.composer.draft())
    await page.composer.type(draft)
    const from = page.composer.calls.length
    await press(toggleOf(page, CQ.pick, true))
    assert.deepEqual(callsAfter(page, from).filter(({ method }) => method === 'setDraft'), cleared ? [{ method: 'setDraft', text: '' }] : [])
    assert.equal(page.composer.draft(), cleared ? '' : draft)
    expectNothingAnswered(page, CQ.pick)
  })
}

for (const [label, edit, typed] of [
  ['only the quote', (draft) => draft, 'Preview'],
  ['the quote and white space (BVA: no answer yet)', (draft) => draft + ' \n ', 'Preview'],
  ['the quote and an option already typed', (draft) => draft + 'Stable', COMPOSER.separator + 'Preview'],
  ['the quote and own words', (draft) => draft + 'FBTEST not sure', COMPOSER.separator + 'Preview'],
]) {
  caseTest('ASK-COMPOSER-DT-02', 'press with ' + label, 'the draft holds ' + label + '; pressing an option types ' + JSON.stringify(typed) + ' at the draft\'s end (insertText, rewriting the plain last character) and does nothing else', async (t) => {
    const page = await openPage(t)
    await page.show([composerCard])
    await expand(page, CQ.pick)
    const draft = edit(page.composer.draft())
    await page.composer.type(draft)
    const from = page.composer.calls.length
    await pressOption(page, CQ.pick, 'Preview')
    assert.deepEqual(methodsAfter(page, from), ['insertText'])
    expectTyped(page, draft, typed, END.plain)
    assert.equal(page.composer.draft(), draft + typed, 'the label is only typed; the user may edit it before sending')
    toggleOf(page, CQ.pick, true)
    expectNothingAnswered(page, CQ.pick)
  })
}

caseTest('ASK-COMPOSER-ST-02', 'another row opened', 'a question open with a bare quote -> opening another question clears that quote and quotes the new one; with an answer typed, the draft is kept and the new quote is added; only one row is open', async (t) => {
  const page = await openPage(t)
  await page.show([composerCard])
  await expand(page, CQ.pick)
  await expand(page, CQ.multi)
  toggleOf(page, CQ.pick, false)
  assert.deepEqual(callsAfter(page, 1), [{ method: 'setDraft', text: '' }, { method: 'insertQuote', text: CQ.multi.question }])
  assert.equal(page.composer.draft(), bareQuote(CQ.multi), 'only the open question is quoted')
  const answered = page.composer.draft() + 'Lint'
  await page.composer.type(answered)
  const from = page.composer.calls.length
  await expand(page, CQ.pick)
  assert.deepEqual(callsAfter(page, from), [{ method: 'insertQuote', text: CQ.pick.question }], 'a draft with an answer is never cleared')
  assert.equal(page.composer.draft(), answered + bareQuote(CQ.pick))
  assert.equal(fullOf(page), true)
  expectNothingAnswered(page, CQ.pick)
})

caseTest('ASK-COMPOSER-ST-03', 'multi-choice presses', 'a multi_select question: pressing Lint, then Docs build types "Lint" then ", Docs build"; the draft reads "<quote>Lint, Docs build"; nothing is selected or sent', async (t) => {
  const page = await openPage(t)
  await page.show([composerCard])
  await expand(page, CQ.multi)
  await pressOption(page, CQ.multi, 'Lint')
  expectTyped(page, bareQuote(CQ.multi), 'Lint', END.plain)
  await pressOption(page, CQ.multi, 'Docs build')
  expectTyped(page, bareQuote(CQ.multi) + 'Lint', COMPOSER.separator + 'Docs build', END.plain)
  assert.deepEqual(methodsAfter(page, 1), ['insertText', 'insertText'])
  assert.equal(page.composer.draft(), bareQuote(CQ.multi) + 'Lint' + COMPOSER.separator + 'Docs build')
  expectNothingAnswered(page, CQ.multi)
})

caseTest('ASK-COMPOSER-EP-02', 'multi-line question', 'a question whose text has two lines is quoted with its whole text; closing it with the bare (two-line) quote clears the draft', async (t) => {
  const page = await openPage(t)
  await page.show([composerCard])
  await expand(page, CQ.lines)
  assert.deepEqual(page.composer.calls, [{ method: 'insertQuote', text: CQ.lines.question }])
  await press(toggleOf(page, CQ.lines, true))
  assert.deepEqual(callsAfter(page, 1), [{ method: 'setDraft', text: '' }])
  assert.equal(page.composer.draft(), '')
})

caseTest('ASK-COMPOSER-EP-03', 'the approving option', 'pressing the approve: true option types its label "Approve" into the composer, as any option; nothing is sent or approved from the pile', async (t) => {
  const page = await openPage(t)
  await page.show([card('composer-approve', [APPROVES.question])])
  await expand(page, APPROVES.question)
  await pressOption(page, APPROVES.question, 'Approve')
  assert.deepEqual(methodsAfter(page, 1), ['insertText'])
  expectTyped(page, bareQuote(APPROVES.question), 'Approve', END.plain)
  assert.equal(page.composer.draft(), bareQuote(APPROVES.question) + 'Approve')
  expectNothingAnswered(page, APPROVES.question)
})

caseTest('ASK-COMPOSER-UC-01', 'no answer controls', 'with a question open, the dock draws no Confirm, Skip, Send, Send answered questions or Undo button and no bottom send button anywhere', async (t) => {
  const page = await openPage(t)
  await page.show([composerCard, free])
  await expand(page, CQ.pick)
  for (const label of UI.removedActions) assert.equal(visibleButton(page.dock(), label), undefined, label)
  assert.deepEqual(byAttr(page.dock(), 'data-fishball-asks-send'), [], 'the bottom send button')
})

/** A task-board review row contributed to the pile (core forwards an amenity's frame rows as `rows`). */
const REVIEW = Object.freeze({ source: 'fishball-taskboard', hook: 'data-fishball-waiting-source',
  row: Object.freeze({ id: 'r_fbtest_composer_review', source: 'fishball-taskboard', title: 'FBTEST review the release notes' }) })
caseTest('ASK-COMPOSER-EP-01', 'review rows open in place', 'a contributed task-board review row opens in place (expanded, the pile not full-page) and quotes nothing; a question row beside it opens full-page and quotes; back to the review row: the bare quote is cleared and the page is no longer full', async (t) => {
  const page = await openPage(t)
  await page.frame({ managerSessionId: FORM.sessionId, cards: [composerCard], rows: [REVIEW.row] })
  if (pileOpen(page) === 'false') await press(page.pile().toggle)
  const review = () => byAttr(page.dock(), REVIEW.hook).find((row) => String(row.props[REVIEW.hook]) === REVIEW.source)
  assert.ok(review(), 'the review row is drawn')
  await press(disclosure(review()))
  assert.equal(String(disclosure(review()).props[ASK.expanded]), 'true', 'the review row opened')
  assert.equal(fullOf(page), false, 'a review row does not take the page')
  assert.deepEqual(page.composer.calls, [], 'a review row quotes nothing')
  await expand(page, CQ.pick)
  assert.equal(fullOf(page), true)
  assert.deepEqual(page.composer.calls, [{ method: 'insertQuote', text: CQ.pick.question }])
  await press(disclosure(review()))
  assert.deepEqual(callsAfter(page, 1), [{ method: 'setDraft', text: '' }])
  assert.equal(fullOf(page), false)
})

// ===================================================== the quote as DSH's draft holds it (the owner, 2026-12-10)
/**
 * DSH's draft holds the quote as "> " + each question line, then ONE space, after which the user's own text goes on
 * the quote's last line (and possibly further lines). An option press then finds the quote (no second insertQuote)
 * and types ", " + label when the draft holds text besides the quote, the bare label when only the quote and its
 * space are there. insertText's span is DSH's captured caret collapsed to its end (a selection is never replaced). A
 * quote that is really gone is quoted again first; a refused or failing insertQuote types nothing. A quote of another
 * question whose text merely starts with this question's text is not this question's quote. Closing clears a draft that
 * is just the quote plus white space and keeps one with text after the quote.
 * Techniques: DT ASK-COMPOSER-DT-03 (draft after the quote -> label or ", " + label), -DT-04 (quote absent x
 * insertQuote outcome), -DT-05 (close: draft -> cleared or kept), -DT-06 (the draft's tail -> plain end or not); EP
 * -EP-04 (capture: collapsed at the end / at 0 / range, BVA), -EP-05 (prefix-sharing questions), -EP-06 (the owner's
 * example in detect coordinates). The press placement (END, expectTyped) follows the owner's 2026-12-10 decision.
 */
const SAME_LINE = Object.freeze({
  one: Object.freeze({ id: 'sl-one', question: 'FBTEST Which colour?', options: Object.freeze([{ label: 'Blue' }, { label: 'Green' }]) }),
  two: Object.freeze({ id: 'sl-two', question: 'FBTEST Which colour?\nPick one shade.', options: Object.freeze([{ label: 'Blue' }, { label: 'Green' }]) }),
  short: Object.freeze({ id: 'sl-short', question: 'FBTEST Deploy', options: Object.freeze([{ label: 'Now' }, { label: 'Later' }]) }),
  long: Object.freeze({ id: 'sl-long', question: 'FBTEST Deploy?', options: Object.freeze([{ label: 'Now' }, { label: 'Later' }]) }),
  words: 'Blue please',
})
/** The draft DSH holds once `q` is quoted and the user typed `after` behind the quote's space. */
const quotedWith = (q, after = '') => quoteOf(q.question) + COMPOSER.afterQuote + after
/** A page with `questions` on one card, `q` opened and the draft then set to `draft`; returns the call index after that. */
async function openWithDraft(t, questions, q, draft, occurrences = [], quotes = undefined) {
  const page = await openPage(t)
  await page.show([card('same-line-card', questions)])
  await expand(page, q)
  await page.composer.type(draft, occurrences, quotes)
  return { page, from: page.composer.calls.length }
}

for (const q of [SAME_LINE.one, SAME_LINE.two]) {
  const lines = q.question.split(COMPOSER.newline).length + '-line'
  for (const [label, after, typed] of [
    ['only the quote and its one space (BVA)', '', 'Blue'],
    ['the quote, its space and white space (BVA: no answer yet)', ' \n ', 'Blue'],
    ['one character on the quote\'s last line (BVA)', 'x', COMPOSER.separator + 'Blue'],
    ['own words on the quote\'s last line', SAME_LINE.words, COMPOSER.separator + 'Blue'],
    ['own words on the quote\'s last line and further lines', SAME_LINE.words + '\nand more\nlines', COMPOSER.separator + 'Blue'],
  ]) {
    caseTest('ASK-COMPOSER-DT-03', lines + ' question, ' + label, 'a ' + lines + ' question quoted in the draft, followed by ' + label + '; pressing Blue calls no insertQuote and types ' + JSON.stringify(typed) + ' (insertText)', async (t) => {
      const draft = quotedWith(q, after)
      const { page, from } = await openWithDraft(t, [q], q, draft)
      await pressOption(page, q, 'Blue')
      assert.deepEqual(methodsAfter(page, from), ['insertText'], 'the quote is found; it is not inserted again')
      expectTyped(page, draft, typed, END.plain)
      assert.equal(page.composer.draft(), draft + typed)
      expectNothingAnswered(page, q)
    })
  }
}

// Captures in detect coordinates (the quote chip is one character). A collapsed capture anywhere (DSH's caret may be
// stale) types at the computed draft end; a selection types at its own end and replaces nothing.
for (const [label, caret, ranged] of [
  ['a collapsed caret at the end (default)', dshCaret, false],
  ['a collapsed capture at the draft\'s start (BVA: end 0, still typed at the computed end)', ({ draftRev }) => ({ start: 0, end: 0, draftRev }), false],
  ['a collapsed capture one before the end (BVA: stale, still typed at the computed end)', ({ length, draftRev }) => ({ start: length - 1, end: length - 1, draftRev }), false],
  ['a selection inside the user\'s words', ({ length, draftRev }) => ({ start: length - 6, end: length - 2, draftRev }), true],
  ['a selection of one character at the end (BVA)', ({ length, draftRev }) => ({ start: length - 1, end: length, draftRev }), true],
  ['a selection of the whole draft (BVA)', ({ length, draftRev }) => ({ start: 0, end: length, draftRev }), true],
]) {
  caseTest('ASK-COMPOSER-EP-04', label, 'with ' + label + ' captured (captureInsertion), the option press types at the captured revision: a collapsed capture at the computed end (rewriting the plain last character), a selection at its own end with nothing replaced', async (t) => {
    const draft = quotedWith(SAME_LINE.one, SAME_LINE.words)
    const { page, from } = await openWithDraft(t, [SAME_LINE.one], SAME_LINE.one, draft)
    const chips = page.composer.chips()
    page.composer.caret = caret
    await pressOption(page, SAME_LINE.one, 'Blue')
    assert.deepEqual(methodsAfter(page, from), ['insertText'])
    const typed = COMPOSER.separator + 'Blue'
    expectTyped(page, draft, typed, END.plain)
    const at = ranged ? toClipboard(chips, page.composer.captured.at(-1).end) : draft.length
    assert.equal(page.composer.draft(), draft.slice(0, at) + typed + draft.slice(at), 'the label is inserted, nothing selected is removed')
    expectNothingAnswered(page, SAME_LINE.one)
  })
}

/**
 * The owner's example (2026-12-10): DSH's draft "> FBTEST Which colour? Red" with its quote counted as one character,
 * captured collapsed at {5, 5}; the press rewrites the "d" before the end: insertText("d, Blue", {4, 5}).
 */
caseTest('ASK-COMPOSER-EP-06', 'the quote counted as one character', 'draft "<quote> Red", capture collapsed at 5 (the quote chip + " Red") -> insertText("d, Blue", {start: 4, end: 5}) at the captured revision', async (t) => {
  const q = SAME_LINE.one
  const after = 'Red'
  const { page, from } = await openWithDraft(t, [q], q, quotedWith(q, after))
  const quoteChip = 1
  const end = quoteChip + COMPOSER.afterQuote.length + after.length
  page.composer.caret = ({ draftRev }) => ({ start: end, end, draftRev })
  await pressOption(page, q, 'Blue')
  assert.deepEqual(callsAfter(page, from), [{ method: 'insertText', text: after.at(-1) + COMPOSER.separator + 'Blue' }])
  const { draftRev } = page.composer.captured.at(-1)
  assert.deepEqual({ ...page.composer.spans.at(-1) }, { start: end - 1, end, draftRev })
  expectNothingAnswered(page, q)
})

/**
 * Does the draft end in plain text (the owner, 2026-12-10)? Not when it ends exactly with this question's quote, when
 * another quote ends it, or when a reference chip ends it; yes when the quote's own last line is continued, when plain
 * text follows another quote or a chip. Separator: ", " only when the draft without this question's quote has a
 * non-blank line not starting with ">". Techniques: DT over the draft's tail, BVA one character either side.
 */
const OTHER_QUOTE = quoteOf('FBTEST some other text')
const CHIP = '@fbtest-notes.md'
/** The draft `before` followed by one reference chip and then `after`, with the chip's occurrence. */
const withChip = (before, after = '') => ({ draft: before + CHIP + after, occurrences: [{ offset: before.length, length: CHIP.length }] })
/** The draft `before` (holding SAME_LINE.one's quote chip) followed by another quote chip and then `after`. */
const withOther = (before, after = '') => ({ draft: before + OTHER_QUOTE + after, quotes: [quoteOf(SAME_LINE.one.question), OTHER_QUOTE] })
for (const [label, q, { draft, occurrences = [], quotes }, typed, plainEnd] of [
  ['exactly the quote, its space deleted (BVA)', SAME_LINE.one, { draft: quoteOf(SAME_LINE.one.question) }, 'Blue', END.notPlain],
  ['exactly the 2-line quote, its space deleted', SAME_LINE.two, { draft: quoteOf(SAME_LINE.two.question) }, 'Blue', END.notPlain],
  ['the quote and its one space (BVA: the space is plain)', SAME_LINE.one, { draft: quotedWith(SAME_LINE.one) }, 'Blue', END.plain],
  ['the quote and one character on its line (BVA)', SAME_LINE.one, { draft: quotedWith(SAME_LINE.one, 'x') }, COMPOSER.separator + 'Blue', END.plain],
  ['the 2-line quote and words on its last line', SAME_LINE.two, { draft: quotedWith(SAME_LINE.two, SAME_LINE.words) }, COMPOSER.separator + 'Blue', END.plain],
  ['words, then another quote ends the draft', SAME_LINE.one, withOther(quotedWith(SAME_LINE.one, SAME_LINE.words) + COMPOSER.newline), COMPOSER.separator + 'Blue', END.notPlain],
  ['no answer, another quote ends the draft', SAME_LINE.one, withOther(quotedWith(SAME_LINE.one) + COMPOSER.newline), 'Blue', END.notPlain],
  ['another quote, then one character on a new line (BVA)', SAME_LINE.one, withOther(quotedWith(SAME_LINE.one) + COMPOSER.newline, COMPOSER.newline + 'k'), COMPOSER.separator + 'Blue', END.plain],
  ['a reference chip ends the draft', SAME_LINE.one, withChip(quotedWith(SAME_LINE.one, 'see ')), COMPOSER.separator + 'Blue', END.notPlain],
  ['a reference chip, then one space (BVA)', SAME_LINE.one, withChip(quotedWith(SAME_LINE.one, 'see '), ' '), COMPOSER.separator + 'Blue', END.plain],
]) {
  caseTest('ASK-COMPOSER-DT-06', label, 'the open question quoted, the draft ' + label + ', the caret collapsed at the end -> no insertQuote; insertText ' + (plainEnd ? 'rewrites the last character with itself + ' : 'types ') + JSON.stringify(typed) + (plainEnd ? ' (end-1..end)' : ' at end..end'), async (t) => {
    const { page, from } = await openWithDraft(t, [q], q, draft, occurrences, quotes)
    await pressOption(page, q, 'Blue')
    assert.deepEqual(methodsAfter(page, from), ['insertText'], 'the quote is found; it is not inserted again')
    expectTyped(page, draft, typed, plainEnd)
    assert.equal(page.composer.draft(), draft + typed, 'the text lands at the draft\'s end')
    expectNothingAnswered(page, q)
  })
}

for (const [label, draftOf, outcome, typed] of [
  ['an empty draft (BVA), insertQuote accepted', () => '', 'accepted', 'Blue'],
  ['an empty draft, insertQuote refused (false)', () => '', 'refused', null],
  ['an empty draft, insertQuote throwing', () => '', 'throws', null],
  ['the quote with its "> " removed, insertQuote refused', (q) => q.question + COMPOSER.afterQuote + SAME_LINE.words, 'refused', null],
]) {
  caseTest('ASK-COMPOSER-DT-04', 'quote gone, ' + label, 'the open question\'s quote is gone from the draft (' + label + '); an option press calls insertQuote with the question first, then ' + (typed ? 'insertText ' + JSON.stringify(typed) : 'no insertText'), async (t) => {
    const q = SAME_LINE.one
    const draft = draftOf(q)
    const { page, from } = await openWithDraft(t, [q], q, draft)
    page.composer.quoteOutcome = QUOTE_OUTCOME[outcome]
    await pressOption(page, q, 'Blue')
    const calls = callsAfter(page, from)
    assert.deepEqual(calls.slice(0, 1), [{ method: 'insertQuote', text: q.question }], 'the quote is inserted first')
    if (typed) {
      assert.deepEqual(calls.map(({ method }) => method), ['insertQuote', 'insertText'])
      // The plain-end decision reads the draft as the press found it: an empty draft (the owner's "draft is empty"
      // row) types the text alone at the captured end, after DSH has written the quote.
      expectTyped(page, draft + quotedWith(q), typed, END.notPlain)
      assert.equal(page.composer.draft(), draft + quotedWith(q) + typed)
    } else {
      assert.deepEqual(calls.filter(({ method }) => method === 'insertText'), [], 'nothing is typed when the quote was not inserted')
      assert.equal(page.composer.draft(), draft, 'the draft is left as it was')
    }
    expectNothingAnswered(page, q)
  })
}

for (const [label, opened_, draftOf, chip] of [
  ['the longer question\'s bare quote, the shorter question open', SAME_LINE.short, () => quotedWith(SAME_LINE.long), SAME_LINE.long],
  ['the longer question\'s quote and words, the shorter question open', SAME_LINE.short, () => quotedWith(SAME_LINE.long, SAME_LINE.words), SAME_LINE.long],
  ['the shorter question\'s quote and words, the longer question open', SAME_LINE.long, () => quotedWith(SAME_LINE.short, SAME_LINE.words), SAME_LINE.short],
]) {
  caseTest('ASK-COMPOSER-EP-05', label, 'questions "' + SAME_LINE.short.question + '" and "' + SAME_LINE.long.question + '": with ' + label + ', the open question is not taken as quoted; an option press quotes it (insertQuote) before typing', async (t) => {
    const draft = draftOf()
    const { page, from } = await openWithDraft(t, [SAME_LINE.short, SAME_LINE.long], opened_, draft, [], [quoteOf(chip.question)])
    await pressOption(page, opened_, 'Now')
    const calls = callsAfter(page, from)
    assert.deepEqual(calls.map(({ method }) => method), ['insertQuote', 'insertText'])
    assert.equal(calls[0].text, opened_.question)
    assert.ok(calls[1].text.endsWith('Now'), 'the label is typed: ' + JSON.stringify(calls[1].text))
    expectNothingAnswered(page, opened_)
  })
}

for (const [label, q, draftOf, cleared] of [
  ['its quote and the one space (BVA)', SAME_LINE.one, (x) => quotedWith(x), true],
  ['its quote, the space and more white space', SAME_LINE.one, (x) => quotedWith(x, '  \n\t '), true],
  ['its 2-line quote and the one space', SAME_LINE.two, (x) => quotedWith(x), true],
  ['its quote and one character on the same line (BVA)', SAME_LINE.one, (x) => quotedWith(x, 'x'), false],
  ['its quote and words on the same line', SAME_LINE.one, (x) => quotedWith(x, SAME_LINE.words), false],
  ['its 2-line quote and words on the last line', SAME_LINE.two, (x) => quotedWith(x, 'more text'), false],
  ['a longer question\'s quote that starts with its text', SAME_LINE.short, () => quotedWith(SAME_LINE.long), false],
]) {
  caseTest('ASK-COMPOSER-DT-05', 'close with ' + label, 'a question open, the draft ' + label + ', the row closed -> the draft is ' + (cleared ? 'cleared (setDraft(""))' : 'kept (no setDraft)'), async (t) => {
    const draft = draftOf(q)
    const { page, from } = await openWithDraft(t, q === SAME_LINE.short ? [SAME_LINE.short, SAME_LINE.long] : [q], q, draft)
    await press(toggleOf(page, q, true))
    assert.deepEqual(callsAfter(page, from).filter(({ method }) => method === 'setDraft'), cleared ? [{ method: 'setDraft', text: '' }] : [])
    assert.equal(page.composer.draft(), cleared ? '' : draft)
    expectNothingAnswered(page, q)
  })
}

/**
 * Regression (dev-1, 2026-12-10): DSH's caret stays where it was after a programmatic insertText, so consecutive
 * presses must still go to the draft's end, in order, under the one quote. The double reports that stale caret.
 * Technique: ST over three presses (quote + own words -> +Red -> +Blue -> +Green).
 */
const RGB = Object.freeze({ id: 'rgb', question: 'FBTEST Which colours?', multi_select: true, options: Object.freeze([{ label: 'Red' }, { label: 'Blue' }, { label: 'Green' }]) })
caseTest('ASK-COMPOSER-ST-05', 'consecutive presses with a stale caret', 'draft "<quote> maybe", pressing Red, then Blue, then Green (DSH\'s caret stale after each insertText) -> "<quote> maybe, Red, Blue, Green": one quote, in order, each press at the computed end', async (t) => {
  const draft = quotedWith(RGB, 'maybe')
  const { page, from } = await openWithDraft(t, [RGB], RGB, draft)
  let expected = draft
  for (const label of ['Red', 'Blue', 'Green']) {
    await pressOption(page, RGB, label)
    expectTyped(page, expected, COMPOSER.separator + label, END.plain)
    expected += COMPOSER.separator + label
    assert.equal(page.composer.draft(), expected, 'after ' + label)
  }
  const [first, ...later] = page.composer.captured.slice(-3)
  assert.ok(later.every(({ end }) => end === first.end), 'the double reports DSH\'s stale caret after insertText')
  assert.deepEqual(methodsAfter(page, from), ['insertText', 'insertText', 'insertText'], 'no second quote')
  assert.equal(page.composer.draft().split(quoteOf(RGB.question)).length - 1, 1, 'one quote')
  expectNothingAnswered(page, RGB)
})

/**
 * Which row starts open (the owner, 2026-12-10, as before the composer answers): a lone contributed review row starts
 * expanded; once a second row arrives the pile is in multi-row mode and that row collapses; a question row the user
 * opened stays open when another row arrives; a lone question row never starts open (it would quote into the draft).
 * Techniques: ST (lone review -> + a row), EP over the arriving row (a review row, a question row).
 */
const SECOND_REVIEW = Object.freeze({ ...REVIEW.row, id: 'r_fbtest_second_review', title: 'FBTEST review the changelog' })
const reviewRows = (page) => byAttr(page.dock(), REVIEW.hook).filter((row) => String(row.props[REVIEW.hook]) === REVIEW.source)
const reviewOpen = (page, title) => {
  const rows = reviewRows(page).filter((row) => textOf(row).includes(title))
  assert.ok(rows.length > 0, 'the review row is drawn: ' + title)
  return String(disclosure(rows[0])?.props[ASK.expanded]) === 'true'
}
async function deliverRows(page, cards, rows) {
  await page.frame({ managerSessionId: FORM.sessionId, cards, rows })
  if (pileOpen(page) === 'false') await press(page.pile().toggle)
}
const loneQuestion = card('lone-question', [CQ.pick])
for (const [label, cards, rows] of [
  ['a second review row', [], [REVIEW.row, SECOND_REVIEW]],
  ['a question row', [loneQuestion], [REVIEW.row]],
]) {
  caseTest('ASK-ROWS-ST-03', 'lone review row, then ' + label, 'a lone contributed review row starts expanded (quoting nothing, not full-page); ' + label + ' arriving collapses it', async (t) => {
    const page = await openPage(t)
    await deliverRows(page, [], [REVIEW.row])
    assert.equal(reviewOpen(page, REVIEW.row.title), true, 'a lone review row starts expanded')
    assert.equal(fullOf(page), false, 'a review row does not take the page')
    assert.deepEqual(page.composer.calls, [], 'a review row quotes nothing')
    await deliverRows(page, cards, rows)
    assert.equal(reviewOpen(page, REVIEW.row.title), false, 'a second row collapses it')
    if (cards.length) toggleOf(page, CQ.pick, false)
    else assert.equal(reviewOpen(page, SECOND_REVIEW.title), false, 'the arriving review row starts collapsed')
    assert.deepEqual(page.composer.calls, [], 'nothing is quoted')
  })
}

caseTest('ASK-ROWS-ST-04', 'an opened question stays open', 'a lone question row starts collapsed; once the user opens it, a review row arriving leaves it open (the review row collapsed) and its quote in place', async (t) => {
  const page = await openPage(t)
  await deliverRows(page, [loneQuestion], [])
  toggleOf(page, CQ.pick, false)
  assert.deepEqual(page.composer.calls, [], 'a lone question row never starts open')
  await expand(page, CQ.pick)
  const quoted = page.composer.draft()
  await deliverRows(page, [loneQuestion], [REVIEW.row])
  toggleOf(page, CQ.pick, true)
  assert.equal(reviewOpen(page, REVIEW.row.title), false, 'the arriving review row stays collapsed')
  assert.equal(fullOf(page), true, 'the open question keeps the page')
  assert.deepEqual(callsAfter(page, 1), [], 'the draft is not touched')
  assert.equal(page.composer.draft(), quoted)
})


// ===================================================== a sent answer advances the page (the owner, 2026-12-10)
/**
 * The user answers an open question by sending DSH's draft through DSH's own pipeline; the pile watches useInput's
 * phase and draft. An ACCEPTED send of a draft holding the open question's quote ('sending', then the draft cleared and
 * 'plain', in either order) marks that question's row [data-fishball-ask-sent] (it stays listed until the card stream
 * drops it) and, once the sent draft is gone, opens the next pending question (full page) and quotes it (insertQuote).
 * Next: another unsent question of the same card, first in row order; else the first unsent question of any other card;
 * else no row stays open and nothing is quoted. A refused send ('sending' -> 'plain', draft kept), a send without the
 * quote and slash-command phases ('adjudicating' / 'claimed' / 'submitting') mark and advance nothing. The open question
 * leaving the pile opens the next one by the same rule. The pile itself never sends and the advance never calls setDraft.
 * Techniques: ST ASK-SEND-ST-01 (accepted send, both orders), -ST-02 (refused, then edited), -ST-03 (the open question
 * leaves the pile), -ST-04 (three answers in a row); DT -DT-01 (which question opens next); EP -EP-01 (the draft at the
 * send, with BVA one character off and empty), -EP-02 (slash-command phases).
 */
const SENT = 'data-fishball-ask-sent'
const sendQ = (id) => Object.freeze({ id, question: 'FBTEST ' + id + ' which way?', options: Object.freeze([{ label: 'Left' }, { label: 'Right' }]) })
const SQ = Object.freeze(Object.fromEntries(['a1', 'a2', 'a3', 'b1', 'b2', 'c1'].map((id) => [id, sendQ(id)])))
const sendCard = (id, questions) => card('send-card-' + id, questions)
/** A marker is truthy: present and not false / 'false' / empty. */
const isSent = (page, ask, q) => { const value = rowOf(page, ask, q).props[SENT]; return Boolean(value) && String(value) !== 'false' }
const openRows = (page) => page.rows().filter((row) => String(disclosure(row)?.props[ASK.expanded]) === 'true')
const quotesAfter = (page, from) => callsAfter(page, from).filter(({ method }) => method === 'insertQuote')
/** DSH accepting the send: the draft is cleared and the phase returns to 'plain', in either order. */
const ACCEPTED = Object.freeze([
  ['draft cleared while sending, then plain', [[PHASE.sending], [PHASE.sending, ''], [PHASE.plain]]],
  ['plain first with the quote still there, then the draft cleared', [[PHASE.sending], [PHASE.plain], [PHASE.plain, '']]],
])
const [[, ACCEPT]] = ACCEPTED

/** A page showing `cards` with `q` of `ask` opened (quoted) and the draft then `draftOf(quoted draft)`. */
async function openToSend(t, cards, ask, q, draftOf = (draft) => draft + 'Left') {
  const page = await openPage(t)
  await page.show(cards)
  await openRow(page, ask, q)
  await page.composer.type(draftOf(page.composer.draft()))
  return page
}
/**
 * DSH runs `steps` ([phase, draft?] each). While the sent question's quote is still in the draft, nothing may be quoted
 * (the next question waits for the sent draft to be gone). Returns the call index before the send.
 */
async function runSend(page, q, steps) {
  const from = page.composer.calls.length
  for (const [phase, draft] of steps) {
    await page.composer.drive(phase, draft)
    if (page.composer.draft().includes(quoteOf(q.question))) {
      assert.deepEqual(quotesAfter(page, from), [], 'nothing is quoted while the sent quote is still in the draft (' + phase + ')')
    }
  }
  return from
}
/** The pile never sends: no answer posted, no send-like or setDraft call since `from`, the other composer untouched. */
function expectNoSend(page, from) {
  assert.deepEqual(callsAfter(page, from).filter(({ method }) => method === 'setDraft' || NO_SEND_METHODS.includes(method)), [], 'no setDraft or send call')
  assert.deepEqual(page.answers(), [], 'nothing is sent from the pile')
  assert.deepEqual(page.otherComposer.calls, [], 'another conversation\'s composer is untouched')
}
/** `q` was answered: marked, still listed; `next` (or nothing) is open and is the only thing quoted since `from`. */
function expectAdvanced(page, from, ask, q, next) {
  assert.equal(isSent(page, ask, q), true, q.id + ' is marked sent')
  if (next) {
    const [nextAsk, nextQ] = next
    assert.equal(isOpenRow(page, nextAsk, nextQ), true, nextQ.id + ' opens next')
    assert.equal(openRows(page).length, 1, 'one row is open')
    assert.equal(fullOf(page), true, 'the pile stays full-page')
    assert.equal(isSent(page, nextAsk, nextQ), false, 'the next question is not marked')
    assert.deepEqual(quotesAfter(page, from), [{ method: 'insertQuote', text: nextQ.question }], 'the next question is quoted once')
    assert.equal(page.composer.draft(), bareQuote(nextQ))
  } else {
    assert.deepEqual(openRows(page).map((row) => row.props[ASK.card]), [], 'no row stays open')
    assert.equal(fullOf(page), false, 'the pile is not full-page')
    assert.deepEqual(quotesAfter(page, from), [], 'nothing is quoted')
  }
  expectNoSend(page, from)
}
/** Nothing happened since `from`: `q` unmarked and still open, nothing quoted, nothing sent. */
function expectStayed(page, from, ask, q) {
  assert.equal(isSent(page, ask, q), false, q.id + ' is not marked sent')
  assert.equal(isOpenRow(page, ask, q), true, q.id + ' stays open')
  assert.equal(openRows(page).length, 1, 'no other row opened')
  assert.deepEqual(quotesAfter(page, from), [], 'nothing new is quoted')
  expectNoSend(page, from)
}

for (const [order, steps] of ACCEPTED) {
  for (const [label, draftOf] of [['an answer after the quote', (draft) => draft + 'Left'], ['only the quote (BVA)', (draft) => draft]]) {
    caseTest('ASK-SEND-ST-01', order + ', ' + label, 'a1 open, the draft ' + label + ', DSH accepts the send (' + order + ') -> a1 is marked [' + SENT + '] and still listed; a2 opens full-page and is quoted only once the sent draft is gone; a frame dropping a1 removes it', async (t) => {
      const ask = sendCard('a', [SQ.a1, SQ.a2])
      const page = await openToSend(t, [ask], ask, SQ.a1, draftOf)
      assert.equal(isSent(page, ask, SQ.a1), false, 'not marked before the send')
      assert.equal(page.composer.phase(), PHASE.plain, 'the double starts plain')
      const from = await runSend(page, SQ.a1, steps)
      expectAdvanced(page, from, ask, SQ.a1, [ask, SQ.a2])
      await page.show([ask])
      assert.equal(isSent(page, ask, SQ.a1), true, 'the sent row stays listed and marked while the card stream holds it')
      assert.equal(isOpenRow(page, ask, SQ.a2), true)
      assert.deepEqual(quotesAfter(page, from), [{ method: 'insertQuote', text: SQ.a2.question }], 'an unchanged frame quotes nothing more')
      const dropped = { ...ask, questions: [SQ.a2] }
      await page.show([dropped])
      assert.equal(page.rows().filter((row) => findAll([row], (node) => String(node.props[QUESTION_HOOK]) === SQ.a1.id).length).length, 0, 'the stream dropped a1')
      assert.equal(isOpenRow(page, dropped, SQ.a2), true, 'a2 stays open')
      assert.deepEqual(quotesAfter(page, from), [{ method: 'insertQuote', text: SQ.a2.question }])
      expectNoSend(page, from)
    })
  }
}

/** [label, cards, answers: [ask, q, next ([ask, q] or null)] in order; the first q is opened by the user]. */
const A3 = sendCard('a', [SQ.a1, SQ.a2, SQ.a3])
const A1 = sendCard('a', [SQ.a1])
const A12 = sendCard('a', [SQ.a1, SQ.a2])
const B1 = sendCard('b', [SQ.b1])
const B12 = sendCard('b', [SQ.b1, SQ.b2])
const C1 = sendCard('c', [SQ.c1])
for (const [label, cards, answers] of [
  ['same card, a later question unsent', [A3, B1], [[A3, SQ.a1, [A3, SQ.a2]]]],
  ['same card, the first question in row order unsent (a2 answered -> a1, not a3)', [A3, B1], [[A3, SQ.a2, [A3, SQ.a1]]]],
  ['same card exhausted -> the other card', [A1, B12], [[A1, SQ.a1, [B12, SQ.b1]]]],
  ['same card\'s other question already sent -> the other card', [A12, B1], [[A12, SQ.a1, [A12, SQ.a2]], [A12, SQ.a2, [B1, SQ.b1]]]],
  ['another card earlier in the pile -> its first question', [A1, B1, C1], [[B1, SQ.b1, [A1, SQ.a1]]]],
  ['the other card\'s first question already sent -> its next one', [A1, B12], [[B12, SQ.b1, [B12, SQ.b2]], [B12, SQ.b2, [A1, SQ.a1]], [A1, SQ.a1, null]]],
  ['a lone question -> nothing (BVA)', [A1], [[A1, SQ.a1, null]]],
]) {
  caseTest('ASK-SEND-DT-01', label, 'accepted sends in order; each next question: an unsent one of the same card first (row order), else the first unsent of another card, else none open and nothing quoted', async (t) => {
    const [[firstAsk, firstQ]] = answers
    const page = await openToSend(t, cards, firstAsk, firstQ)
    for (const [index, [ask, q, next]] of answers.entries()) {
      if (index) await page.composer.type(page.composer.draft() + 'Right')
      assert.equal(isOpenRow(page, ask, q), true, q.id + ' is open before its send')
      const from = await runSend(page, q, ACCEPT)
      expectAdvanced(page, from, ask, q, next)
    }
  })
}

for (const [label, draftOf, counts] of [
  ['the quote and an answer', (q) => quotedWith(q, 'Left'), true],
  ['the quote and an answer over further lines', (q) => quotedWith(q, 'Left\nbecause it is shorter'), true],
  ['words before the quote and an answer after it', (q) => 'FBTEST context\n' + quotedWith(q, 'Left'), true],
  ['the quote removed, other words', () => 'FBTEST Left, I think', false],
  ['the quote with one character changed (BVA)', (q) => quotedWith(q, 'Left').replace('which', 'Which'), false],
  ['the quote with its "> " removed', (q) => q.question + COMPOSER.afterQuote + 'Left', false],
  ['only another question\'s quote', () => quotedWith(SQ.a2, 'Left'), false],
  ['an empty draft (BVA)', () => '', false],
]) {
  caseTest('ASK-SEND-EP-01', label, 'a1 open, the draft at the send holds ' + label + '; DSH accepts it -> ' + (counts ? 'a1 is marked sent and a2 opens and is quoted' : 'no marker, a1 stays open, nothing quoted'), async (t) => {
    const ask = sendCard('a', [SQ.a1, SQ.a2])
    const page = await openToSend(t, [ask], ask, SQ.a1, () => draftOf(SQ.a1))
    const from = await runSend(page, SQ.a1, ACCEPT)
    if (counts) expectAdvanced(page, from, ask, SQ.a1, [ask, SQ.a2])
    else expectStayed(page, from, ask, SQ.a1)
  })
}

for (const [label, draftOf] of [['an answer after the quote', (draft) => draft + 'Left'], ['only the quote', (draft) => draft]]) {
  caseTest('ASK-SEND-ST-02', 'refused, ' + label, 'a1 open with ' + label + '; DSH refuses the send (sending -> plain, the draft kept) -> no marker, a1 stays open, nothing quoted; the user then edits the draft (quote kept) -> still nothing', async (t) => {
    const ask = sendCard('a', [SQ.a1, SQ.a2])
    const page = await openToSend(t, [ask], ask, SQ.a1, draftOf)
    const kept = page.composer.draft()
    const from = await runSend(page, SQ.a1, [[PHASE.sending], [PHASE.plain]])
    assert.equal(page.composer.draft(), kept, 'DSH kept the draft')
    expectStayed(page, from, ask, SQ.a1)
    await page.composer.type(kept + ' or maybe Right')
    expectStayed(page, from, ask, SQ.a1)
    await page.composer.type(kept)
    expectStayed(page, from, ask, SQ.a1)
  })
}

for (const [label, phases] of [
  [PHASE.adjudicating, [PHASE.adjudicating]],
  [PHASE.claimed, [PHASE.claimed]],
  [PHASE.submitting, [PHASE.submitting]],
  ['adjudicating -> claimed -> submitting', [PHASE.adjudicating, PHASE.claimed, PHASE.submitting]],
]) {
  caseTest('ASK-SEND-EP-02', label, 'a1 open, quoted with an answer; DSH goes through ' + label + ' then plain with the draft cleared (a slash command, not a send) -> no marker, no advance, nothing quoted', async (t) => {
    const ask = sendCard('a', [SQ.a1, SQ.a2])
    const page = await openToSend(t, [ask], ask, SQ.a1)
    const from = await runSend(page, SQ.a1, [...phases.map((phase) => [phase]), [PHASE.plain, '']])
    expectStayed(page, from, ask, SQ.a1)
    assert.equal(isOpenRow(page, ask, SQ.a2), false, 'a2 is not opened')
  })
}

/**
 * The open question leaves the pile (the user cleared the draft first, so no quote of it remains): [label, cards,
 * questions answered first (accepted), the question open then, the frame after, the question that opens next or null].
 */
const settledA1 = { ...A1, state: ASK.state.answered }
const A2only = sendCard('a', [SQ.a2])
const A13 = sendCard('a', [SQ.a1, SQ.a3])
for (const [label, cards, sent, open, frame, next] of [
  ['dropped from its card -> the card\'s next question', [A12, B1], [], [A12, SQ.a1], [A2only, B1], [A2only, SQ.a2]],
  ['its card settled (answered) -> the other card', [A1, B1], [], [A1, SQ.a1], [settledA1, B1], [B1, SQ.b1]],
  ['its card gone -> the other card', [A1, B12], [], [A1, SQ.a1], [B12], [B12, SQ.b1]],
  ['the last pending question gone -> nothing (BVA)', [A1], [], [A1, SQ.a1], [], null],
  ['a sent question of its card is skipped', [A3], [[A3, SQ.a1]], [A3, SQ.a2], [A13], [A13, SQ.a3]],
]) {
  caseTest('ASK-SEND-ST-03', label, 'the open question leaves the pile in a card stream frame -> the next pending question opens (full page) and is quoted, by the same next-question rule; nothing is sent', async (t) => {
    const [firstAsk, firstQ] = sent[0] ?? open
    const page = await openToSend(t, cards, firstAsk, firstQ)
    for (const [ask, q] of sent) expectAdvanced(page, await runSend(page, q, ACCEPT), ask, q, open)
    await page.composer.type('')
    const from = page.composer.calls.length
    await page.show(frame)
    if (next) {
      const [nextAsk, nextQ] = next
      assert.equal(isOpenRow(page, nextAsk, nextQ), true, nextQ.id + ' opens')
      assert.equal(openRows(page).length, 1, 'one row is open')
      assert.equal(fullOf(page), true, 'the pile stays full-page')
      assert.deepEqual(quotesAfter(page, from), [{ method: 'insertQuote', text: nextQ.question }])
      assert.equal(page.composer.draft(), bareQuote(nextQ))
    } else {
      assert.deepEqual(openRows(page), [], 'no row is open')
      assert.equal(fullOf(page), false, 'the pile is not full-page')
      assert.deepEqual(quotesAfter(page, from), [], 'nothing is quoted')
    }
    expectNoSend(page, from)
  })
}

caseTest('ASK-SEND-ST-04', 'three answers in a row', 'a 3-question card: q1 answered (accepted) -> q2 open and quoted; q2 answered -> q3 open and quoted; q3 answered -> nothing open; all three stay listed, marked sent', async (t) => {
  const page = await openToSend(t, [A3], A3, SQ.a1)
  for (const [q, next] of [[SQ.a1, SQ.a2], [SQ.a2, SQ.a3], [SQ.a3, null]]) {
    if (q !== SQ.a1) await page.composer.type(page.composer.draft() + 'Right')
    const from = await runSend(page, q, ACCEPT)
    expectAdvanced(page, from, A3, q, next && [A3, next])
  }
  assert.deepEqual(A3.questions.filter((q) => !isSent(page, A3, q)).map(({ id }) => id), [], 'every answered row is listed and marked')
  assert.deepEqual(page.composer.calls.filter(({ method }) => NO_SEND_METHODS.includes(method)), [], 'the pile sent nothing')
})
