/**
 * Core's question cards drawn by fishball-ui (old test/v3/fishball-core/asks ASK-UI-01 and ASK-UC-04 main 1/2):
 * core serves Fishball's own question cards (packages/core/contracts/ask-card.d.ts FishballQuestionCard)
 * on its page stream's `asks` topic (`{managerSessionId, cards}`, DESIGN §34); fishball-ui's real
 * client.js and its client.asks.js part draw them in DSH's `conversation.input.dock`.
 *
 * ASK-UI-01 followed the target permission AskCard (arguments, reason, Allow / Reject) until fe73df66
 * removed it (the user, 2026-11-30: "Only Fishball may ask the user"; managed sessions' requests never
 * reach the user directly). The rows now check what the pile draws instead: an own question card (title
 * "Fishball · <header or question>", the question, its options, Confirm and Skip), markup as text, and
 * nothing for a card still in the removed permission shape, whatever its arguments' status.
 *
 * Techniques: EP (an own card with / without header; markup in the question, header and an option; the
 * removed shape with arguments complete / truncated / unavailable, alone and beside an own card).
 * Level: component (fishball-test-helpers/scripted-page with fishball-ui's client found by name; one
 * EventSource stand-in for the page stream), plus the chunk's registration read in a node:vm sandbox.
 * The card data is test data in the contract's shape: core's filing of it is core's own tests.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { caseTest } from 'fishball-test-helpers/cases'
import { eventSourceClass } from 'fishball-test-helpers/event-source'
import { exportPath } from 'fishball-test-helpers/packages'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { createWorld, loadPage } from 'fishball-test-helpers/scripted-page'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { show } from '../support/cases.mjs'
import { CORE_PATCH } from '../support/core-patch.mjs'
import { NAMES } from '../support/names.mjs'
import { fileOf, manifestOf } from '../support/packages.mjs'
import { ASK } from './constants.mjs'

const F = ASK.fixture
let n = 0
/** One of Fishball's own question cards with one question (contract shape; test data). */
function questionCard({ question = F.question + (n + 1), header, options = F.options } = {}) {
  n += 1
  const cardId = F.cardPrefix + n
  return {
    kind: ASK.kind, cardId, handle: cardId, sessionId: F.manager, askedAt: F.askedAt + n, state: ASK.state.open,
    questions: [{ id: F.questionPrefix + n, question, ...(header === undefined ? {} : { header }), options: options.map((label) => ({ label })) }],
  }
}
/** The removed target permission AskCard (no `kind`, a `source`, arguments, a reason and Allow / Reject). */
function removedCard(argumentsStatus) {
  n += 1
  const approvalId = F.removed.approvalPrefix + n
  return {
    handle: F.removed.handlePrefix + n, source: { ...F.removed.source }, approvalId, offerId: approvalId + F.removed.offerSuffix,
    sessionId: F.session, sessionTitle: F.title, question: F.question + n, arguments: F.removed.argumentsText, argumentsStatus,
    reason: F.removed.reason, choices: [...(argumentsStatus === F.removed.argumentsStatus[0] ? F.removed.choices.complete : F.removed.choices.incomplete)],
    askedAt: F.askedAt + n, state: ASK.state.open,
  }
}

/** The Fishball page with fishball-ui's card dock mounted for Fishball's own conversation. */
async function cardPage(t) {
  const sources = eventSourceClass()
  const w = createWorld({ clients: [{ id: NAMES.ui, file: exportPath(NAMES.ui, ASK.clientExport) }] })
  w.EventSource = sources.EventSource
  w.html.setAttribute(ASK.pageMark, '')
  const page = await loadPage(t, w)
  const docks = w.entries(ASK.slot)
  assert.ok(docks.length > 0, `no entry in ${ASK.slot}: fishball-ui's card dock did not register`)
  for (const [i, entry] of docks.entries()) await page.mount(ASK.mountKey + i, () => w.renderEntry(entry, { sessionId: F.manager }))
  const tree = () => docks.flatMap((_e, i) => w.shim.treeOf(ASK.mountKey + i))
  const nodes = () => findAll(tree(), () => true)
  const toggle = () => nodes().find((x) => x.props?.[ASK.pileToggle] !== undefined)
  return {
    /** One asks frame; the pile (folded on a fresh page) is unfolded so its rows are drawn open. */
    async show(cards) {
      const streams = sources.opened.filter((s) => !s.closed && new URL(s.url, w.base).pathname === SEAM_PAGE_STREAM.route)
      assert.ok(streams.length > 0, 'the page opened no page stream: ' + show(sources.opened.map((s) => s.url)))
      for (const s of streams) s.deliver({ [SEAM_PAGE_STREAM.field.topic]: SEAM_PAGE_STREAM.topic.asks, [SEAM_PAGE_STREAM.field.frame]: { managerSessionId: F.manager, cards } })
      await page.settled()
      if (String(toggle()?.props[ASK.expanded]) === 'false') { unfold(toggle()); await page.settled() }
    },
    text: () => tree().map(textOf).join(' '),
    tags: () => nodes().map((x) => x.tag),
    rows: () => nodes().filter((x) => x.props?.[ASK.row] !== undefined).map((x) => String(x.props[ASK.row])),
    buttons: () => nodes().filter((x) => x.tag === ASK.button).map((x) => textOf(x).trim()),
    /** The rows' titles as fishball-ui gives them (each row's request line carries it in `title`). */
    titles: () => nodes().map((x) => x.props?.title).filter((v) => typeof v === 'string'),
    strings: () => nodes().flatMap((x) => (x.children ?? []).filter((c) => typeof c === 'string')),
  }
}
/** A click on the pile's toggle; the dock focuses the pressed element, so it carries the focus methods. */
function unfold(node) {
  const element = { ...node, focus() {}, blur() {} }
  node.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: element, target: element })
}
const has = (buttons, label) => buttons.some((b) => label.test(b))
const answerable = (buttons) => has(buttons, ASK.label.confirm) && has(buttons, ASK.label.skip)
const noPermission = (buttons) => !has(buttons, ASK.label.allow) && !has(buttons, ASK.label.reject)
const titleOf = (text) => ASK.ownSession + ASK.titleSeparator + text
/** The elements the card markup would create: every tag named by the markup's inert tag names. */
export const markupElements = (tags) => tags.filter((tag) => ASK.markupTags.includes(tag))

export function registerAskCardCases() {
  caseTest('ASK-UI-01', 'own question', 'an own question card with a header shows "Fishball · <header>", the question, its options, and Confirm and Skip (no Allow or Reject)', async (t) => {
    const p = await cardPage(t)
    const c = questionCard({ header: F.header })
    await p.show([c])
    assert.deepEqual(p.rows(), [c.cardId])
    assert.ok(p.titles().includes(titleOf(F.header)), show(p.titles()))
    const text = p.text()
    for (const shown of [ASK.ownSession, F.header, c.questions[0].question, ...F.options]) assert.ok(text.includes(shown), `not shown: ${show(shown)}`)
    assert.ok(answerable(p.buttons()), show(p.buttons()))
    assert.ok(noPermission(p.buttons()), show(p.buttons()))
  })
  caseTest('ASK-UI-01', 'no header', 'an own question card without a header is titled by its question: "Fishball · <question>"', async (t) => {
    const p = await cardPage(t)
    const c = questionCard()
    await p.show([c])
    assert.ok(p.titles().includes(titleOf(c.questions[0].question)), show(p.titles()))
    assert.ok(answerable(p.buttons()), show(p.buttons()))
  })
  caseTest('ASK-UI-01', 'markup is text', 'markup in the question, the header and an option label is shown as plain text: the exact strings appear, and no element they name is created', async (t) => {
    const p = await cardPage(t)
    await p.show([questionCard({ question: F.markupQuestion, header: F.markupHeader, options: [F.markupOption] })])
    const strings = p.strings().join('\n')
    for (const value of [F.markupQuestion, F.markupHeader, F.markupOption]) assert.ok(strings.includes(value), value + ' in ' + strings)
    assert.deepEqual(markupElements(p.tags()), [])
  })
  for (const status of F.removed.argumentsStatus) {
    caseTest('ASK-UI-01', 'removed permission card ' + status, `a card in the removed permission shape (arguments ${status}) draws no row and no Allow or Reject, alone or beside an own question card`, async (t) => {
      const p = await cardPage(t)
      const removed = removedCard(status)
      await p.show([removed])
      assert.deepEqual(p.rows(), [], 'the removed card has a row')
      assert.ok(noPermission(p.buttons()), show(p.buttons()))
      const own = questionCard()
      await p.show([removed, own])
      assert.deepEqual(p.rows(), [own.cardId])
      assert.ok(noPermission(p.buttons()), show(p.buttons()))
      assert.equal(p.text().includes(F.removed.reason) || p.text().includes(removed.question), false, 'the removed card is drawn: ' + p.text())
    })
  }
  caseTest('ASK-UC-04', 'main 1', `${ASK.chunk} exists in fishball-ui and ships in its package.json files`, () => {
    assert.ok(fs.existsSync(fileOf(NAMES.ui, ASK.chunk)))
    const files = manifestOf(NAMES.ui).files ?? []
    assert.ok(files.some((f) => f === ASK.chunk || path.matchesGlob(ASK.chunk, f)), show(files))
  })
  caseTest('ASK-UC-04', 'main 2', `${ASK.chunk} is a flat chunk of fishball-ui's own client (id fishball-ui, chunk ${ASK.chunk}), not a row of its own; core's patch inserts no row for it`, () => {
    const loads = []
    const sandbox = vm.createContext({ [ASK.loaderGlobal]: { load: (spec) => loads.push(spec) } })
    vm.runInContext('globalThis.window = globalThis; globalThis.self = globalThis', sandbox)
    vm.runInContext(fs.readFileSync(fileOf(NAMES.ui, ASK.chunk), 'utf8'), sandbox)
    assert.equal(loads.length, 1)
    assert.equal(loads[0].id, NAMES.ui)
    assert.equal(loads[0].chunk, ASK.chunk)
    assert.equal(typeof loads[0].factory, 'function')
    assert.equal(fs.readFileSync(fileOf(NAMES.core, CORE_PATCH.file), 'utf8').includes(ASK.chunk), false)
  })
}