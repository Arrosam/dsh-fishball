/**
 * A real headless Chromium driven over the DevTools protocol on loopback only, for rows that need real
 * layout, CSS or trusted input. Both sides launch it the same way; what a side does with it (served
 * origins, DSH's styles, cookies, measuring) stays in that side's helpers.
 *
 * - The binary: the side's environment variable (`options.env`), else the newest local Playwright
 *   headless shell under the real user's cache (isolated runs replace HOME, not where the test browser
 *   is installed), else none: `launchChromium` then answers null so a case can skip, saying why.
 * - Always a fresh temp profile (./temp-dirs, removed on stop), the mock keychain and the basic password
 *   store (never the user's keychain or saved passwords), DevTools on 127.0.0.1 only.
 * - DevTools over Node's global WebSocket in flat sessions; a closed or failed socket rejects every
 *   request still waiting (./pending-requests).
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PendingRequests } from './pending-requests.mjs'
import { TempDirsHelper } from './temp-dirs.mjs'
import { untilOrFail } from './wait.mjs'

export const CHROMIUM = Object.freeze({
  cache: path.join(os.userInfo().homedir, 'Library', 'Caches', 'ms-playwright'),
  shellPrefix: 'chromium_headless_shell-',
  shell: Object.freeze(['chrome-headless-shell-mac-arm64', 'chrome-headless-shell']),
  portFile: 'DevToolsActivePort',
  loopback: '127.0.0.1',
  blank: 'about:blank',
  /** Default budgets (harness waits, never oracles); a side may pass its own. */
  startMs: 15000, stopMs: 3000, pollMs: 20,
  encoding: 'utf8', screenshotFormat: 'png', screenshotEncoding: 'base64',
  socketClosed: 'DevTools connection closed', socketFailed: 'DevTools socket failed',
  args: Object.freeze(['--headless', '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-sandbox',
    '--remote-allow-origins=*', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0']),
})

/** DevTools key input vocabulary (Input.dispatchKeyEvent modifier bit mask, named keys). */
export const KEYS = Object.freeze({
  modifierBits: Object.freeze({ alt: 1, control: 2, meta: 4, shift: 8 }),
  named: Object.freeze({
    Enter: Object.freeze({ key: 'Enter', keyCode: 13 }),
    Escape: Object.freeze({ key: 'Escape', keyCode: 27 }),
    Tab: Object.freeze({ key: 'Tab', keyCode: 9 }),
    Space: Object.freeze({ key: ' ', keyCode: 32 }),
    Comma: Object.freeze({ key: ',', keyCode: 188 }),
    Slash: Object.freeze({ key: '/', keyCode: 191 }),
    ContextMenu: Object.freeze({ key: 'ContextMenu', keyCode: 93 }),
    F10: Object.freeze({ key: 'F10', keyCode: 121 }),
  }),
})

/** Key description for a physical code (`Key[A-Z]` or a KEYS.named key) plus modifiers. */
export function keyFor(code, modifiers = []) {
  const letter = /^Key([A-Z])$/.exec(code)
  const base = letter ? { key: letter[1].toLowerCase(), keyCode: letter[1].charCodeAt(0) } : KEYS.named[code]
  if (!base) throw new Error('no key description for ' + code)
  return { ...base, code, modifiers }
}

/** The Chromium binary: `process.env[env]` (null if that file does not exist), else the newest Playwright headless shell, else null. */
export function chromeBinary(env) {
  if (process.env[env]) return existsSync(process.env[env]) ? process.env[env] : null
  if (!existsSync(CHROMIUM.cache)) return null
  const shells = readdirSync(CHROMIUM.cache).filter((name) => name.startsWith(CHROMIUM.shellPrefix)).sort().reverse()
  for (const dir of shells) {
    const binary = path.join(CHROMIUM.cache, dir, ...CHROMIUM.shell)
    if (existsSync(binary)) return binary
  }
  return null
}

/**
 * Minimal flat-session DevTools client over a WebSocket-like `socket` (Node's global WebSocket). A
 * closed or failed socket rejects every request still waiting, and every later one.
 */
export class Devtools {
  constructor(socket) {
    this.socket = socket
    this.pending = new PendingRequests()
    this.listeners = new Set()
    socket.addEventListener('message', (message) => {
      const data = JSON.parse(String(message.data))
      // Protocol events (no id) go to onEvent listeners; replies settle their request.
      if (data.id === undefined) { for (const listener of this.listeners) listener(data); return }
      if (data.error) this.pending.reject(data.id, new Error(data.error.message))
      else this.pending.resolve(data.id, data.result)
    })
    for (const type of ['close', 'error']) socket.addEventListener(type, () => this.pending.rejectAll(new Error(CHROMIUM.socketClosed)))
  }
  send(method, params = {}, sessionId) {
    return this.pending.request((id) => this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })))
  }
  /** Subscribe to protocol events (`{method, params, sessionId}`); returns the unsubscribe. */
  onEvent(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
}

/** Stop Chromium and remove its profile; safe when any part never started or already exited. */
async function teardown({ socket, proc, profile, dirs }, stopMs) {
  try { socket?.close() } catch {}
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise((resolve) => proc.once('exit', resolve))
    proc.kill()
    // Bounded: a Chromium that ignores SIGTERM is killed hard instead of hanging the run.
    const forced = setTimeout(() => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL') }, stopMs)
    await exited
    clearTimeout(forced)
  }
  if (profile) dirs.remove(profile)
}

/**
 * Start a bare headless Chromium: `{devtools, stop}`, or null when no Chromium binary exists. A Chromium
 * that exists but cannot start rejects after cleanup.
 * @param options.env - the environment variable naming a Chromium binary (each side has its own).
 * @param options.tempPrefix - the profile folder's prefix (one path component).
 * @param options.startMs / stopMs / pollMs - budgets (CHROMIUM's by default).
 */
export async function launchChromium({ env, tempPrefix, startMs = CHROMIUM.startMs, stopMs = CHROMIUM.stopMs, pollMs = CHROMIUM.pollMs }) {
  const binary = chromeBinary(env)
  if (!binary) return null
  const parts = { dirs: new TempDirsHelper() }
  const stop = () => teardown(parts, stopMs)
  try {
    parts.profile = parts.dirs.make(tempPrefix)
    parts.proc = spawn(binary, [...CHROMIUM.args, '--user-data-dir=' + parts.profile, CHROMIUM.blank], { stdio: 'ignore' })
    let spawnError = null
    parts.proc.once('error', (error) => { spawnError = error })
    const portFile = path.join(parts.profile, CHROMIUM.portFile)
    const [port, wsPath] = await untilOrFail(() => {
      if (spawnError) throw spawnError
      if (parts.proc.exitCode !== null || parts.proc.signalCode !== null) throw new Error('Chromium exited during startup (' + (parts.proc.exitCode ?? parts.proc.signalCode) + ')')
      const lines = existsSync(portFile) ? readFileSync(portFile, CHROMIUM.encoding).trim().split('\n') : []
      return lines.length === 2 ? lines : null
    }, startMs, 'Chromium DevTools port', pollMs)
    const socket = new WebSocket(`ws://${CHROMIUM.loopback}:${port}${wsPath}`)
    parts.socket = socket
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', () => reject(new Error(CHROMIUM.socketFailed)), { once: true }) })
    return { devtools: new Devtools(socket), stop }
  } catch (error) {
    await stop()
    throw error
  }
}

/** One tab's face: evaluate/call, trusted mouse, key and text input, viewport and colour scheme, screenshot, close. */
function tabFace(devtools, targetId, sessionId) {
  const send = (method, params) => devtools.send(method, params, sessionId)
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error('page evaluation failed: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text))
    return result.result.value
  }
  return {
    targetId, sessionId, evaluate,
    /** The viewport in CSS pixels. */
    resize: (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
    /** Emulate `prefers-color-scheme: value`. */
    scheme: (value) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }),
    /** `fn` (a function or its source) applied in the page to `args` passed as JSON; its JSON value. */
    call: (fn, ...args) => evaluate('(' + fn + ')(' + args.map((a) => JSON.stringify(a) ?? String(undefined)).join(',') + ')'),
    /** Runs `source` in every later document of the tab before the page's own scripts. */
    async beforeLoad(source) { await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source }) },
    /** Fails the tab's later requests to the URL patterns `urls` (`*` wildcards) as a network error; [] lets all through. */
    async block(urls) { await send('Network.enable'); await send('Network.setBlockedURLs', { urls }) },
    /** Holds the tab's later requests to the URL pattern `url` unanswered; the returned function lets them, and later ones, go on. */
    async hold(url) {
      const held = []
      const off = devtools.onEvent((event) => { if (event.sessionId === sessionId && event.method === 'Fetch.requestPaused') held.push(event.params.requestId) })
      await send('Fetch.enable', { patterns: [{ urlPattern: url }] })
      return async () => {
        off()
        // A request of a document that is gone has nobody to go on for.
        for (const requestId of held) await send('Fetch.continueRequest', { requestId }).catch(() => {})
        await send('Fetch.disable')
      }
    },
    /** Moves the real mouse to viewport coordinates (hover). */
    move: (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
    /** A real (trusted, user-activating) mouse click at viewport coordinates. */
    async click(x, y, button = 'left') {
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 })
    },
    /** A trusted key press (keydown + keyup) through the browser's input pipeline (`keyFor(code)`, `text` for a character). */
    async press({ key, code, keyCode, modifiers = [], text }) {
      const mask = modifiers.reduce((bits, name) => bits | KEYS.modifierBits[name], 0)
      // Native button activation needs the character-producing event, not just a raw key.
      for (const type of [text === undefined ? 'rawKeyDown' : 'keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: mask, ...(type === 'keyDown' ? { text } : {}) })
    },
    /** Types `text` into the focused field as a keyboard's text input does (trusted input events). */
    type: (text) => send('Input.insertText', { text }),
    async screenshot() { return Buffer.from((await send('Page.captureScreenshot', { format: CHROMIUM.screenshotFormat })).data, CHROMIUM.screenshotEncoding) },
    close: () => devtools.send('Target.closeTarget', { targetId }).catch(() => {}),
  }
}

/**
 * A new blank tab attached in a flat session, NOT navigated: its face plus `navigate(url)`, so a caller
 * configures it first (cookies, domains, viewport, event listeners) and observes from the first request.
 * `platform` overrides navigator.platform. A failure once the target exists closes it again.
 */
export async function attachTab(devtools, { platform } = {}) {
  const { targetId } = await devtools.send('Target.createTarget', { url: CHROMIUM.blank })
  try {
    const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true })
    if (platform) {
      const { userAgent } = await devtools.send('Browser.getVersion')
      await devtools.send('Emulation.setUserAgentOverride', { userAgent, platform }, sessionId)
    }
    return { ...tabFace(devtools, targetId, sessionId), navigate: (url) => devtools.send('Page.navigate', { url }, sessionId) }
  } catch (error) {
    await devtools.send('Target.closeTarget', { targetId }).catch(() => {})
    throw error
  }
}

/** Open a new tab (attached, flat session) at `url` after `configure(tab)` (viewport, scheme, …); `platform` overrides navigator.platform. */
export async function openTab(devtools, url, { configure, ...options } = {}) {
  const tab = await attachTab(devtools, options)
  try {
    await configure?.(tab)
    await tab.navigate(url)
  } catch (error) { await tab.close(); throw error }
  return tab
}
