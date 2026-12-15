/**
 * DSH's real web UI of a booted world in headless Chromium, as one StreamTab: a fishball-test-helpers
 * `attachTab` (blank, configured, then navigated) logged in with the boot's owner cookie, with
 * EventSource accounting from its first request (`Network.requestWillBeSent` of type EventSource opens
 * one, `loadingFinished` / `loadingFailed` ends it). DSH's composer, right sidebar and file input are
 * driven with trusted input through their public markup and English labels (constants.mjs UI).
 */
import { performance } from 'node:perf_hooks'
import fs from 'node:fs'
import path from 'node:path'
import { attachTab, sharedBrowser } from 'fishball-test-helpers/browser'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { sleep, until } from 'fishball-test-helpers/wait'
import { BUDGET, CARRIER, PAGE, UI } from '../constants.mjs'

/** Where to click `selector` (or the button labelled `label`), or null while none is drawn in the viewport. */
const AIM = String(function aim(selector, label) {
  // A collapsed sidebar slides off-screen and stays rendered: visible means drawn inside the viewport.
  const visible = (el) => {
    const r = el?.checkVisibility() && el.getBoundingClientRect()
    return Boolean(r) && r.width > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight
  }
  let el = selector ? document.querySelector(selector) : null
  if (!el && label) {
    const all = [...document.querySelectorAll('button, [role=button], a')]
    el = all.find((b) => visible(b) && (b.getAttribute('aria-label') === label || b.textContent.trim() === label))
      ?? all.find((b) => visible(b) && b.textContent.replace(/\s+/g, ' ').trim().startsWith(label))
  }
  if (!visible(el)) return null
  const r = el.getBoundingClientRect()
  return { x: r.x + Math.min(r.width / 2, 40), y: r.y + r.height / 2 }
})
const DIALOG_CONTINUE = String(function dialogContinue(dialog, words) {
  const re = new RegExp(words)
  const b = [...document.querySelectorAll(dialog + ' button')].find((x) => re.test(x.textContent.trim()))
  if (!b) return null
  const r = b.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})
const PAGE_READY = String(function pageReady(mark, editor) { return document.documentElement.hasAttribute(mark) && Boolean(document.querySelector(editor)) })
const COMPOSER = String(function composer(editor, sending, image, sendLabel, mark) {
  const e = document.querySelector(editor)
  const send = [...document.querySelectorAll('[data-composer-card] button[aria-label]')].find((b) => b.getAttribute('aria-label') === sendLabel)
  return { canSend: Boolean(send && !send.disabled), sending: Boolean(document.querySelector(sending)), text: e ? e.textContent : null, images: document.querySelectorAll(image).length, page: document.documentElement.hasAttribute(mark) }
})
/** The composer has left sending: an editor on the Fishball page, empty, with no sending mark. */
const leftSending = (state) => state.page && state.text !== null && !state.sending && state.text.trim() === ''

export class StreamTab {
  #live = new Map()
  /** Open WebSockets by request id: DSH 0.3's own live channel runs over one. */
  #sockets = new Map()
  #ever = []
  #console = []
  #temp = new TempDirsHelper()
  #h
  #devtools
  #tab
  #off

  constructor(h, devtools, tab) {
    this.#h = h
    this.#devtools = devtools
    this.#tab = tab
    this.#off = devtools.onEvent((event) => { if (event.sessionId === tab.sessionId) this.#observe(event.method, event.params) })
  }

  /** Every EventSource URL the page ever opened, and its console lines (`{type, text}`): copies. */
  get ever() { return [...this.#ever] }
  get consoleLines() { return [...this.#console] }

  /** A logged-in tab at the world's root, observed from its first request; closed again when setup fails. */
  static async open(h) {
    const { devtools } = await sharedBrowser()
    const page = new StreamTab(h, devtools, await attachTab(devtools))
    try {
      const [name, ...value] = h.cookie.split(';')[0].split('=')
      for (const domain of ['Network', 'Runtime']) await page.#send(domain + '.enable')
      await page.#send('Network.setCookie', { name, value: value.join('='), url: h.origin })
      await page.#tab.resize(PAGE.viewport.width, PAGE.viewport.height)
      await page.#tab.navigate(h.origin + PAGE.root)
    } catch (error) { await page.close(); throw error }
    return page
  }

  #send(method, params = {}) { return this.#devtools.send(method, params, this.#tab.sessionId) }

  #observe(method, p) {
    if (method === 'Network.requestWillBeSent' && p.type === PAGE.eventSource) { this.#live.set(p.requestId, p.request.url); this.#ever.push(p.request.url) }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') this.#live.delete(p.requestId)
    if (method === 'Network.webSocketCreated') this.#sockets.set(p.requestId, p.url)
    if (method === 'Network.webSocketClosed') this.#sockets.delete(p.requestId)
    if (method === 'Runtime.consoleAPICalled') this.#console.push({ type: p.type, text: p.args.map((a) => a.value ?? a.description ?? '').join(' ') })
  }

  /** Open EventSources: to the origin, Fishball's (its routes), and to other origins; plus the open WebSockets to the origin's host. */
  split() {
    const urls = [...this.#live.values()].map((u) => new URL(u))
    const same = urls.filter((u) => u.origin === this.#h.origin)
    const host = new URL(this.#h.origin).host
    const sockets = [...this.#sockets.values()].map((u) => new URL(u)).filter((u) => u.host === host).map((u) => u.pathname)
    return { origin: same.map((u) => u.pathname + u.search), fishball: same.filter((u) => CARRIER.fishballRoutes.test(u.pathname)).map((u) => u.pathname + u.search), other: urls.filter((u) => u.origin !== this.#h.origin).map(String), sockets }
  }

  /** `split()` once `test` holds and the quiet window passed (a connection opened late is counted). */
  async settled(test) {
    await until(() => test(this.split()), BUDGET.uiMs, BUDGET.pollMs)
    await sleep(BUDGET.quietMs)
    return this.split()
  }

  /** AIM's answer (null: not drawn in the viewport), or undefined while the page cannot be evaluated (the caller's wait retries). */
  #aim(selector, label) { return this.#tab.call(AIM, selector, label).catch(() => undefined) }

  /** The Fishball page drawn with DSH's composer; any Preview Notice's Continue is clicked. */
  async ready() {
    const ok = await until(() => this.#tab.call(PAGE_READY, UI.pageMark, UI.editor).catch(() => false), BUDGET.pageMs, BUDGET.pollMs * 3)
    for (let i = 0; i < UI.noticeTries; i++) {
      const at = await this.#tab.call(DIALOG_CONTINUE, UI.dialog, UI.previewContinue.source).catch(() => null)
      if (!at) break
      await this.#tab.click(at.x, at.y)
      await sleep(BUDGET.noticeMs)
    }
    return Boolean(ok)
  }

  async click(selector, label) {
    const at = await until(() => this.#aim(selector, label), BUDGET.uiMs, BUDGET.pollMs * 2)
    if (!at) return false
    await this.#tab.click(at.x, at.y)
    return true
  }

  /** The Task board through its header action (the sidebar can reopen on another tab): true once seen, else why not. */
  async openTaskBoard() {
    if (!(await this.click(null, UI.openTaskBoard))) return 'no ' + UI.openTaskBoard + ' header action'
    return Boolean(await until(() => this.#aim(UI.taskBoard), BUDGET.uiMs, BUDGET.pollMs)) || 'the Task board did not become visible'
  }

  /** Collapses the right sidebar: true once the Task board is seen hidden, else why not. */
  async collapseRight() {
    if (!(await this.click(null, UI.collapseRight))) return 'no ' + UI.collapseRight + ' action'
    return Boolean(await until(async () => (await this.#aim(UI.taskBoard)) === null, BUDGET.uiMs, BUDGET.pollMs)) || 'the Task board stayed visible'
  }

  composer() { return this.#tab.call(COMPOSER, UI.editor, UI.sending, UI.composerImage, UI.sendLabel, UI.pageMark) }

  /** A PNG through the composer's file input; its folder lives until the tab closes (the send uploads it). */
  async attachImage() {
    const file = path.join(this.#temp.make(UI.tempPrefix), UI.pngName)
    fs.writeFileSync(file, Buffer.from(UI.png, 'base64'))
    const { root } = await this.#send('DOM.getDocument', { depth: 0 })
    const { nodeId } = await this.#send('DOM.querySelector', { nodeId: root.nodeId, selector: UI.fileInput })
    if (!nodeId) return 'no ' + UI.fileInput
    await this.#send('DOM.setFileInputFiles', { nodeId, files: [file] })
    return Boolean(await until(async () => { const c = await this.composer(); return c.images > 0 && c.canSend }, BUDGET.uiMs, BUDGET.pollMs))
  }

  /**
   * Types `text` and presses Enter: `{received, left, state, carries}`, where `received` (the model got a
   * request) and `left` (leftSending, on a poll that saw the request) are the monotonic ms after Enter at which each was first observed
   * (each observation timed once it returned), or null when not observed by BUDGET.sendMs. Nothing is
   * observed after the deadline; a composer that never allows sending answers `{error, state}` without Enter.
   */
  async send(text) {
    if (!(await this.click(UI.editor))) return { error: 'no composer editor' }
    await this.#send('Input.insertText', { text })
    if (!(await until(async () => (await this.composer()).canSend, BUDGET.uiMs, BUDGET.pollMs))) return { error: 'the composer never allowed sending', state: await this.composer() }
    const before = await this.#h.call('requestCount')
    const started = performance.now()
    const elapsed = () => Math.round(performance.now() - started)
    await this.#tab.press(PAGE.enter)
    const result = { received: null, left: null, state: null }
    while (elapsed() < BUDGET.sendMs && (result.received === null || result.left === null)) {
      const received = (await this.#h.call('requestCount')) > before
      result.state = await this.composer()
      const at = elapsed()
      if (received) result.received ??= at
      // As on staging, idle-and-empty counts only once the model has the request: the editor clears on
      // Enter before the sending mark appears, and that gap must not pass for "left sending".
      if (received && leftSending(result.state)) result.left ??= at
      await sleep(BUDGET.pollMs)
    }
    result.carries = await this.#h.call('requestsCarry', { from: before, text })
    return result
  }

  /** Closes the tab, then removes its temp folders; never throws, so it cannot hide the failure that led here. */
  async close() {
    this.#off()
    await this.#tab.close()
    try { this.#temp.removeAll() } catch (error) { console.warn(UI.tempLeft + error.message) }
  }
}
