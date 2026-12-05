/**
 * A real headless Chromium for layout rows (test-owned; no product import): dsh-test-support's
 * launcher (./chromium there: the binary, a fresh temp profile with the mock keychain and basic
 * password store, loopback DevTools only, removed on stop) with this repository's tab helpers. It is
 * the one harness here with real CSS layout: the node:vm pages have no layout engine, so a bounding
 * box can only be measured in a browser.
 *
 * - Binary: DSH_TEST_CHROME (or the caller's variable), else the newest Playwright headless shell.
 */
import { attachTab, launchChromium } from 'dsh-test-support/chromium'
import { untilOrFail } from 'dsh-test-support/wait'
import { ENV } from '../constants.mjs'

/** Chromium launch settings (harness only). */
export const CHROME = Object.freeze({
  tempPrefix: 'dsh-test-chrome-',
  height: 900,
  startMs: 20000,
  stopMs: 3000,
  pollMs: 100,
  loadMs: 45000,
  cookieSeparator: ';',
  cookieAssign: '=',
})

/**
 * Starts Chromium. Returns null when no binary exists (callers skip, saying so).
 * @param options.env - the variable naming a Chromium binary (DSH_TEST_CHROME by default).
 * @param options.tempPrefix - the profile folder's prefix.
 * @returns {Promise<null | { stop(), login(origin, cookie), open(url, {width, height, colorScheme}), waitFor(tab, expression, budgetMs, what) }>}
 */
export async function launch({ env = ENV.chrome, tempPrefix = CHROME.tempPrefix } = {}) {
  const browser = await launchChromium({ env, tempPrefix, startMs: CHROME.startMs, stopMs: CHROME.stopMs, pollMs: CHROME.pollMs })
  if (!browser) return null
  const { devtools } = browser
  return {
    stop: browser.stop,
    /** Puts the logged-in owner's cookie (`name=value; …` as a login answer sets it) into the browser for `origin`. */
    async login(origin, cookie) {
      for (const pair of cookie.split(CHROME.cookieSeparator).map((p) => p.trim()).filter(Boolean)) {
        const at = pair.indexOf(CHROME.cookieAssign)
        await devtools.send('Storage.setCookies', { cookies: [{ name: pair.slice(0, at), value: pair.slice(at + 1), url: origin }] })
      }
    },
    /** A new tab at `url` with a `width` × `height` CSS-pixel viewport (and `colorScheme` emulated). */
    async open(url, { width, height = CHROME.height, colorScheme } = {}) {
      const tab = await attachTab(devtools)
      const face = {
        ...tab,
        resize: (w, h = height) => tab.resize(w, h),
        /** A trusted key press with no modifiers and no text (`key` names the code too). */
        key: (key, windowsVirtualKeyCode) => tab.press({ key, code: key, keyCode: windowsVirtualKeyCode }),
      }
      try {
        await face.resize(width)
        if (colorScheme) await tab.scheme(colorScheme)
        await tab.navigate(url)
      } catch (error) { await tab.close(); throw error }
      return face
    },
    /** Polls `expression` in `tab` until it is truthy (a harness wait, never an oracle). */
    waitFor: (tab, expression, budgetMs = CHROME.loadMs, what = expression) => untilOrFail(() => tab.evaluate(expression).catch(() => false), budgetMs, what, CHROME.pollMs),
  }
}
