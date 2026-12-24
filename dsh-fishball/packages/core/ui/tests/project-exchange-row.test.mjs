// The row of a question between two Projects (owner, 2026-12-24), written by the test subagent from the requirements only: one
// collapsed row in each conversation, whose opening fetches the question and its answer.
// Level: component. The real fishball-page client in support/nav-page.mjs; its registered Definitions make the chat node and
// its registered chat renderer draws it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byAttr, textOf } from 'fishball-test-helpers/react-shim'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'

const ROUTE = '/api/fishball-taskboard/project-exchange'
const EXCHANGE = Object.freeze({ id: 'px_fbtest', from: { id: 'p_fbtest', name: 'Harbour' }, to: { id: 'p_default', name: 'Default Project' } })
const WORDS = Object.freeze({ question: 'fbtest which region is it?', answer: 'fbtest the southern one.' })
const TITLE = Object.freeze({ en: 'Harbour asked Fishball', zh: 'Harbour询问了Fishball' })
const text = (value) => ({ type: 'text', text: value })
const ENTRY = Object.freeze({
  asking: { type: 'tool/result', seq: 7, time: 7, surfaceOp: 'append', data: {
    turn: 1, step: 1, meta: { fishballExchange: EXCHANGE },
    message: { id: 'fbtest-result', role: 'tool', toolCallId: 'call-1', source: { callId: 'call-1' }, isError: false, content: [text('{}')] },
  } },
  asked: { type: 'user/message', seq: 7, time: 7, surfaceOp: 'append', data: {
    id: 'fbtest-wake', role: 'user', content: [text('fbtest model-only words')],
    source: { kind: 'fishball-wake', version: 1, items: [{ seq: 1, origin: 'board', class: 'waking', source: 'fishball-taskboard', key: 'k', legacy: false, blocks: [0, 1], ref: { fishballExchange: EXCHANGE } }] },
  } },
})

/** The page with its chat renderers and the exchange route; `asks` lists the route's requests. */
async function exchangePage(t, lang) {
  const renderers = new Map()
  const asks = []
  const page = await navPage(t, { lang, prepare({ sandbox }, ctx) {
    const { register } = ctx.slots
    ctx.slots.register = (options, Component) => { if (options.name === NAV_PAGE.slot.chatNode) renderers.set(options.key, Component); return register(options, Component) }
    const { fetch } = sandbox
    sandbox.fetch = async (input, init) => {
      const url = new URL(String(input?.url ?? input), NAV_PAGE.baseURI)
      if (url.pathname !== ROUTE) return fetch(input, init)
      asks.push(url.searchParams.get('id'))
      return Response.json({ ok: true, exchange: { ...EXCHANGE, ...WORDS, askedAt: 1, answeredAt: 2 } })
    }
  } })
  assert.deepEqual(page.log.errors, [])
  return { page, renderers, asks }
}
/** The one visible chat node the page's Definitions make of `event`. */
function nodeOf(page, event) {
  const nodes = page.log.conversationDefinitions.flatMap(({ definition }) => {
    const match = definition.match?.[event.type]?.(event)
    if (match?.role !== 'start') return []
    const start = { event, location: {} }
    const node = definition.buildViewNode({ key: match.id, id: match.id, start, state: definition.start({}, start) })
    return node ? [node] : []
  })
  assert.equal(nodes.length, 1, JSON.stringify(nodes))
  return nodes[0]
}

for (const [side, event] of Object.entries(ENTRY)) for (const lang of NAV_PAGE.langs) {
  test('EXCHANGE-ROW-ST the ' + side + ' conversation (' + lang + ') shows one collapsed row, who asked whom; opened, it fetches and shows the question and the answer', async (t) => {
    const { page, renderers, asks } = await exchangePage(t, lang)
    const node = nodeOf(page, event)
    const { React } = page.shim
    page.shim.mount(side, () => React.createElement(renderers.get(node.kind), { node, t: (key) => key }))
    await page.settle()
    const rows = () => byAttr(page.shim.treeOf(side), 'data-primitive', 'DisclosureRow')
    const [row, ...others] = rows()
    assert.deepEqual([others.length, row.props.title, row.props.open, asks], [0, TITLE[lang], false, []])
    row.props.onToggle()
    await page.settle()
    const [opened] = rows()
    assert.deepEqual([opened.props.open, asks], [true, [EXCHANGE.id]])
    for (const words of Object.values(WORDS)) assert.ok(textOf(opened).includes(words), textOf(opened))
  })
}
