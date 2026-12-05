/**
 * The focus: the `heartbeat_focus` tool (manager only, one optional untyped `focus`, trimmed, at most
 * 2000 code points, empty clears), the store (`<profile home>/fishball-heartbeat/focus.json`,
 * JSON {v: 1, focus}; a stored focus over the limit is unreadable: sent with none, logged, never
 * rewritten) and the next heartbeat's text. The store's write order is read from src/focus.js'
 * exported `createFocusStore({home, writeFile})`: writes to one resolved file land in call order
 * across every store of that home, not across homes, and a refused write rejects to its caller only.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { DSH, FIXTURE, HEARTBEAT, TURN } from './support/constants.mjs'
import { HALF_MS, HeartbeatScenarioHelper, INTERVAL_MS, ROOMY, assertNoticeShape, config, row, show } from './support/scenario.mjs'
import { until } from './support/world.mjs'

const LIMIT = HEARTBEAT.limit
const CODE = HEARTBEAT.code
/** The word the focus description must carry ("… a string …"). */
const STRING_WORD = /\bstring\b/i
/** A focus of exactly the limit in code points, half of them astral: 1.5 × the limit in UTF-16 units. */
const HALF_LIMIT = LIMIT.focusCodePoints / 2
const FOCUS_AT_LIMIT = FIXTURE.astral.repeat(HALF_LIMIT) + FIXTURE.ascii.repeat(HALF_LIMIT)
const ENABLED = config(ROOMY)

/** The focus scenario: heartbeat_focus calls and the text of the next heartbeat. */
class FocusScenarioHelper extends HeartbeatScenarioHelper {
  /** Sets the focus through the tool and asserts the success shape. */
  async setFocus(focus, expected = focus.trim()) {
    const result = await this.w.call({ [HEARTBEAT.argument]: focus })
    assert.deepEqual(result, { ok: true, focus: expected }, 'heartbeat_focus succeeded: ' + show(result))
  }

  /** The next heartbeat's text, from a real turn ending now. */
  async nextText() {
    await this.w.turn(TURN.real)
    const notice = await this.expectFire(INTERVAL_MS, 'next heartbeat')
    assertNoticeShape(notice)
    return notice.text
  }

  /** One call with non-object arguments: defineTool's ToolArgsError before the tool runs, or the tool's invalid-input. */
  async nonObjectRefused(args) {
    try {
      return await this.w.call(args)
    } catch (error) {
      assert.equal(error?.code, HEARTBEAT.argsErrorCode, 'only defineTool\'s argument error may be thrown: ' + error)
      return { ok: false, code: CODE.invalidInput }
    }
  }
}

/**
 * Checks the declared parameters: one optional, untyped `focus` described as a string, and nothing
 * else (so every bad value reaches the tool, which answers invalid-input itself). DSH's compiled JSON
 * Schema (`{type: 'object', properties, required}`) or the per-property spec are both read.
 */
function assertFocusParameters(parameters) {
  const compiled = parameters?.type === 'object' && typeof parameters.properties === 'object'
  const props = compiled ? parameters.properties : parameters
  assert.deepEqual(Object.keys(props ?? {}), [HEARTBEAT.argument], 'the only parameter is focus: ' + show(parameters))
  const focus = props[HEARTBEAT.argument]
  assert.equal(focus.type, undefined, 'focus is untyped: ' + show(focus))
  assert.ok(!(compiled ? parameters.required?.includes(HEARTBEAT.argument) : focus.required === true), 'focus is optional: ' + show(parameters))
  assert.match(String(focus.description ?? ''), STRING_WORD, 'the description says focus is a string: ' + show(focus))
}

/** Writes a version-correct focus file under `home` directly (as another writer left it); returns its path. */
function writeFocusFile(home, focus) {
  const dir = path.join(home, HEARTBEAT.storeDir)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, HEARTBEAT.storeFile)
  fs.writeFileSync(file, JSON.stringify({ v: HEARTBEAT.storeVersion, focus }))
  return file
}

// ================================================================================================
// HB-EP-03 / HB-BVA-03: the tool.

row('HB-EP-03', 1, 'heartbeat_focus declares one optional untyped parameter, focus (described as a string), and nothing for the interval or limit', async (t) => {
  const s = await FocusScenarioHelper.open(t, ENABLED)
  const definition = s.w.tool()
  assert.equal(definition?.name, HEARTBEAT.tool, 'registered in the manager scope')
  assertFocusParameters(definition.parameters)
  assert.deepEqual([...s.w.global.tools.keys()], [], 'not global')
})
row('HB-EP-03', 2, 'a caller other than the manager gets not-manager and the focus is unchanged', async (t) => {
  const s = await FocusScenarioHelper.open(t, ENABLED)
  await s.setFocus(FIXTURE.focus)
  const result = await s.w.call({ [HEARTBEAT.argument]: FIXTURE.otherFocus }, s.w.foreignAgent())
  assert.deepEqual(result, { ok: false, code: CODE.notManager })
  const text = await s.nextText()
  assert.ok(text.includes(FIXTURE.focus) && !text.includes(FIXTURE.otherFocus), 'the focus is the manager\'s: ' + show(text))
})
row('HB-EP-03', 'invalid-args', 'malformed and non-object arguments cannot change focus or the armed timer', async (t) => {
  const s = await FocusScenarioHelper.open(t, ENABLED)
  await s.setFocus(FIXTURE.focus)
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  for (const { args, label } of FIXTURE.invalidArgs) assert.deepEqual(await s.w.call(args), { ok: false, code: CODE.invalidInput }, label)
  for (const { args, label } of FIXTURE.nonObjectArgs) assert.deepEqual(await s.nonObjectRefused(args), { ok: false, code: CODE.invalidInput }, label)
  const notice = await s.expectFire(INTERVAL_MS - HALF_MS, 'the original timer remains armed')
  assert.ok(notice.text.includes(FIXTURE.focus), 'the earlier focus stands')
})
row('HB-EP-03', 'focus-lifecycle', 'the notice names the tool with no focus, carries trimmed focus, and drops it when cleared', async (t) => {
  const s = await FocusScenarioHelper.open(t, ENABLED)
  assert.ok((await s.nextText()).includes(HEARTBEAT.tool), 'no focus yet: the instruction is there')
  await s.setFocus(FIXTURE.padded)
  assert.ok((await s.nextText()).includes(FIXTURE.padded.trim()), 'the trimmed focus is carried verbatim')
  await s.setFocus(FIXTURE.blank, '')
  const text = await s.nextText()
  assert.ok(text.includes(HEARTBEAT.tool) && !text.includes(FIXTURE.padded.trim()), 'cleared: ' + show(text))
})
row('HB-EP-03', 12, 'a storage failure returns focus-unavailable and never throws', async (t) => {
  const s = new FocusScenarioHelper(t)
  // A regular file where the row's folder would be: every write under it fails.
  fs.writeFileSync(path.join((await s.ensureLab()).home, HEARTBEAT.storeDir), FIXTURE.ascii)
  await s.open(ENABLED)
  const result = await s.w.call({ [HEARTBEAT.argument]: FIXTURE.focus })
  assert.deepEqual(result, { ok: false, code: CODE.focusUnavailable }, show(result))
})
for (const p of [
  { part: 3, label: '2000 astral code points after trimming', focus: FIXTURE.padded.replace(FIXTURE.padded.trim(), FIXTURE.astral.repeat(LIMIT.focusCodePoints)), ok: true },
  { part: 4, label: '2001 astral code points', focus: FIXTURE.astral.repeat(LIMIT.focusCodePoints + 1), ok: false },
]) {
  row('HB-BVA-03', p.part, `focus of ${p.label}: ${p.ok ? 'accepted' : 'invalid-input'}`, async (t) => {
    const s = await FocusScenarioHelper.open(t, ENABLED)
    if (p.ok) {
      await s.setFocus(p.focus)
      return assert.ok((await s.nextText()).includes(p.focus.trim()), 'the whole focus is carried')
    }
    assert.deepEqual(await s.w.call({ [HEARTBEAT.argument]: p.focus }), { ok: false, code: CODE.invalidInput })
    assert.ok(!(await s.nextText()).includes(FIXTURE.astral), 'nothing was saved')
  })
}
// A stored focus obeys the tool's limit; a longer one is unreadable, never truncated or rewritten.
for (const p of [
  { part: 5, label: 'exactly 2000 code points (1000 astral)', focus: FOCUS_AT_LIMIT, ok: true },
  { part: 6, label: '2001 code points', focus: FOCUS_AT_LIMIT + FIXTURE.ascii, ok: false },
]) {
  row('HB-BVA-03', p.part, `a stored focus file of ${p.label}: ${p.ok ? 'sent in full' : 'unreadable: no focus sent, logged, file left as it is'}`, async (t) => {
    const s = await FocusScenarioHelper.open(t, ENABLED)
    const file = writeFocusFile(s.lab.home, p.focus)
    const bytes = fs.readFileSync(file)
    const text = await s.nextText()
    if (p.ok) assert.ok(text.includes(p.focus) && !text.includes(HEARTBEAT.noFocusText), 'the whole stored focus is carried')
    else {
      assert.ok(text.includes(HEARTBEAT.noFocusText) && !text.includes(FIXTURE.astral), 'sent with no focus: ' + show(text.slice(0, 120)))
      assert.ok(s.w.linesWith(HEARTBEAT.focusUnreadableLog).length > 0, 'the unreadable focus is logged: ' + show(s.w.logs.slice(-3)))
    }
    assert.deepEqual(fs.readFileSync(file), bytes, 'the file is neither truncated nor rewritten')
  })
}

// ================================================================================================
// HB-INT / HB-UC-01: persistence and the end-to-end walk.

row('HB-INT', 1, 'the focus is saved under <home>/fishball-heartbeat/ and survives a row reload and a restart', async (t) => {
  const s = await FocusScenarioHelper.open(t, ENABLED)
  await s.setFocus(FIXTURE.focus)
  assert.ok(s.w.files().some((f) => f.startsWith(HEARTBEAT.storeDir + path.sep)), 'a file under fishball-heartbeat/: ' + show(s.w.files()))
  await s.w.configure(config(ROOMY + 1))
  assert.ok((await s.nextText()).includes(FIXTURE.focus), 'kept across a reload')
  await s.restart(INTERVAL_MS, config(ROOMY))
  assert.ok((await s.nextText()).includes(FIXTURE.focus), 'kept across a restart with the same home')
})
row('HB-UC-01', 'main', 'system flow over a real Session: real turn → heartbeats with the focus set each time → limit → cool → real turn → heartbeats resume', async (t) => {
  const s = await FocusScenarioHelper.open(t, config(LIMIT.maxMin + 1), { autoTurn: true })
  await s.w.turn(TURN.real)
  const first = await s.expectFire(INTERVAL_MS, 'idle → armed → fired (1)')
  assertNoticeShape(first)
  await s.setFocus(FIXTURE.focus)
  const second = await s.expectFire(INTERVAL_MS, 'heartbeat turn → armed → fired (2)')
  assert.ok(second.text.includes(FIXTURE.focus), 'the second heartbeat carries the focus set in the first heartbeat turn: ' + show(second.text))
  assert.notEqual(second.dedupeKey, first.dedupeKey, 'two idle gaps never share a dedupeKey')
  await s.setFocus(FIXTURE.otherFocus)
  await s.expectSilent('limit → cool')
  const third = await s.expectEnabled('real turn → armed again')
  assert.ok(third.text.includes(FIXTURE.otherFocus), 'the focus set at the limit is carried by the next heartbeat')
  assert.ok(![first.dedupeKey, second.dedupeKey].includes(third.dedupeKey), 'a new gap, a new key')
  // Every heartbeat turn admitted its notice text as a user/message in the real session.
  const admitted = s.w.session.snapshotEvents().filter((e) => e.type === DSH.event.userMessage && e.data.source?.pluginId === HEARTBEAT.name)
  assert.equal(admitted.length, s.w.notices.length, 'each notice became one heartbeat turn')
})

// ================================================================================================
// HB-INT 5–7: the store's write order (no row, no clock: the store module and real files).

/**
 * The focus store bound to the current DSH (the module instances the row uses), a home, and
 * `held(home)`: a store whose writeFile counts its calls and waits until the case releases it (then
 * the real writeFileAtomic runs) or refuses it (then it rejects).
 */
async function focusStores(t) {
  const [{ createFocusStore }, { writeFileAtomic }] = await Promise.all([importBound(HEARTBEAT.module.focus), importDsh(DSH.atomicWrite)])
  const dirs = new TempDirsHelper()
  t.after(() => dirs.removeAll())
  const root = dirs.make(FIXTURE.tempPrefix)
  const home = (name = FIXTURE.homeDir) => { const dir = path.join(root, name); fs.mkdirSync(dir); return dir }
  function held(dir) {
    let release, refuse
    const gate = new Promise((resolve, reject) => { release = resolve; refuse = () => reject(new Error(FIXTURE.writeRejectMessage)) })
    const writer = { calls: 0 }
    const writeFile = async (...args) => { writer.calls++; await gate; return writeFileAtomic(...args) }
    return { store: createFocusStore({ home: dir, writeFile }), writer, release, refuse }
  }
  /** Asserts `h`'s write reached its own writeFile and waits there. */
  const assertHeld = async (h) => assert.ok(await until(() => h.writer.calls === 1), 'the store\'s write went through its writeFile: ' + h.writer.calls + ' call(s)')
  return { createFocusStore, home, held, assertHeld }
}

/** Whether `promise` has settled, read without awaiting it. */
function settledState(promise) {
  const state = { done: false }
  promise.then(() => { state.done = true }, () => { state.done = true })
  return state
}

row('HB-INT', 5, 'focus writes to one file land in call order across stores: a later store\'s write waits for a held earlier one', async (t) => {
  const { createFocusStore, home, held, assertHeld } = await focusStores(t)
  const dir = home()
  const earlier = held(dir)
  // The same home spelled differently: the queue is the resolved focus file's.
  const later = createFocusStore({ home: dir + path.sep + '.' })
  const first = earlier.store.write(FIXTURE.olderFocus)
  const second = later.write(FIXTURE.newerFocus)
  const secondState = settledState(second)
  await assertHeld(earlier)
  assert.equal(secondState.done, false, 'the later write waits for the earlier one')
  earlier.release()
  await Promise.all([first, second])
  assert.equal(await later.read(), FIXTURE.newerFocus, 'the write accepted last wins')
  assert.equal(await earlier.store.read(), FIXTURE.newerFocus, 'both stores read it')
})
row('HB-INT', 6, 'a held focus write does not hold a store of another home', async (t) => {
  const { createFocusStore, home, held, assertHeld } = await focusStores(t)
  const earlier = held(home())
  const first = earlier.store.write(FIXTURE.olderFocus)
  await assertHeld(earlier)
  const other = createFocusStore({ home: home(FIXTURE.otherHome) })
  const otherState = settledState(other.write(FIXTURE.newerFocus))
  assert.ok(await until(() => otherState.done), 'the other home\'s write finished while the first is held')
  assert.equal(await other.read(), FIXTURE.newerFocus, 'the other home has its focus')
  earlier.release()
  await first
  assert.equal(await earlier.store.read(), FIXTURE.olderFocus, 'the held home has its own')
})
row('HB-INT', 7, 'a refused held focus write rejects to its caller only and the next write still lands', async (t) => {
  const { createFocusStore, home, held, assertHeld } = await focusStores(t)
  const dir = home()
  const earlier = held(dir)
  const later = createFocusStore({ home: dir })
  const first = earlier.store.write(FIXTURE.olderFocus)
  const second = later.write(FIXTURE.newerFocus)
  await assertHeld(earlier)
  earlier.refuse()
  await assert.rejects(first, { message: FIXTURE.writeRejectMessage }, 'the refused write rejects to its caller')
  await second
  assert.equal(await later.read(), FIXTURE.newerFocus, 'the next write landed')
})