/**
 * UX-POLISH black-box rows for fishball-page (the lead's requirements R2–R4 of 2026-11-29); fishball-page's
 * client runs unread in ../support/nav-page.mjs, and R4's layout is measured in headless Chromium.
 *
 * Techniques:
 * - EP / BVA UXP-ANSWER-EP-01: user texts with a valid trailing question-card envelope -> shown without the
 *   blank line and envelope; texts that only contain the prefix, an invalid / non-trailing / incomplete
 *   envelope, or a user's own words -> shown unchanged (the lead's clarification: the rule sees only text);
 *   the merged send (the user, 2026-11-30, H) adds the {cards: [{cardId, answers}]} envelope (hidden, one or two
 *   cards) and its malformed forms (shown unchanged); the old {cardId, answers} rows stay for old history;
 * - ST UXP-ANSWER-ST-01: the rule is registered while the page runs and removed when it is disposed;
 * - EP UXP-ANSWER-SDK-01: the page registers its rule into DSH's real UserTextRegistry (the current DSH's
 *   dsh-client-ui-conversation bundle, with DSH's own session / collapse / trim rules) and the user bubble's
 *   evaluator, facts trimWhitespace + collapseWhitespace on and off, displays the summary alone; a control
 *   without the page's rule shows the envelope; invalid envelopes display as DSH alone displays them;
 * - DT UXP-START-DT-01: the first session lookup (GET pending; GET null with POST pending; GET / POST failed or
 *   malformed; success) × language -> starting (no Retry) / unavailable with Retry / no status;
 * - ST UXP-START-ST-01: starting -> resolved -> no status; starting -> failed -> unavailable;
 * - EP UXP-TABLE-EP-01 (rules) and BVA UXP-TABLE-BVA-01 (Chromium, 390 / 1280px): tables in a Fishball
 *   bubble scroll inside it, overflow-x auto with or without hover, and the bubble never outgrows the column.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, chromeBinary, frontendStyles, measure, stopBrowser, themeSheets } from 'fishball-test-helpers/browser'
import { NAV_PAGE, navPage } from '../support/nav-page.mjs'
import { AVATAR, PAGE_MARK } from '../support/brand.mjs'
import { NAV } from './polish-constants.mjs'
import { control, statusItems, statusText } from './nav-cases.mjs'
import { USER_TEXT_SDK, realUserText } from '../support/user-text-sdk.mjs'

const show = (v) => JSON.stringify(v)

// ------------------------------------------------------------------------------------- R2 display
const ANSWER = Object.freeze({
  prefix: 'Fishball question card answer: ',
  blank: '\n\n',
  summary: 'Answered: 测试 1 → 能看到',
  envelope: Object.freeze({ cardId: 'question-fbtest-1', answers: Object.freeze([Object.freeze({ id: 'q1', selected: Object.freeze(['能看到']) })]) }),
  /** H (the user, 2026-11-30): the merged send's envelope {cards: [{cardId, answers}]}; the old shape stays hidden for history. */
  merged: Object.freeze({ cards: Object.freeze([
    Object.freeze({ cardId: 'question-fbtest-1', answers: Object.freeze([Object.freeze({ id: 'q1', selected: Object.freeze(['能看到']) })]) }),
    Object.freeze({ cardId: 'question-fbtest-2', answers: Object.freeze([Object.freeze({ id: 'q1', selected: Object.freeze([]), custom: 'ok' })]) }),
  ]) }),
  textId: 'text',
})
const envelopeLine = (value = ANSWER.envelope) => ANSWER.prefix + (typeof value === 'string' ? value : JSON.stringify(value))

/**
 * DSH's UserText reconciliation as its contract states it (dsh-client-ui-conversation contract/user-text.ts):
 * from cursor 0, ask every rule for its nearest candidate at or after the cursor, take the earliest start
 * (registration order breaks same-start ties here; one rule is registered), fill gaps with original text,
 * advance to its end. Each candidate is checked against the contract. Display text: a Text node's
 * `display` when given, else its original substring.
 */
function displayed(rules, text) {
  const nodes = []
  let cursor = 0
  const context = { read: () => undefined }
  for (;;) {
    let winner
    for (const rule of rules) {
      const node = rule.match(text, cursor, context)
      if (node === undefined) continue
      assert.ok(Number.isInteger(node.start) && Number.isInteger(node.end) && node.start >= cursor && node.end > node.start && node.end <= text.length,
        'invalid candidate range ' + show(node) + ' from ' + cursor)
      assert.equal(node.id, ANSWER.textId, 'the envelope must be hidden by a Text candidate with display "": ' + show(node))
      assert.equal(node.data.text, text.slice(node.start, node.end), 'a Text candidate must keep its original substring')
      if (winner === undefined || node.start < winner.start) winner = node
    }
    if (winner === undefined) { nodes.push({ start: cursor, end: text.length, data: { text: text.slice(cursor) } }); break }
    if (cursor < winner.start) nodes.push({ start: cursor, end: winner.start, data: { text: text.slice(cursor, winner.start) } })
    nodes.push(winner)
    cursor = winner.end
    if (cursor >= text.length) break
  }
  return nodes.map(({ data }) => data.display ?? data.text).join('')
}
const liveRules = (page) => page.log.userTextRules.filter((entry) => !entry.disposed).map((entry) => entry.rule)

const HIDDEN = [
  ['the requirement\'s example', ANSWER.summary + ANSWER.blank + envelopeLine(), ANSWER.summary],
  ['several summary lines', 'Answered: A? → x, y\nSkipped: B?' + ANSWER.blank + envelopeLine(), 'Answered: A? → x, y\nSkipped: B?'],
  ['BVA empty answers array', ANSWER.summary + ANSWER.blank + envelopeLine({ cardId: 'c', answers: [] }), ANSWER.summary],
  ['extra envelope members', ANSWER.summary + ANSWER.blank + envelopeLine({ ...ANSWER.envelope, extra: 1 }), ANSWER.summary],
  ['merged {cards} envelope, two cards', 'Answered: 测试 1 → 能看到\nAnswered: 测试 2 → ok' + ANSWER.blank + envelopeLine(ANSWER.merged), 'Answered: 测试 1 → 能看到\nAnswered: 测试 2 → ok'],
  ['merged {cards} envelope, one card', ANSWER.summary + ANSWER.blank + envelopeLine({ cards: [ANSWER.merged.cards[0]] }), ANSWER.summary],
  ['an earlier envelope-like line stays, only the trailing one goes', 'A' + ANSWER.blank + envelopeLine() + ANSWER.blank + 'B' + ANSWER.blank + envelopeLine(),
    'A' + ANSWER.blank + envelopeLine() + ANSWER.blank + 'B'],
]
const UNCHANGED = [
  ['a user\'s own words', 'Please deploy the preview build.'],
  ['empty text', ''],
  ['the prefix in the middle of a sentence', 'I typed ' + ANSWER.prefix + 'by hand.'],
  ['the envelope not at the end', ANSWER.summary + ANSWER.blank + envelopeLine() + ' thanks'],
  ['the envelope followed by another line', ANSWER.summary + ANSWER.blank + envelopeLine() + '\nmore'],
  ['not valid JSON', ANSWER.summary + ANSWER.blank + ANSWER.prefix + '{"cardId": "c", answers: []'],
  ['a JSON array', ANSWER.summary + ANSWER.blank + envelopeLine('[1,2]')],
  ['a JSON string', ANSWER.summary + ANSWER.blank + envelopeLine('"x"')],
  ['cardId missing', ANSWER.summary + ANSWER.blank + envelopeLine({ answers: [] })],
  ['cardId not a string', ANSWER.summary + ANSWER.blank + envelopeLine({ cardId: 7, answers: [] })],
  ['answers missing', ANSWER.summary + ANSWER.blank + envelopeLine({ cardId: 'c' })],
  ['answers not an array', ANSWER.summary + ANSWER.blank + envelopeLine({ cardId: 'c', answers: {} })],
  ['BVA one newline before the prefix', ANSWER.summary + '\n' + envelopeLine()],
  ['BVA no newline before the prefix', ANSWER.summary + ' ' + envelopeLine()],
  ['the prefix with nothing after it', ANSWER.summary + ANSWER.blank + ANSWER.prefix],
  ['merged: cards not an array', ANSWER.summary + ANSWER.blank + envelopeLine({ cards: 'x' })],
  ['merged: a card whose cardId is not a string', ANSWER.summary + ANSWER.blank + envelopeLine({ cards: [{ cardId: 7, answers: [] }] })],
  ['merged: a card without answers', ANSWER.summary + ANSWER.blank + envelopeLine({ cards: [{ cardId: 'c' }] })],
  ['merged: a card that is not an object', ANSWER.summary + ANSWER.blank + envelopeLine({ cards: ['c'] })],
  ['merged envelope not at the end', ANSWER.summary + ANSWER.blank + envelopeLine(ANSWER.merged) + ' thanks'],
]

// ----------------------------------------------------------------------------------- R3 starting
const START = Object.freeze({
  word: 'starting',
  text: Object.freeze({ en: 'Starting Fishball…', zh: '正在启动 Fishball…' }),
  get: 'GET', post: 'POST',
})
const jsonResponse = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ok = () => jsonResponse({ sessionId: NAV_PAGE.manager })
const none = () => jsonResponse({ sessionId: null })
const never = () => new Promise(() => {})
/**
 * The real route's states: GET answers null until a POST has created the manager, then the manager
 * (src/session/route.js's public contract: POST ensures it, GET reads it). `post` answers the POSTs.
 */
function managerRoute(post) {
  let created = false
  return (method) => {
    if (method === START.get) return created ? ok() : none()
    const response = post()
    return Promise.resolve(response).then((r) => { if (r.ok) created = true; return r })
  }
}
/** A route whose answers a case releases: `answer(method, response)`. */
function heldRoute() {
  const waiting = new Map()
  return {
    session: (method) => new Promise((resolve) => waiting.set(method, resolve)),
    answer: (method, response) => { const resolve = waiting.get(method); assert.ok(resolve, method + ' was never requested'); resolve(response) },
    asked: (method) => waiting.has(method),
  }
}
const statusNode = (page) => page.nodes().find((n) => n.props[NAV.statusHook] !== undefined)
const shown = (page) => { const node = statusNode(page); return node ? { word: node.props[NAV.statusHook], text: statusText(node), role: node.props.role } : null }
const retryShown = (page) => control(page, NAV.retry) !== undefined

function assertStarting(page, lang, why) {
  const now = shown(page)
  assert.deepEqual(now, { word: START.word, text: START.text[lang], role: NAV.statusRole }, why + ': ' + show(now))
  assert.equal(retryShown(page), false, why + ': Retry must not be offered while starting')
  assert.equal(page.nodes().some((n) => n.props[NAV.statusHook] === 'unavailable'), false, why + ': unavailable shown during the first lookup')
}
function assertUnavailable(page, lang, why) {
  assert.deepEqual(shown(page), { word: 'unavailable', text: NAV.status.unavailable[lang], role: NAV.statusRole }, why)
  assert.deepEqual(statusItems(page), ['status', NAV.retry], why + ': Retry follows the status')
}

const START_ROWS = [
  ['GET pending', () => never(), 'starting'],
  ['GET null, POST pending', (method) => (method === START.get ? none() : never()), 'starting'],
  ['GET 503', () => jsonResponse({ code: 'MANAGER_UNAVAILABLE' }, 503), 'unavailable'],
  ['GET 500 text', () => new Response('boom', { status: 500 }), 'unavailable'],
  ['GET 200 not JSON', () => jsonResponse('not json'), 'unavailable'],
  ['GET 200 sessionId a number', () => jsonResponse({ sessionId: 7 }), 'unavailable'],
  ['GET null, POST 503', managerRoute(() => jsonResponse({ code: 'MANAGER_UNAVAILABLE' }, 503)), 'unavailable'],
  ['GET null, POST malformed', (method) => (method === START.get ? none() : jsonResponse({ sessionId: null })), 'unavailable'],
  ['GET ok', () => ok(), 'none'],
  ['GET null, POST ok', managerRoute(() => ok()), 'none'],
]

// -------------------------------------------------------------------------------------- R4 tables
const TABLE = Object.freeze({
  hooks: Object.freeze({ wide: 'md-table-wide', bubble: AVATAR.row.bubble, kind: AVATAR.row.kind }),
  columnWidth: 748,
  widths: Object.freeze([390, 1280]),
  height: 800,
  wideColumns: 16,
  plainColumns: 3,
  epsilon: 1,
})
const browserRow = (rowId, row, title, fn) => caseTest(rowId, row, title, async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  await fn(t)
})
/** DSH's markdown module classes (markdown block, table scroll wrapper, fill variant) from its page sheet. */
function markdownClasses() {
  const css = frontendStyles().sheets.join('\n')
  const scroll = /\.(_tableScroll_([\w]+)_\d+)\b/.exec(css)
  assert.ok(scroll, 'no DSH table scroll class in the page styles')
  const hash = scroll[2]
  const pick = (name) => new RegExp('\\.(_' + name + '_' + hash + '_\\d+)\\b').exec(css)?.[1]
  return { scroll: scroll[1], markdown: pick('markdown'), fill: pick('tableFill') }
}
/** A table as DSH's renderer writes it: wide (≥4 columns) gets md-table-wide and tabindex 0, else the fill variant. */
function tableHtml(cls, columns, hook) {
  const wide = columns >= 4
  const head = Array.from({ length: columns }, (_x, i) => '<th>Column heading ' + (i + 1) + '</th>').join('')
  const row = Array.from({ length: columns }, (_x, i) => '<td>cell value number ' + (i + 1) + ' of the row</td>').join('')
  return '<div class="' + cls.scroll + ' ' + (wide ? TABLE.hooks.wide : cls.fill) + '"' + (wide ? ' tabindex="0"' : '') + ' data-fbtest-table="' + hook + '"><table><thead><tr>' + head + '</tr></thead><tbody><tr>' + row + '</tr></tbody></table></div>'
}
function bubbleDocument(htmlAttrs, pageRules) {
  const cls = markdownClasses()
  const attrs = htmlAttrs.map(([n, v]) => ' ' + n + '="' + String(v).replace(/"/g, '&quot;') + '"').join('')
  const markdown = '<div class="' + cls.markdown + '"><p>Here is the comparison:</p>' + tableHtml(cls, TABLE.wideColumns, 'wide') + tableHtml(cls, TABLE.plainColumns, 'plain') + '</div>'
  const message = '<div data-fbtest-row data-chat-flow-kind="' + TABLE.hooks.kind + '" data-chat-turn="1"><div data-slot="' + AVATAR.row.node + '" style="display:contents"><div ' + TABLE.hooks.bubble + ' data-fbtest-bubble>' + markdown + '</div></div></div>'
  // DSH's conversation column: a query container holding the centred message column (ChatView's own geometry).
  const column = '<div data-conversation-scroll style="container-type:inline-size;padding:16px;box-sizing:border-box;width:100%"><div data-fbtest-column style="--dsh-chat-content-width:' + TABLE.columnWidth + 'px;max-width:var(--dsh-chat-content-width);width:100%;margin:0 auto;display:flex;flex-direction:column">' + message + '</div></div>'
  const sheets = [...frontendStyles().sheets, ...themeSheets(), ...pageRules]
  return '<!doctype html><html' + attrs + '><head><meta charset="utf-8">' + sheets.map((s) => '<style>' + s + '</style>').join('') + '</head><body style="margin:0"><div data-slot="' + AVATAR.row.conversation + '">' + column + '</div></body></html>'
}
const TABLE_PROBE = String(function probe() {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width } }
  const column = document.querySelector('[data-fbtest-column]')
  const bubble = document.querySelector('[data-fbtest-bubble]')
  const tables = Object.fromEntries([...document.querySelectorAll('[data-fbtest-table]')].map((el) => {
    const before = el.scrollLeft
    el.scrollLeft = el.scrollWidth
    const moved = el.scrollLeft - before
    el.scrollLeft = before
    return [el.dataset.fbtestTable, { overflowX: getComputedStyle(el).overflowX, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, moved, ...box(el) }]
  }))
  return {
    viewport: innerWidth, hover: matchMedia('(hover: hover)').matches,
    pageScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
    column: box(column), bubble: box(bubble), tables,
  }
})

export function registerUxPolishCases() {
  // ---- R2
  caseTest('UXP-ANSWER-ST-01', 'registered → disposed', 'fishball-page registers one DSH user-text rule while it runs and removes it when the page plugin is disposed', async (t) => {
    const page = await navPage(t)
    assert.deepEqual(page.log.errors, [])
    assert.equal(liveRules(page).length, 1, 'expected one live user-text rule: ' + show(page.log.userTextRules.map(({ disposed, rule }) => ({ id: rule?.id, disposed }))))
    const [rule] = liveRules(page)
    assert.equal(typeof rule.id, 'string')
    assert.ok(rule.id.length > 0 && rule.id !== ANSWER.textId, 'the rule id must be non-empty and not DSH\'s reserved "text"')
    assert.ok(Number.isFinite(rule.order), 'the rule order must be finite')
    await page.unmount()
    assert.equal(liveRules(page).length, 0, 'the rule must be removed when the page is disposed')
  })
  caseTest('UXP-ANSWER-ST-01', 'replaced page', 'a replacement page scope leaves exactly one live rule', async (t) => {
    const page = await navPage(t)
    await page.replace()
    assert.equal(liveRules(page).length, 1)
  })
  for (const [row, text, expected] of HIDDEN) {
    caseTest('UXP-ANSWER-EP-01', 'hidden ' + row, 'a user text ending in a blank line and a valid envelope is shown without them', async (t) => {
      const page = await navPage(t)
      assert.equal(displayed(liveRules(page), text), expected)
    })
  }
  for (const [row, text] of UNCHANGED) {
    caseTest('UXP-ANSWER-EP-01', 'unchanged ' + row, 'a user text without a valid trailing envelope is shown unchanged', async (t) => {
      const page = await navPage(t)
      assert.equal(displayed(liveRules(page), text), text)
    })
  }

  // R2 through DSH's real UserText registry and the user bubble's evaluator (the lead's review, 2026-11-29).
  /** One page whose ctx.uiConversation.userText is DSH's real registry (DSH's own rules registered). */
  const sdkPage = async (t) => {
    const sdk = realUserText()
    const page = await navPage(t, { prepare(_page, ctx) { ctx.uiConversation = { ...ctx.uiConversation, userText: sdk.registry } } })
    assert.deepEqual(page.log.errors, [])
    return { sdk, page }
  }
  const FACTS = Object.freeze({ on: Object.freeze({ trimWhitespace: true, collapseWhitespace: true }), off: Object.freeze({}) })
  caseTest('UXP-ANSWER-SDK-01', 'registry', 'the page\'s rule joins DSH\'s own rules in the real registry and leaves it when the page is disposed', async (t) => {
    const { sdk, page } = await sdkPage(t)
    const ids = () => sdk.rules().map(({ id: ruleId }) => ruleId)
    for (const own of USER_TEXT_SDK.dshRules) assert.ok(ids().includes(own), 'precondition: DSH\'s ' + own + ' rule is registered: ' + show(ids()))
    assert.equal(ids().length, USER_TEXT_SDK.dshRules.length + 1, 'the page adds exactly one rule: ' + show(ids()))
    await page.unmount()
    assert.deepEqual([...ids()].sort(), [...USER_TEXT_SDK.dshRules].sort(), 'only DSH\'s own rules remain after dispose')
  })
  for (const [row, facts] of Object.entries(FACTS)) {
    caseTest('UXP-ANSWER-SDK-01', 'summary, whitespace facts ' + row, 'DSH\'s user-bubble evaluator (trimWhitespace + collapseWhitespace ' + row + ') displays "summary\\n\\nFishball question card answer: {…}" as the summary', async (t) => {
      const { sdk } = await sdkPage(t)
      const text = ANSWER.summary + ANSWER.blank + envelopeLine()
      assert.equal(sdk.display(text, facts), ANSWER.summary)
    })
  }
  caseTest('UXP-ANSWER-SDK-01', 'merged envelope', 'DSH\'s user-bubble evaluator displays "summary\\n\\nFishball question card answer: {cards: […]}" as the summary (H, 2026-11-30)', async (t) => {
    const { sdk } = await sdkPage(t)
    assert.equal(sdk.display(ANSWER.summary + ANSWER.blank + envelopeLine(ANSWER.merged), FACTS.on), ANSWER.summary)
  })
  caseTest('UXP-ANSWER-SDK-01', 'control', 'control: the same message in DSH without the page\'s rule shows the envelope (so the row above measures the page)', async () => {
    const sdk = realUserText()
    const text = ANSWER.summary + ANSWER.blank + envelopeLine()
    assert.ok(sdk.display(text, FACTS.on).includes(ANSWER.prefix), 'DSH alone hides the envelope')
  })
  for (const [row, text] of UNCHANGED.filter(([name]) => ['a user\'s own words', 'the envelope not at the end', 'not valid JSON', 'cardId missing', 'answers not an array'].includes(name))) {
    caseTest('UXP-ANSWER-SDK-01', 'unchanged ' + row, 'with the page\'s rule, DSH displays a text without a valid trailing envelope exactly as DSH alone does', async (t) => {
      const { sdk } = await sdkPage(t)
      const plain = realUserText()
      for (const facts of Object.values(FACTS)) assert.equal(sdk.display(text, facts), plain.display(text, facts), show(facts))
    })
  }

  // ---- R3
  for (const [row, session, expected] of START_ROWS) {
    for (const lang of NAV_PAGE.langs) {
      caseTest('UXP-START-DT-01', row + ' ' + lang, '(' + lang + ') the first session lookup ' + row + ' → ' + expected, async (t) => {
        const page = await navPage(t, { lang, session })
        assert.deepEqual(page.log.errors, [])
        if (expected === START.word) assertStarting(page, lang, row)
        else if (expected === 'unavailable') assertUnavailable(page, lang, row)
        else assert.deepEqual(statusItems(page), [], row + ': no status after a successful lookup, got ' + show(shown(page)))
      })
    }
  }
  caseTest('UXP-START-ST-01', 'starting → ready', 'GET pending: starting → GET null: still starting while POST is pending → POST answers the manager: no status, the manager opens', async (t) => {
    const route = heldRoute()
    const page = await navPage(t, { session: route.session })
    assertStarting(page, 'en', 'GET pending')
    route.answer(START.get, none())
    await page.settle()
    assert.ok(route.asked(START.post), 'a null GET must be followed by POST')
    assertStarting(page, 'en', 'POST pending')
    route.answer(START.post, ok())
    await page.settle()
    assert.deepEqual(statusItems(page), [], 'no status once the lookup answered')
    assert.ok(page.log.opens.includes(NAV_PAGE.manager), 'the manager session is opened')
  })
  caseTest('UXP-START-ST-01', 'starting → unavailable → retry', 'starting → POST 503: unavailable with Retry → Retry looks the session up again', async (t) => {
    let fail = true
    const page = await navPage(t, { session: managerRoute(() => (fail ? jsonResponse({ code: 'MANAGER_UNAVAILABLE' }, 503) : ok())) })
    assertUnavailable(page, 'en', 'after the failed first lookup')
    fail = false
    const before = page.log.sessionRequests.length
    await page.press(control(page, NAV.retry))
    assert.ok(page.log.sessionRequests.length > before, 'Retry must look the session up again')
    assert.deepEqual(statusItems(page), [], 'no status after a successful Retry')
  })
  caseTest('UXP-START-ST-01', 'ready → failed selection', 'a successful lookup whose session selection later fails still shows unavailable with Retry', async (t) => {
    const page = await navPage(t, { openFails: Number.MAX_SAFE_INTEGER })
    assertUnavailable(page, 'en', 'selection failed')
  })

  // ---- R4
  after(stopBrowser)
  caseTest('UXP-TABLE-EP-01', 'rules', 'fishball-page mounts a rule, scoped to its own page, giving md-table-wide overflow-x: auto without :hover', async (t) => {
    const rules = (await navPage(t)).styles().join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    const blocks = [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }))
    // Scope: the Fishball page mark or the bubble hook (a page-wide rule reaches the bubble too).
    const hit = blocks.filter(({ selector, body }) => selector.includes(TABLE.hooks.wide) && (selector.includes(PAGE_MARK) || selector.includes(TABLE.hooks.bubble) || selector.includes(TABLE.hooks.kind)) && /overflow-x\s*:\s*auto/.test(body))
    assert.ok(hit.length > 0, 'no Fishball-page rule giving md-table-wide overflow-x: auto')
    assert.ok(hit.some(({ selector }) => !/:hover/.test(selector)), 'the overflow-x: auto rule must not depend on :hover: ' + show(hit.map(({ selector }) => selector)))
  })
  browserRow('UXP-TABLE-BVA-01', 'control', 'control: without fishball-page\'s rules DSH hides the wide table\'s scrollbar until hover (overflow-x is not auto), so the rows above measure the page\'s change', async () => {
    const r = await measure(bubbleDocument([[PAGE_MARK, '']], []), TABLE_PROBE, null, { width: TABLE.widths[1], height: TABLE.height })
    assert.equal(r.hover, true, 'precondition: the browser reports hover available')
    assert.notEqual(r.tables.wide.overflowX, 'auto', 'DSH alone already scrolls the wide table: ' + show(r.tables.wide))
  })
  for (const width of TABLE.widths) {
    browserRow('UXP-TABLE-BVA-01', width + 'px', width + 'px: a wide and a plain table in a Fishball bubble scroll horizontally inside it (overflow-x auto, also with hover available, unhovered); the bubble stays within the column; no page overflow', async (t) => {
      const names = new Set()
      const page = await navPage(t, { width, prepare(sandbox) {
        const html = sandbox.document.documentElement
        for (const method of ['setAttribute', 'toggleAttribute']) { const own = html[method].bind(html); html[method] = (name, ...rest) => { names.add(name); return own(name, ...rest) } }
      } })
      const attrs = [...names].filter((n) => page.html.hasAttribute(n)).map((n) => [n, page.html.getAttribute(n)])
      assert.ok(attrs.some(([n]) => n === PAGE_MARK), 'the page must mark <html> as the Fishball page: ' + show(attrs))
      const r = await measure(bubbleDocument(attrs, page.styles()), TABLE_PROBE, null, { width, height: TABLE.height })
      const e = TABLE.epsilon
      assert.ok(r.bubble.width <= r.column.width + e && r.bubble.right <= r.column.right + e, 'the bubble is wider than the conversation column: ' + show({ bubble: r.bubble, column: r.column }))
      assert.ok(r.pageScrollWidth <= r.viewport + e && r.bodyScrollWidth <= r.viewport + e, 'page-level horizontal overflow: ' + show(r))
      for (const which of ['wide', 'plain']) {
        const table = r.tables[which]
        assert.equal(table.overflowX, 'auto', which + ' table wrapper overflow-x (hover available: ' + r.hover + '): ' + show(table))
        assert.ok(table.right <= r.bubble.right + e && table.left >= r.bubble.left - e, which + ' table wrapper leaves the bubble: ' + show({ table, bubble: r.bubble }))
      }
      const wide = r.tables.wide
      assert.ok(wide.scrollWidth > wide.clientWidth, 'precondition: the wide table overflows its wrapper: ' + show(wide))
      assert.ok(wide.moved > 0, 'the wide table does not scroll horizontally inside the bubble: ' + show(wide))
    })
  }
}
