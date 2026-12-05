import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, chromeBinary, launchChromium } from 'fishball-test-helpers/browser'
import { DshTab } from './support/page.mjs'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { FIXTURE } from './fixtures/selection-quote-host.mjs'
import { QuoteHostHelper } from './support/quote-host.mjs'

const id = 'SELECTION-QUOTE'
const HOST = Object.freeze({
  launchUrl: /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/,
  bootMs: 45000, interactionMs: 5000, caseMs: 180000, requests: 'requests',
  redact: Object.freeze({ with: 'DSH Web started' }),
})
const UI = Object.freeze({
  page: 'html[data-fishball-page]',
  message: '[data-chat-flow-kind="fishball-message"]',
  assistant: '[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]',
  turnToggle: 'button[data-turn-process]:not([disabled])',
  editor: '[data-composer-seat] [contenteditable="true"]',
  quote: 'button[aria-label="Quote text"]',
  attachment: '[data-composer-quote]',
  remove: 'button[aria-label="Remove quote"]',
  send: 'button[aria-label="Send message"]',
})
const TEXT = Object.freeze({
  draft: 'Draft stays intact', assistant: '雪', first: 'keep Ωmega', second: 'second line',
})
const excerpt = TEXT.first + '\n' + TEXT.second
const unavailable = !chromeBinary() && BROWSER.skipNoChrome

/** The first visible match of `selector`: its centre and whether it is the topmost element there. */
const AIM_VISIBLE = String(function aim(selector) {
  const element = [...document.querySelectorAll(selector)].find(element => element.checkVisibility({ visibilityProperty: true }))
  if (!element) return { missing: 'no visible ' + selector }
  const box = element.getBoundingClientRect()
  const x = box.left + box.width / 2, y = box.top + box.height / 2
  return { x, y, onTarget: element.contains(document.elementFromPoint(x, y)), cover: null }
})

async function openFishball(t) {
  const host = new QuoteHostHelper(t, new URL('./fixtures/selection-quote-host.mjs', import.meta.url),
    { ...process.env, FBTEST_DSH_RUNTIME: DSH_RUNTIME, DSH_TELEMETRY_DISABLED: '1' }, { ...HOST.redact, pattern: HOST.launchUrl })
  const until = (read, what, budget = FIXTURE.waitMs) => host.until(read, what, budget)
  // The fixture reports its session once DSH Web has printed its launch URL and the transcript is seeded.
  const { sessionId } = await host.request(undefined, HOST.bootMs)
  const [, launchUrl] = await until(() => HOST.launchUrl.exec(host.output()), 'DSH Web')
  const url = new URL(launchUrl)
  url.searchParams.set('lang', 'en')
  const { devtools, stop } = await launchChromium()
  t.after(stop)
  const tab = await DshTab.open(devtools, url.href)
  t.after(() => tab.close())
  const page = (fn, ...args) => tab.call(fn, ...args)
  const visible = selector => page(selector => [...document.querySelectorAll(selector)].some(element => element.checkVisibility({ visibilityProperty: true })), selector)
  const waitFor = (selector, ms) => until(() => visible(selector), selector, ms)
  await waitFor(UI.page)
  try {
    await waitFor(UI.editor)
    await waitFor(UI.message)
  } catch (error) {
    t.diagnostic(JSON.stringify(await page(() => ({ text: document.body.innerText.slice(0, 800), hiddenText: document.body.textContent.slice(-1500), htmlAttributes: document.documentElement.getAttributeNames(), editors: [...document.querySelectorAll('[contenteditable]')].map(el => el.outerHTML.slice(0, 350)), session: location.hash }))))
    t.diagnostic(JSON.stringify(tab.errors))
    throw error
  }
  return {
    page, waitFor, visible, until,
    /** One trusted click on the first visible match, which must be the topmost element at its centre. */
    async click(selector) {
      assert.equal(await tab.clickAimed(AIM_VISIBLE, [selector], 1), true, 'Control is not clickable: ' + selector)
    },
    type: text => tab.send('Input.insertText', { text }),
    async requestWith(text) {
      return until(async (remainingMs) => {
        const requests = await host.request(HOST.requests, remainingMs)
        return requests.find(request => request.sessionId === sessionId && request.last.some(message => message.role === 'user' && message.text.includes(text)))
          ?.last.findLast(message => message.role === 'user')?.text
      }, 'the Fishball model to receive the draft')
    },
  }
}

/** Set a real browser Range over visible fixture text; do not call the quote plugin or editor API. */
async function select(tab, selector, start, end = start, { collapsed = false } = {}) {
  const rangeText = await tab.page(async (selector, start, end, collapsed) => {
    const row = [...document.querySelectorAll(selector)].find(el => el.checkVisibility() && el.textContent.includes(start))
    if (!row) throw new Error('Selection source is not visible: ' + selector + ' / ' + start)
    row.scrollIntoView({ block: 'center', behavior: 'instant' })
    const nodes = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    const point = (text, after) => {
      nodes.currentNode = row
      for (let node; (node = nodes.nextNode());) {
        const offset = node.data.indexOf(text)
        if (offset >= 0 && node.parentElement.checkVisibility()) return [node, offset + (after ? text.length : 0)]
      }
      throw new Error('No visible text node contains ' + text)
    }
    const range = document.createRange()
    range.setStart(...point(start, false))
    range.setEnd(...point(end, !collapsed))
    const selection = document.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    // Let Chromium deliver selectionchange and let React lay out the interaction before observing absence.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return selection.toString()
  }, selector, start, end, collapsed)
  if (collapsed) assert.equal(rangeText, '')
  else { assert.ok(rangeText.startsWith(start), rangeText); assert.ok(rangeText.endsWith(end), rangeText) }
}

const draftState = tab => tab.page(({ editor, attachment, quote }) => {
  const input = document.querySelector(editor)
  const quoteNodes = [...input.querySelectorAll(attachment)]
  const plain = input.cloneNode(true)
  plain.querySelectorAll(attachment).forEach(node => node.remove())
  return {
    draft: plain.textContent.trim(),
    text: quoteNodes.map(node => node.querySelector('[title]')?.getAttribute('title') ?? node.textContent),
    quoteVisible: [...document.querySelectorAll(quote)].some(el => el.checkVisibility({ visibilityProperty: true })),
  }
}, UI)

async function enterDraft(tab) {
  await tab.click(UI.editor)
  await tab.type(TEXT.draft)
  await tab.until(async () => (await draftState(tab)).draft === TEXT.draft, 'the draft to appear')
}

async function attach(tab, source, first, last, expected) {
  await select(tab, source, first, last)
  await tab.waitFor(UI.quote, HOST.interactionMs)
  await tab.click(UI.quote)
  await tab.waitFor(UI.attachment)
  await tab.waitFor(UI.remove)
  assert.deepEqual(await draftState(tab), { draft: TEXT.draft, text: [expected], quoteVisible: false })
}

caseTest(id, '', 'selection-to-quote in the Fishball conversation', { skip: unavailable, timeout: HOST.caseMs }, async t => {
  const tab = await openFishball(t)
  await enterDraft(tab)

  await t.test('outside the transcript or at zero selection length: no Quote text action', async () => {
    await select(tab, UI.editor, TEXT.draft)
    assert.equal(await tab.visible(UI.quote), false, 'composer text is outside the transcript')
    await select(tab, UI.message, TEXT.first, TEXT.first, { collapsed: true })
    assert.equal(await tab.visible(UI.quote), false, 'a caret is not an excerpt')
    assert.deepEqual(await draftState(tab), { draft: TEXT.draft, text: [], quoteVisible: false })
  })

  await t.test('opened assistant response: one Unicode character attaches to the existing draft', async () => {
    await tab.click(UI.turnToggle)
    await tab.waitFor(UI.assistant)
    await attach(tab, UI.assistant, TEXT.assistant, TEXT.assistant, TEXT.assistant)
    await tab.click(UI.remove)
    assert.deepEqual(await draftState(tab), { draft: TEXT.draft, text: [], quoteVisible: false })
  })

  // Stock DSH excludes ordinary tool details, even when open. The Fishball bubble is the user-visible message.
  await t.test('legacy message: partial multiline excerpt becomes a native quote and reaches the manager on Send', async () => {
    await attach(tab, UI.message, TEXT.first, TEXT.second, excerpt)
    await tab.click(UI.send)
    assert.equal(await tab.requestWith(TEXT.draft), TEXT.draft + '\n\n> ' + TEXT.first + '\n> ' + TEXT.second)
  })
})