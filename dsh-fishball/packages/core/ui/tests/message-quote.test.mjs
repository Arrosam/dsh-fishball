import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'

const Q = Object.freeze({
  kind: 'fishball-message',
  bubble: 'data-fishball-message',
  quoteBar: 'data-fishball-quote',
  quoteExpanded: 'data-quote-expanded',
  quoteHighlight: 'fishball-quote-highlight',
  highlightMs: 1600,
  text: '**Build is green.**',
  quote: 'Is the build green yet?',
  quoteId: 'msg-owner-100',
  otherQuote: 'Second sentence from earlier.',
})

async function pageHarness(t) {
  let rawPage
  const page = await navPage(t, {
    prepare: (sandboxPage) => { rawPage = sandboxPage },
    session: () => Response.json({ sessionId: NAV_PAGE.manager, directReply: { version: 1, sessionId: NAV_PAGE.manager, afterSeq: 20, lastLegacyTurn: 0 } }),
    primitives: { MarkdownText: ({ text }) => text },
  })
  assert.deepEqual(page.log.errors, [], 'the real page mounts cleanly')
  const document = rawPage.document
  const definition = page.log.conversationDefinitions.find(({ kind }) => kind === Q.kind)?.definition
  assert.ok(definition)
  let Component
  const originalMount = page.shim.mount.bind(page.shim)
  page.shim.mount = (key, build) => {
    if (key === NAV_PAGE.slot.chatNode) {
      const first = build()[0]
      if (first?.type) Component = first.type
    }
    return originalMount(key, build)
  }
  const renderOnce = (node) => page.renderChatNodes([node], NAV_PAGE.manager)
  const mountView = (node) => {
    renderOnce(node)
    assert.ok(Component, 'ManagerMessage was rendered through the slot')
    page.shim.mount('quote-case', () => page.shim.React.createElement(Component, { node, t: (key) => key, viewedSessionId: NAV_PAGE.manager }))
    return page.shim.treeOf('quote-case')
  }
  return { page, document, definition, renderOnce, mountView }
}

function settledNode(definition, { text = Q.text, quoteMeta, seq = 12 } = {}) {
  const event = {
    type: 'tool/result', seq,
    surfaceOp: 'append',
    data: { turn: 4, message: { isError: false }, meta: { fishballMessage: text, ...(quoteMeta !== undefined ? { fishballMessageQuote: quoteMeta } : {}) } },
  }
  const matched = definition.match['tool/result'](event)
  assert.ok(matched)
  const state = definition.start({}, { ...matched, event })
  const node = definition.buildViewNode({ key: matched.id, id: matched.id, state, start: { event, location: undefined }, current: new Map() })
  assert.ok(node)
  return node
}

const quoteBarsOf = (tree) => findAll(tree, (n) => n.props && Object.hasOwn(n.props, Q.quoteBar))
const bubblesOf = (tree) => findAll(tree, (n) => n.props && Object.hasOwn(n.props, Q.bubble))

test('quote bubble projection and render: settled quote meta reaches node.data and draws above the body', async (t) => {
  const { page, definition, renderOnce } = await pageHarness(t)
  const full = settledNode(definition, { quoteMeta: { quote: Q.quote, quoteMessageId: Q.quoteId } })
  assert.equal(full.data.quote, Q.quote)
  assert.equal(full.data.quoteMessageId, Q.quoteId)

  const tree = renderOnce(full)
  const bubbles = bubblesOf(tree)
  assert.equal(bubbles.length, 1)
  assert.equal(bubbles[0].children.length, 2, 'bubble holds the quote bar then the Markdown body')
  const bars = quoteBarsOf(tree)
  assert.equal(bars.length, 1)
  assert.equal(bars[0].tag, 'button')
  assert.equal(textOf(bars[0]), Q.quote)
  assert.equal(bubbles[0].children[0], bars[0], 'the quote bar renders above the body')
  assert.equal(textOf(bubbles[0].children[1]), Q.text)
  assert.equal(textOf(bubbles[0]), Q.quote + Q.text)

  const quoteOnly = settledNode(definition, { quoteMeta: { quote: Q.quote }, seq: 13 })
  assert.equal(quoteOnly.data.quote, Q.quote)
  assert.equal(quoteOnly.data.quoteMessageId, undefined)
  const onlyTree = renderOnce(quoteOnly)
  assert.equal(textOf(quoteBarsOf(onlyTree)[0]), Q.quote)
})

test('quote bubble compatibility: legacy arguments carry quote and missing/blank quote meta draw no bar', async (t) => {
  const { definition, renderOnce } = await pageHarness(t)
  const plain = settledNode(definition, { seq: 14 })
  assert.equal(plain.data.quote, undefined)
  const plainTree = renderOnce(plain)
  assert.equal(quoteBarsOf(plainTree).length, 0)
  assert.equal(textOf(bubblesOf(plainTree)[0]), Q.text)

  for (const bad of [null, 'text', {}, { quote: '   ' }, { quote: 7 }]) {
    const node = settledNode(definition, { quoteMeta: bad, seq: 15 })
    assert.equal(node.data.quote, undefined)
    assert.equal(quoteBarsOf(renderOnce(node)).length, 0, 'malformed or blank quote meta never draws an empty bar')
  }

  const args = { message: Q.text, quote: Q.otherQuote, quoteMessageId: Q.quoteId }
  const callEvent = { type: 'tool/call', seq: 16, data: { turn: 1, name: 'message_user', callId: 'c1', arguments: JSON.stringify(args) } }
  const matched = definition.match['tool/call'](callEvent)
  const state = definition.start({}, { ...matched, event: callEvent, location: { turn: { turn: 1 } } })
  const legacyNode = definition.buildViewNode({ key: matched.id, id: matched.id, state, start: { event: callEvent, location: undefined }, current: new Map() })
  assert.equal(legacyNode.data.quote, Q.otherQuote)
  assert.equal(legacyNode.data.quoteMessageId, Q.quoteId)
  assert.equal(textOf(quoteBarsOf(renderOnce(legacyNode))[0]), Q.otherQuote)
})

test('quote click: finds [data-message-id], smooth-scrolls and flashes a temporary highlight class', async (t) => {
  const { page, document, definition, mountView } = await pageHarness(t)
  const node = settledNode(definition, { quoteMeta: { quote: Q.quote, quoteMessageId: Q.quoteId } })
  const tree = mountView(node)
  const bar = quoteBarsOf(tree)[0]
  t.mock.timers.enable({ apis: ['setTimeout'] })

  const classes = new Set()
  const scrolled = []
  const target = {
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) },
    scrollIntoView: (options) => scrolled.push(options),
  }
  const seenSelectors = []
  document.querySelector = (selector) => { seenSelectors.push(selector); return selector === `[data-message-id="${Q.quoteId}"]` ? target : null }
  document.getElementById = () => null

  bar.props.onClick({ preventDefault() {}, stopPropagation() {} })
  assert.deepEqual(seenSelectors[0], `[data-message-id="${Q.quoteId}"]`)
  assert.equal(scrolled.length, 1)
  assert.equal(scrolled[0].behavior, 'smooth')
  assert.equal(scrolled[0].block, 'center')
  assert.equal(classes.has(Q.quoteHighlight), true, 'highlight class is added on click')
  t.mock.timers.tick(Q.highlightMs + 50)
  assert.equal(classes.has(Q.quoteHighlight), false, 'highlight class is removed after its timeout')
  assert.equal('data-quote-expanded' in bar.props, false)
  assert.equal(page.log.errors.length, 0)
})

test('quote click: falls back to id lookup, expands full quote when target is missing or lookup throws, never throws', async (t) => {
  const { page, document, definition, mountView } = await pageHarness(t)
  const node = settledNode(definition, { quoteMeta: { quote: Q.quote, quoteMessageId: Q.quoteId } })
  mountView(node)
  const findBar = () => quoteBarsOf(page.shim.treeOf('quote-case'))[0]

  const idClasses = new Set()
  const idTarget = {
    classList: { add: (name) => idClasses.add(name), remove: (name) => idClasses.delete(name) },
    scrollIntoView: () => {},
  }
  document.querySelector = () => null
  document.getElementById = (id) => id === Q.quoteId ? idTarget : null
  findBar().props.onClick({ preventDefault() {}, stopPropagation() {} })
  assert.equal(idClasses.has(Q.quoteHighlight), true, 'getElementById fallback still jumps and highlights')

  document.getElementById = () => null
  await page.settle()
  findBar().props.onClick({ preventDefault() {}, stopPropagation() {} })
  await page.settle()
  assert.ok(Object.hasOwn(findBar().props, Q.quoteExpanded), 'missing target expands the quote strip')

  findBar().props.onClick({ preventDefault() {}, stopPropagation() {} })
  await page.settle()
  assert.equal(Object.hasOwn(findBar().props, Q.quoteExpanded), false, 'clicking again collapses it back')

  document.querySelector = () => { throw new Error('selector rejected') }
  document.getElementById = () => { throw new Error('id lookup failed') }
  findBar().props.onClick({ preventDefault() {}, stopPropagation() {} })
  await page.settle()
  assert.ok(Object.hasOwn(findBar().props, Q.quoteExpanded), 'even throwing DOM lookups safely unfold the quote')
  assert.deepEqual(page.log.errors, [])

  const styles = page.styles().join('\n')
  assert.ok(styles.includes(Q.quoteBar), 'quote strip styles were injected in mountStyles')
  assert.ok(styles.includes(Q.quoteHighlight), 'quote highlight styles were injected in mountStyles')
})
