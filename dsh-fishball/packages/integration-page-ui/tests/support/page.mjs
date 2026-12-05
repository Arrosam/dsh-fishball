/**
 * DSH's real web UI in headless Chromium. Each tab is a blank tab (fishball-test-helpers attachTab)
 * configured before it navigates and closed again when setup fails. Everything read is DSH's public chat
 * markup and fishball-page's published hooks (see the callers' selector constants); input is trusted
 * (DevTools mouse and wheel events).
 *
 * - DshTab: a tab on a URL, recording uncaught page exceptions; trusted clicks on aimed controls.
 * - TranscriptTab: logged in with the world's owner cookie; the transcript snapshot, a reload proven to
 *   land in a new document, and an animation-frame probe of assistant text shown in open turns.
 * - PagingTab: the scrollport, DSH's "Load earlier" control and trusted wheel input.
 */
import { attachTab, sharedBrowser } from 'fishball-test-helpers/browser'
import { sleep, until } from 'fishball-test-helpers/wait'

/** Harness values of the driver (none is a product oracle). */
export const DRIVER = Object.freeze({
  viewport: Object.freeze({ width: 1280, height: 900 }),
  budgetMs: 20000, pollMs: 150, aimTries: 40, exceptionChars: 400, textChars: 200,
  /** Trusted wheel input toward the top: steps, pixels per step, pause between steps. */
  wheel: Object.freeze({ steps: 80, delta: 800, pauseMs: 50 }),
  exceptionEvent: 'Runtime.exceptionThrown',
  /** A window property only the outgoing document carries, and the frame probe's records. */
  staleDocument: '__fbtestOutgoingDocument', probe: '__fbtestOpenTurnProbe',
  noReload: 'no new Fishball document after reload', notAimed: 'covered by ', missing: 'no control ',
})

/**
 * Page-side helpers spliced into the probes by name (a probe runs as plain source in the page):
 * SHOWN_LABEL - the label a DSH history control shows. DSH 0.2.2-rc.3 renders every state's label (Load
 *   earlier, Loading earlier, …) inside the one button and hides all but the current one (aria-hidden);
 *   0.2.2-rc.1 renders only the current label.
 * NORMAL_TEXT - an element's text with white space collapsed, cut to `chars` (all when undefined).
 * AIM_CENTRE - an element's centre and whether it is the topmost element there (else what covers it).
 */
const PAGE_HELPERS = Object.freeze({
  SHOWN_LABEL: function shownLabel(button) {
    const live = [...button.children].filter((c) => c.tagName === 'SPAN' && c.getAttribute('aria-hidden') !== 'true')
    return (live.length > 0 ? live.map((s) => s.textContent).join('') : button.textContent).trim()
  },
  NORMAL_TEXT: function normalText(el, chars) { return el.textContent.replace(/\s+/g, ' ').trim().slice(0, chars) },
  AIM_CENTRE: function aimCentre(el) {
    const r = el.getBoundingClientRect()
    const x = r.x + r.width / 2
    const y = r.y + r.height / 2
    const hit = document.elementFromPoint(x, y)
    return { x, y, onTarget: Boolean(hit && el.contains(hit)), cover: hit && !el.contains(hit) ? hit.outerHTML.replace(/ class="[^"]*"/g, '').slice(0, 160) : null }
  },
})
const withPageHelpers = (fn) => Object.entries(PAGE_HELPERS).reduce((source, [name, helper]) => source.replaceAll(name, String(helper)), String(fn))

/** One logged-out tab: open() configures it (beforeNavigate) and navigates; a failure closes it. */
export class DshTab {
  static async open(devtools, url, ...rest) {
    const tab = new this(devtools, await attachTab(devtools), ...rest)
    try {
      await tab.beforeNavigate()
      await tab.raw.navigate(url)
    } catch (error) {
      await tab.close()
      throw error
    }
    return tab
  }

  constructor(devtools, raw) {
    this.devtools = devtools
    this.raw = raw
    this.errors = []
    this.off = devtools.onEvent((event) => {
      if (event.sessionId !== raw.sessionId || event.method !== DRIVER.exceptionEvent) return
      const d = event.params.exceptionDetails
      this.errors.push({ text: String(d.exception?.description ?? d.text).slice(0, DRIVER.exceptionChars), url: d.url ?? d.stackTrace?.callFrames?.[0]?.url ?? null })
    })
  }

  async beforeNavigate() {
    await this.send('Runtime.enable')
    await this.raw.resize(DRIVER.viewport.width, DRIVER.viewport.height)
  }

  send(method, params = {}) { return this.devtools.send(method, params, this.raw.sessionId) }
  /** `fn` applied in the page to `args` (JSON); its JSON value. */
  call(fn, ...args) { return this.raw.call(fn, ...args) }

  /**
   * A trusted click on the element `find(...args)` returns in the page (`what` names it), once it is
   * the topmost element at its centre: true, or why not after `tries` attempts.
   */
  async clickFound(find, args, what, tries = DRIVER.aimTries) {
    const aim = withPageHelpers('function aim(...args) { const el = (' + find + ')(...args); return el ? (AIM_CENTRE)(el) : null }')
    let at
    for (let i = 0; i < tries; i++) {
      at = await this.call(aim, ...args)
      if (!at) return DRIVER.missing + what
      if (at.onTarget) { await this.raw.click(at.x, at.y); return true }
      await sleep(DRIVER.pollMs)
    }
    return DRIVER.notAimed + at?.cover
  }

  close() { this.off(); return this.raw.close() }
}

/** Marks the current document so a reload can tell it from its successor. */
const MARK_DOCUMENT = String(function mark(key) { window[key] = true })
/** A new, complete Fishball document: no outgoing mark, ready, fishball-page's root hook set. */
const NEW_DOCUMENT = String(function fresh(key, pageMark) { return !window[key] && document.readyState === 'complete' && document.documentElement.hasAttribute(pageMark) })

/** The transcript facts the cases read, in one page evaluation (`P`: the selectors); `strong` is the Markdown evidence. */
const SNAPSHOT = withPageHelpers(function snapshot(P) {
  const text = NORMAL_TEXT
  const rows = [...document.querySelectorAll(P.row)].map((el) => {
    return {
      kind: el.getAttribute(P.kind), part: el.getAttribute(P.part), turn: el.getAttribute(P.turn),
      text: text(el, P.textChars), length: el.textContent.length,
      strong: [...el.querySelectorAll(P.strong)].map((s) => s.textContent),
      visible: el.checkVisibility(), inConversation: Boolean(el.closest(P.conversation)), bubble: Boolean(el.querySelector(P.bubble)),
    }
  })
  const controls = [...document.querySelectorAll(P.control)].map((el) => ({ turn: el.getAttribute(P.controlAttr) }))
  return { page: document.documentElement.hasAttribute(P.pageMark), rows, controls }
})

/**
 * The open-turn probe: on every animation frame (the state about to be painted, after fishball-page's
 * fold has run), every visible nonempty assistant response seat of a turn DSH has not closed yet (no
 * turn control) is recorded once as {turn, text}. A poll can miss a brief disclosure or a partial
 * prefix; a frame cannot. The positive control: `open` lists every turn seen open with a nonempty
 * response seat, visible or not, so a probe that stopped matching seats cannot pass silently; a
 * frame that throws is reported (`error`) and the next one still runs.
 */
const PROBE_START = withPageHelpers(function start(P, key) {
  const text = NORMAL_TEXT
  const state = { frames: 0, open: new Set(), seen: new Map(), error: null }
  window[key] = state
  const tick = () => {
    if (window[key] !== state) return
    try {
      state.frames++
      const closed = new Set([...document.querySelectorAll(P.control)].map((el) => el.getAttribute(P.controlAttr)))
      for (const el of document.querySelectorAll(P.response)) {
        const turn = el.getAttribute(P.turn)
        const shown = text(el, P.textChars)
        if (!shown || closed.has(turn)) continue
        state.open.add(turn)
        if (el.checkVisibility()) state.seen.set(turn + '\n' + shown, { turn, text: shown })
      }
    } catch (error) {
      state.error ??= String(error)
    } finally {
      requestAnimationFrame(tick)
    }
  }
  requestAnimationFrame(tick)
})
const PROBE_STOP = String(function stop(key) {
  const state = window[key]
  window[key] = null
  return state ? { frames: state.frames, error: state.error, open: [...state.open], seen: [...state.seen.values()] } : null
})

/** A tab on the world's DSH, logged in with the boot's owner cookie; `selectors` are the caller's words. */
export class TranscriptTab extends DshTab {
  static openIn(h, route, selectors) { return sharedBrowser().then(({ devtools }) => this.open(devtools, h.origin + route, h, selectors)) }

  constructor(devtools, raw, h, selectors) {
    super(devtools, raw)
    this.h = h
    this.selectors = Object.freeze({ ...selectors, textChars: DRIVER.textChars })
  }

  async beforeNavigate() {
    await super.beforeNavigate()
    const [name, ...value] = this.h.cookie.split(';')[0].split('=')
    await this.send('Network.enable')
    await this.send('Network.setCookie', { name, value: value.join('='), url: this.h.origin })
  }

  snapshot() { return this.call(SNAPSHOT, this.selectors) }

  /** Polls the snapshot until `test(snapshot)`; answers the last snapshot either way (undefined while navigating). */
  async until(test, budgetMs = DRIVER.budgetMs) {
    const deadline = Date.now() + budgetMs
    for (;;) {
      const last = await this.snapshot().catch(() => undefined)
      if ((last && test(last)) || Date.now() > deadline) return last
      await sleep(DRIVER.pollMs)
    }
  }

  /**
   * Reload, then wait for a successful evaluation in a new, ready Fishball document: an answer from the
   * outgoing document (still marked) or an evaluation error during navigation is not readiness.
   */
  async reloadForReplay(budgetMs = DRIVER.budgetMs) {
    await this.call(MARK_DOCUMENT, DRIVER.staleDocument)
    await this.send('Page.reload')
    const fresh = await until(() => this.call(NEW_DOCUMENT, DRIVER.staleDocument, this.selectors.pageMark).catch(() => false), budgetMs, DRIVER.pollMs)
    if (!fresh) throw new Error(DRIVER.noReload)
  }

  startProbe() { return this.call(PROBE_START, this.selectors, DRIVER.probe) }
  /** The probe's records ({frames, seen}); it stops. */
  stopProbe() { return this.call(PROBE_STOP, DRIVER.probe) }
}


/** The scrollport, every message row's top relative to it, and DSH's "Load earlier" control. */
const VIEWPORT = withPageHelpers(function viewport(P) {
  const label = SHOWN_LABEL
  const text = NORMAL_TEXT
  const scroller = document.querySelector(P.scroller)
  if (!scroller) return { missing: true }
  const top = scroller.getBoundingClientRect().top
  const messages = [...document.querySelectorAll('[' + P.kind + '="' + P.messageKind + '"]')].map((el) => {
    const r = el.getBoundingClientRect()
    return { text: text(el), y: r.top - top, height: r.height, visible: el.checkVisibility() }
  })
  const older = [...document.querySelectorAll('button')].find((b) => P.loadOlder.includes(label(b)))
  return { scrollTop: scroller.scrollTop, clientHeight: scroller.clientHeight, messages, older: older ? { disabled: older.disabled } : null }
})

/** DSH's "Load earlier" control, if it shows. */
const LOAD_OLDER = withPageHelpers(function loadOlder(P) {
  const label = SHOWN_LABEL
  return [...document.querySelectorAll('button')].find((b) => P.loadOlder.includes(label(b)))
})

/** The scrollport's centre (where wheel input is sent). */
const SCROLLER_POINT = String(function scrollerPoint(P) {
  const scroller = document.querySelector(P.scroller)
  const r = scroller?.getBoundingClientRect()
  return r ? { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 200), scrollTop: scroller.scrollTop } : null
})

export class PagingTab extends TranscriptTab {
  viewport() { return this.call(VIEWPORT, this.selectors) }
  /** A trusted click on DSH's own "Load earlier" control: true, or why not. */
  clickLoadOlder() { return this.clickFound(LOAD_OLDER, [this.selectors], this.selectors.loadOlder[0]) }

  /**
   * One trusted wheel step toward the top of the scrollport: the distance it asked to scroll (its delta,
   * capped by the distance left to the top), or 0 when there is no scrollport or it is at the top.
   */
  async wheelUp() {
    const at = await this.call(SCROLLER_POINT, this.selectors)
    if (!at || at.scrollTop <= 0) return 0
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -DRIVER.wheel.delta })
    await sleep(DRIVER.wheel.pauseMs)
    return Math.min(DRIVER.wheel.delta, at.scrollTop)
  }

  /** Trusted wheel input on the scrollport until it is at the top (or the step budget runs out). */
  async scrollToTop() {
    for (let i = 0; i < DRIVER.wheel.steps && (await this.wheelUp()); i++) { /* one step each */ }
    return (await this.call(SCROLLER_POINT, this.selectors))?.scrollTop <= 0
  }
}
