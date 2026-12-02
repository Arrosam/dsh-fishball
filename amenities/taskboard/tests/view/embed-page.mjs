// Script the public embedded Task Board frame without a browser.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createDom } from 'fishball-test-helpers/fake-dom'
import { settle } from 'fishball-test-helpers/scripted-page'

const FRAME = Object.freeze({
  parentOrigin: 'https://connector.example.test', nonce: 'fbtest-frame-nonce', ticket: 'fbtest-ticket',
  root: 'task-board', page: 'https://fishball.example.test/api/fishball-board-embed/page',
  ready: 'fishball-board:ready', admit: 'fishball-board:admit', admitted: 'fishball-board:admitted',
})
export async function embedBoard(tasks) {
  const dom = createDom()
  const append = dom.Element.prototype.append
  // The shared fake DOM models element children; the frame also appends literal text nodes.
  dom.Element.prototype.append = function (...children) {
    append.call(this, ...children.map((child) => typeof child === 'string'
      ? Object.assign(dom.createElement('#text'), { textContent: child }) : child))
  }
  Object.defineProperties(dom.Element.prototype, {
    textContent: {
      get() { return this.literalText + this.children.map((child) => child.textContent).join('') },
      set(value) { this.replaceChildren(); this.literalText = value },
    },
    firstChild: { get() { return this.children[0] ?? null } },
    nextSibling: { get() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null } },
  })
  const root = dom.createElement('main')
  root.id = FRAME.root
  dom.body.append(root)
  Object.assign(dom.html.dataset, { parentOrigin: FRAME.parentOrigin, nonce: FRAME.nonce })
  const packets = []
  const calls = []
  const listeners = new Map()
  const parent = { postMessage: (message, origin) => packets.push([message.type, origin]) }
  const script = await readFile(new URL('../../assets/board-embed/board.js', import.meta.url), 'utf8')
  runInNewContext(script, {
    window: { parent, addEventListener: (type, handler) => listeners.set(type, handler), removeEventListener: (type) => listeners.delete(type) },
    document: { documentElement: dom.html, getElementById: (id) => dom.html.querySelector('#' + id), createElement: dom.createElement },
    location: { href: FRAME.page }, URL, AbortController, AbortSignal,
    setTimeout: () => undefined, clearTimeout() {}, // Only the initial admitted frame read is under test.
    fetch: async (url, options) => {
      const body = JSON.parse(options.body)
      calls.push(body)
      if (url.pathname.endsWith('/redeem')) return Response.json({ ok: true, token: 'fbtest-bearer' })
      assert.equal(body.method, 'view', 'loading the frame must not write')
      return Response.json({ ok: true, timeZone: 'UTC', tasks })
    },
  })
  await listeners.get('message')({ source: parent, origin: FRAME.parentOrigin, data: { type: FRAME.admit, nonce: FRAME.nonce, ticket: FRAME.ticket } })
  await settle()
  assert.deepEqual(packets, [[FRAME.ready, FRAME.parentOrigin], [FRAME.admitted, FRAME.parentOrigin]])
  assert.deepEqual(calls.at(-1), { method: 'view' })
  return root
}

export const embedText = (node) => node.textContent.trim()
