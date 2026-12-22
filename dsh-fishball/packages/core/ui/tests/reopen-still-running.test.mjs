/**
 * B-R4 (review of f08cff6b0, 2026-12-23), the first message in a closed task's view: a reopen the board refuses because the
 * task's session has not ended what it was doing before the close (reason task-reopen-still-running) says so, in English and
 * Chinese, and to try again later; any other failure keeps its own text. The draft is kept either way. Written from that rule
 * over the page's component harness (./support/nav-page.mjs), with DSH's composer as a stand-in card that sends by Enter.
 * Techniques: decision table (language x answer).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'

const DOCK = 'conversation.input.dock'
const ROUTE = '/api/fishball-taskboard/reopen-message'
const TASK = Object.freeze({ taskId: 't_fbtest_closed', sessionId: NAV_PAGE.other, closed: true, version: 3, status: 'done' })
const DRAFT = 'fbtest please go on'
const refusal = (reason) => ({ status: 503, body: { ok: false, code: 'TASK_REOPEN_FAILED', sessionId: TASK.sessionId, ...(reason === undefined ? {} : { reason }) } })
const STILL = 'task-reopen-still-running'

/** A closed task's view whose first message was sent and answered with answer: the alert's text, the posts, the draft. */
async function sent(t, lang, answer) {
  const posts = []
  const input = { draft: DRAFT, phase: 'plain', attachmentIds: [] }
  let view
  const listeners = new Map()
  class Element {}
  const editor = Object.assign(new Element(), { closest: () => editor, getAttribute: () => null, hasAttribute: () => false })
  const card = {
    querySelector: (selector) => (selector === '[data-composer-input]' ? editor : null), contains: () => true, lastElementChild: null,
    addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: (type) => listeners.delete(type),
  }
  const page = await navPage(t, {
    lang,
    owner: { [DOCK]: { sessionId: TASK.sessionId, inputActions: { setDraft: (text) => { input.draft = text } }, useInput: (pick) => pick(input) } },
    element: (_at, tag) => (tag === 'span' ? { tagName: 'SPAN', parentElement: { querySelector: () => card, parentElement: null }, contains: () => false, querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0 }), focus() {}, blur() {}, addEventListener() {}, removeEventListener() {} } : undefined),
    prepare(sandbox, ctx) {
      sandbox.sandbox.Element = Element
      ctx.provide = (name, service) => { if (name === 'fishballPageView') view = service; return () => {} }
      const own = sandbox.sandbox.fetch
      sandbox.sandbox.fetch = async (url, init) => {
        if (new URL(String(url), NAV_PAGE.baseURI).pathname !== ROUTE) return own(url, init)
        posts.push(JSON.parse(init.body))
        return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
      }
    },
  })
  assert.equal(await view.openTask(TASK), true, 'precondition: the closed task\'s view is open')
  await page.settle()
  assert.ok(listeners.has('keydown'), 'precondition: the page watches the composer')
  listeners.get('keydown')({ type: 'keydown', key: 'Enter', target: editor, preventDefault() {}, stopPropagation() {} })
  await page.settle()
  assert.deepEqual(page.log.errors, [])
  const alerts = findAll(page.nodes(), (node) => node.props?.role === 'alert' && node.props['data-fishball-reopen-error'] !== undefined)
  return { alerts: [...new Set(alerts.map((node) => textOf(node)))], posts, draft: input.draft }
}
/** What each language must say: the earlier work has not ended; try again later. */
const SAYS = Object.freeze({ en: [/\bnot (?:yet )?(?:ended|finished)\b/i, /\bagain\b/i], zh: [/没有?结束|未结束/, /再试/] })

for (const lang of NAV_PAGE.langs) {
  test('BR4c (' + lang + ') the first message to a closed task refused as still running says its earlier work has not ended and to try again later; other reasons keep their text; the draft stays', async (t) => {
    const still = await sent(t, lang, refusal(STILL))
    assert.deepEqual([still.posts.length, still.posts[0].taskId, still.draft], [1, TASK.taskId, DRAFT])
    assert.equal(still.alerts.length, 1, JSON.stringify(still.alerts))
    for (const words of SAYS[lang]) assert.match(still.alerts[0], words)
    const others = []
    for (const reason of ['task-reopen-resume-failed', undefined]) others.push(...(await sent(t, lang, refusal(reason))).alerts)
    assert.deepEqual(new Set(others).size, 1, JSON.stringify(others))
    assert.notEqual(others[0], still.alerts[0])
    assert.doesNotMatch(others[0], SAYS[lang][0])
  })
}
