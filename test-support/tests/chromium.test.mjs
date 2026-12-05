/**
 * dsh-test-support ./chromium: the Chromium binary, the DevTools client, key descriptions and (when a
 * Chromium exists) one real launch.
 * Techniques: EP over the binary's environment variable (names an existing file / a missing file /
 * unset: the newest Playwright shell or null) and launchChromium's null answer; EP over the frames the
 * DevTools client reads (a result reply, an error reply, an event without id) with ST for a listener
 * (subscribed → unsubscribed) and for the socket (open → close or error → every outstanding and later
 * send rejects; a late reply is harmless); BVA / EP for keyFor's code (KeyA, KeyZ, just outside A–Z,
 * lower case, two letters, every named key, an unknown one) with modifiers kept; ST for a real tab
 * (configured blank → navigated → typed, pressed, captured → closed, Chromium stopped, profile gone).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { CHROMIUM, Devtools, KEYS, chromeBinary, keyFor, launchChromium, openTab } from 'dsh-test-support/chromium'
import { cleanups } from 'dsh-test-support/scope'
import { canonicalTmp, tempRoot } from 'dsh-test-support/temp-dirs'
import { untilOrFail } from 'dsh-test-support/wait'
import { OUTCOME, outcome } from './fixtures/outcome.mjs'

const T = Object.freeze({
  ...OUTCOME,
  /** This suite's own variable, so no real setting is read or changed. */
  env: 'TSTEST_CHROMIUM_BINARY_' + process.pid,
  dirPrefix: 'tstest-chromium-', binary: 'tstest-chrome', missing: 'tstest-missing-chrome',
  /** The optional real launch takes the Fishball side's variable, else the local Playwright shell. */
  realEnv: 'FBTEST_CHROME',
  profilePrefix: 'tstest-chromium-profile-' + process.pid + '-',
  value: 'tstest-value', method: 'Runtime.evaluate', params: Object.freeze({ expression: '1' }), session: 'tstest-session',
  event: 'Page.loadEventFired', message: 'tstest-remote-error', endings: Object.freeze(['close', 'error']),
  modifiers: Object.freeze(['shift', 'meta']),
  width: 321, height: 203, scheme: 'dark', typed: 'tstest typed', field: 'tstest-field',
  readyMs: 10000, pollMs: 20, caseTimeoutMs: 60000,
  png: Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
})

/** Set `process.env[name]` for this case only. */
function setEnv(t, name, value) {
  t.after(() => { delete process.env[name] })
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

// ------------------------------------------------------------------------------- binary

test('TS-CHRM-EP-01 chromeBinary: an env naming an existing file answers it; a missing file answers null; unset falls back to the newest Playwright shell or null', (t) => {
  const dir = tempRoot(cleanups(t), T.dirPrefix)
  const binary = path.join(dir, T.binary)
  fs.writeFileSync(binary, '')
  setEnv(t, T.env, binary)
  assert.equal(chromeBinary(T.env), binary, 'set to an existing file')
  setEnv(t, T.env, path.join(dir, T.missing))
  assert.equal(chromeBinary(T.env), null, 'set to a missing file: null, no fallback')
  setEnv(t, T.env, undefined)
  const found = chromeBinary(T.env)
  // The machine's cache decides which one (if any): only its place is checked.
  if (found !== null) {
    assert.ok(fs.existsSync(found), 'an existing binary')
    const [shellDir] = path.relative(CHROMIUM.cache, found).split(path.sep)
    assert.ok(shellDir.startsWith(CHROMIUM.shellPrefix), 'a Playwright headless shell under CHROMIUM.cache: ' + found)
  }
})

test('TS-CHRM-EP-02 launchChromium answers null when its env names a missing binary', async (t) => {
  const dir = tempRoot(cleanups(t), T.dirPrefix)
  setEnv(t, T.env, path.join(dir, T.missing))
  assert.equal(await launchChromium({ env: T.env, tempPrefix: T.profilePrefix }), null)
})

// ------------------------------------------------------------------------------- DevTools client

/** A WebSocket-like stub: the client listens with addEventListener and sends JSON strings. */
class StubSocket extends EventTarget {
  frames = []
  send(frame) { this.frames.push(JSON.parse(frame)) }
  deliver(data) { this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(data) })) }
  end(type) { this.dispatchEvent(new Event(type)) }
}

test('TS-DEVT-EP-01 send frames method, params and sessionId; replies settle by id (result / error message); a frame without id is an event', async () => {
  const socket = new StubSocket()
  const devtools = new Devtools(socket)
  const events = []
  devtools.onEvent((frame) => events.push(frame))
  const ok = devtools.send(T.method, T.params, T.session)
  const failed = devtools.send(T.method, T.params)
  const [okFrame, failedFrame] = socket.frames
  assert.equal(okFrame.method, T.method)
  assert.deepEqual(okFrame.params, T.params)
  assert.equal(okFrame.sessionId, T.session)
  assert.notEqual(okFrame.id, failedFrame.id)
  socket.deliver({ id: failedFrame.id, error: { message: T.message } })
  socket.deliver({ method: T.event, params: T.params })
  socket.deliver({ id: okFrame.id, result: T.value })
  assert.deepEqual(await outcome(ok), { state: T.fulfilled, value: T.value })
  const refused = await outcome(failed)
  assert.equal(refused.state, T.rejected)
  assert.equal(refused.error.message, T.message)
  assert.deepEqual(events, [{ method: T.event, params: T.params }])
})

test('TS-DEVT-ST-01 every subscribed listener hears an event; an unsubscribed one hears nothing more', () => {
  const socket = new StubSocket()
  const devtools = new Devtools(socket)
  const heard = { kept: [], dropped: [] }
  devtools.onEvent((frame) => heard.kept.push(frame.method))
  const off = devtools.onEvent((frame) => heard.dropped.push(frame.method))
  socket.deliver({ method: T.event })
  off()
  socket.deliver({ method: T.method })
  assert.deepEqual(heard, { kept: [T.event, T.method], dropped: [T.event] })
})

for (const ending of T.endings) {
  test('TS-DEVT-ST-02 socket ' + ending + ': outstanding and later sends reject promptly; a late reply changes nothing', async () => {
    const socket = new StubSocket()
    const devtools = new Devtools(socket)
    const events = []
    devtools.onEvent((frame) => events.push(frame))
    const outstanding = [devtools.send(T.method, T.params), devtools.send(T.method, T.params, T.session)]
    socket.end(ending)
    for (const request of outstanding) assert.equal((await outcome(request)).state, T.rejected)
    assert.equal((await outcome(devtools.send(T.method, T.params))).state, T.rejected)
    for (const frame of socket.frames) socket.deliver({ id: frame.id, result: T.value })
    assert.deepEqual(events, [])
  })
}

// ------------------------------------------------------------------------------- keys

const LETTER_ROWS = Object.freeze([
  { row: 1, code: 'KeyA', key: 'a', keyCode: 65, why: 'first letter' },
  { row: 2, code: 'KeyZ', key: 'z', keyCode: 90, why: 'last letter' },
])
const BAD_CODES = Object.freeze([
  { row: 3, code: 'Key@', why: 'just before A' },
  { row: 4, code: 'Key[', why: 'just after Z' },
  { row: 5, code: 'Keya', why: 'lower case' },
  { row: 6, code: 'KeyAB', why: 'two letters' },
  { row: 7, code: 'Key', why: 'no letter' },
  { row: 8, code: 'F11', why: 'not a named key' },
  { row: 9, code: '', why: 'empty' },
])
test('TS-CHRM-BVA-01 keyFor describes Key[A-Z] and every named key with its code and modifiers; any other code throws', () => {
  for (const r of LETTER_ROWS) assert.deepEqual(keyFor(r.code), { key: r.key, keyCode: r.keyCode, code: r.code, modifiers: [] }, `row ${r.row}: ${r.why}`)
  for (const [code, named] of Object.entries(KEYS.named)) assert.deepEqual(keyFor(code, T.modifiers), { ...named, code, modifiers: T.modifiers }, code)
  assert.deepEqual(keyFor(LETTER_ROWS[0].code, T.modifiers).modifiers, T.modifiers, 'modifiers kept on a letter')
  for (const r of BAD_CODES) assert.throws(() => keyFor(r.code), `row ${r.row}: ${r.why}`)
})

// ------------------------------------------------------------------------------- one real launch

const PAGE = 'data:text/html,' + encodeURIComponent(`<input id="${T.field}"><script>window.keys = []; addEventListener('keydown', (e) => keys.push({ code: e.code, shift: e.shiftKey }))</script>`)
const profiles = () => fs.readdirSync(canonicalTmp()).filter((name) => name.startsWith(T.profilePrefix))

test('TS-CHRM-ST-01 a real Chromium: a configured blank tab navigates, takes typing and key presses, screenshots a PNG; stop removes the profile',
  { skip: chromeBinary(T.realEnv) === null && 'no Chromium: ' + T.realEnv + ' unset or missing and no Playwright headless shell in the cache', timeout: T.caseTimeoutMs }, async (t) => {
    const scope = cleanups(t)
    const chromium = await launchChromium({ env: T.realEnv, tempPrefix: T.profilePrefix })
    let stopped = false
    scope.defer(() => (stopped ? undefined : chromium.stop()))
    assert.equal(profiles().length, 1, 'one fresh profile folder')
    let before = null
    const tab = await openTab(chromium.devtools, PAGE, { configure: async (blank) => {
      before = await blank.evaluate('location.href')
      await blank.resize(T.width, T.height)
      await blank.scheme(T.scheme)
    } })
    assert.equal(before, CHROMIUM.blank, 'configured before navigating')
    await untilOrFail(() => tab.call((id) => document.readyState === 'complete' && !!document.getElementById(id), T.field), T.readyMs, 'the page', T.pollMs)
    assert.deepEqual(await tab.evaluate('[innerWidth, innerHeight]'), [T.width, T.height])
    assert.equal(await tab.call((scheme) => matchMedia('(prefers-color-scheme: ' + scheme + ')').matches, T.scheme), true)
    await tab.call((id) => document.getElementById(id).focus(), T.field)
    await tab.type(T.typed)
    assert.equal(await tab.call((id) => document.getElementById(id).value, T.field), T.typed)
    await tab.press(keyFor('KeyB', ['shift']))
    await tab.press(keyFor('Enter'))
    assert.deepEqual(await tab.evaluate('keys'), [{ code: 'KeyB', shift: true }, { code: 'Enter', shift: false }])
    const shot = await tab.screenshot()
    assert.deepEqual([...shot.subarray(0, T.png.length)], T.png, 'a PNG')
    await tab.close()
    stopped = true
    await chromium.stop()
    assert.deepEqual(profiles(), [], 'the profile is removed')
  })
