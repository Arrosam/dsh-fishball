/**
 * The appearance card live: a real DSH with core installed (../wire/world.mjs), its real web UI in headless Chromium, signed in
 * as the owner, the Settings window open on Fishball. Real React and trusted DevTools input, for what the scripted page only
 * models: which events a browser sends, and where the focus is. Core alone has no main drawing, so a saved Session drawing is
 * missing here. One DSH and one tab per test file; `reset()` puts the card back between cases. Rows skip without Chromium.
 *
 * Found through the card's public marks, the settings labels and DSH's own Settings button and dialog.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { attachTab, chromeBinary, keyFor, sharedBrowser, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, until } from 'fishball-test-helpers/wait'
import { bootWire } from '../wire/world.mjs'
import { APPEARANCE as A, CORE, DSH, PATH, WORD } from './constants.mjs'
import { set } from './page.mjs'

const M = A.mark
/** Harness values, never oracles. `notice`: DSH's own welcome notice, marked read so its dialog does not cover the page. */
const LIVE = Object.freeze({
  viewport: Object.freeze([1280, 1000]), waitMs: 20000, pollMs: 50, settleMs: 150, caseMs: 120000,
  notice: Object.freeze({ ns: 'ui-settings-general', path: Object.freeze(['welcomeNoticeVersion']), value: '2026-09-28.1' }),
  mainOpen: '[data-fishball-session-kind="main"][aria-current="true"]',
  saveUrl: '*/api/settings/mutate', paused: 'Fetch.requestPaused',
})

// ---- page functions (self-contained)
/** The centre of the first element `find` answers, scrolled into view, once it is the one a click there would hit; else null. */
const AIM = String(function aim({ selector, text, label }) {
  const named = label === undefined ? null : [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === label)
  const found = label === undefined ? [...document.querySelectorAll(selector)].find((el) => text === undefined || el.textContent.trim() === text) : named && document.getElementById(named.htmlFor)
  // A radio is drawn by the element after it.
  const el = found?.type === 'radio' ? found.nextElementSibling : found
  if (!el) return null
  el.scrollIntoView({ block: 'center', behavior: 'instant' })
  const r = el.getBoundingClientRect()
  const at = [r.x + r.width / 2, r.y + r.height / 2]
  return el.contains(document.elementFromPoint(...at)) ? at : null
})
const READ = String(function read({ mark, label }) {
  const one = (name) => document.querySelector('[' + name + ']')
  const checked = (name) => [...document.querySelectorAll('[' + name + ']:checked')].map((el) => el.getAttribute(name))
  const active = document.activeElement
  const named = [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === label)
  return {
    icon: checked(mark.icon), color: checked(mark.color), kind: one(mark.status)?.getAttribute(mark.status) ?? null,
    save: one(mark.save)?.disabled === false, discard: one(mark.discard)?.disabled === false,
    focus: active === document.body ? 'body' : active === one(mark.status) ? 'status' : named && active?.id === named.htmlFor ? 'name' : active?.outerHTML.slice(0, 120),
  }
})

async function open() {
  const h = await bootWire()
  const mutate = async (ns, ops) => assert.deepEqual(await h.call('mutate', { ns, ops }), { ok: true })
  await mutate(LIVE.notice.ns, [set(LIVE.notice.path, LIVE.notice.value)])
  const { devtools } = await sharedBrowser()
  const tab = await attachTab(devtools)
  const send = (method, params = {}) => devtools.send(method, params, tab.sessionId)
  const paused = []
  devtools.onEvent((event) => { if (event.sessionId === tab.sessionId && event.method === LIVE.paused) paused.push(event.params.requestId) })
  await tab.resize(...LIVE.viewport)
  const cookie = h.cookie.split(';')[0]
  await send('Network.enable')
  await send('Network.setCookie', { name: cookie.slice(0, cookie.indexOf('=')), value: cookie.slice(cookie.indexOf('=') + 1), url: h.origin })
  await tab.navigate(h.origin + '/')

  /** A harness wait: the value once `read()` answers one that passes `test`; fails naming `what`. */
  const wait = async (read, test, what) => {
    let last
    const ok = await until(async () => { last = await read().catch(() => null); return test(last) }, LIVE.waitMs, LIVE.pollMs)
    assert.ok(ok, what + ': ' + JSON.stringify(last))
    return last
  }
  const live = {
    state: () => tab.call(READ, { mark: M, label: WORD.label.name }),
    until: (test, what) => wait(live.state, (state) => state !== null && test(state), what),
    /** A trusted mouse click on what `target` ({selector, text?} or a field's {label}) finds. */
    async click(target) {
      const aim = () => tab.call(AIM, target)
      await wait(aim, Boolean, 'nothing to click for ' + JSON.stringify(target))
      // DSH animates its window and cards in: aim again once they stand still.
      await sleep(LIVE.settleMs)
      await tab.click(...await wait(aim, Boolean, 'nothing to click for ' + JSON.stringify(target)))
    },
    icon: (key) => live.click({ selector: '[' + M.icon + '="' + key + '"]' }),
    color: (key) => live.click({ selector: '[' + M.color + '="' + key + '"]' }),
    press: (mark) => live.click({ selector: '[' + mark + ']' }),
    /** Focus an icon's radio, then a trusted Space. */
    async space(key) {
      await tab.call(String(function focus(selector) { document.querySelector(selector).focus() }), '[' + M.icon + '="' + key + '"]')
      await tab.press({ ...keyFor('Space'), text: ' ' })
    },
    /** Let the page finish reacting to input that may change nothing. */
    settle: () => sleep(LIVE.settleMs),
    stored: async () => (await h.call('settings', { ns: CORE.namespace })).value[A.setting],
    /** From here a Save's request waits in the browser; `started()` resolves once it does, `answer()` sends it on to DSH. */
    async holdSave() {
      paused.length = 0
      await send('Fetch.enable', { patterns: [{ urlPattern: LIVE.saveUrl }] })
      return {
        started: () => wait(async () => paused.length, (count) => count === 1, 'one Save in flight'),
        async answer() { await send('Fetch.continueRequest', { requestId: paused[0] }); await send('Fetch.disable') },
      }
    },
    /** Another setting of the same row changes elsewhere: DSH then refuses a Save made from the older revision. */
    changeElsewhere: (seconds) => mutate(CORE.namespace, [set(PATH.wakeWindow, seconds)]),
    /** The card clean on `icon` · `color`, as stored. */
    async reset(icon, color) {
      await send('Fetch.disable')
      const settled = await live.until((state) => state.kind !== null && state.kind !== 'saving', 'the card')
      if (settled.discard) await live.press(M.discard)
      await mutate(CORE.namespace, [set(PATH.appearanceIcon, icon), set(PATH.appearanceColor, color)])
      await live.until((state) => !state.save && !state.discard && state.color[0] === color, 'the card did not follow the reset')
    },
  }
  // The page opens the main session once core has it, which closes a Settings window opened before.
  await wait(() => tab.call(String(function current(selector) { return document.querySelector(selector) !== null }), LIVE.mainOpen), Boolean, 'the main session did not open')
  await live.click({ selector: 'button[aria-label="Settings"]' })
  await live.click({ selector: '[role="dialog"] button', text: DSH.settingsLabel })
  return live
}

let shared
/** A case on the live card, reset to `icon` · `color` first. */
export const liveCase = (id, row, title, { icon, color }, fn) => caseTest(id, row, '(real DSH, Chromium) ' + title, { timeout: LIVE.caseMs }, async (t) => {
  if (!chromeBinary()) { t.skip('no Chromium binary'); return }
  const live = await (shared ??= open())
  await live.reset(icon, color)
  await fn(live)
})
// ../wire/world.mjs stops the DSH; an open browser would keep the test process alive.
after(stopBrowser)
