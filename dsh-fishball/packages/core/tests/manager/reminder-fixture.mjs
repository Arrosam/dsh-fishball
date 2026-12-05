/**
 * Core's reminders in the in-process DSH of ./inproc.mjs (registration-free): the words of the R-FIX-CORE / R-FIX-CORE-2
 * / R3-CORE requirements, the schedule tools' results, and the sizing and delivery helpers the reminder suites share.
 *
 * The store (`<profile home>/fishball/reminders.json`) is bounded at 4,194,304 bytes of the whole file's UTF-8. A create
 * or update is refused `schedule-store-full` once its result would pass 90% of it (R-FIX-CORE-2: 3,774,873.6 bytes, so
 * 3,774,873 is the largest result a create or update may write); the rest is kept for delivery's bookkeeping.
 *
 * Exact sizes: the rows size the store through the tools only. Two reminders of one fixed shape (same title length,
 * same after_seconds, an ASCII prompt) measure what one more such reminder adds to the file; its prompt length then
 * sets the resulting file size to the byte. An update of a prompt changes the file by exactly the prompt's change.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { caseName } from 'fishball-test-helpers/cases'
import { sleep } from 'fishball-test-helpers/wait'
import { INPROC, eventually, openInproc, reminderClock } from './inproc.mjs'

export const name = (id, row, text) => caseName(id, row, text)
export const T = { timeout: 120000 }

/** Words of these rows (the requirements' codes and the schedule tool's parameters). */
export const RFIX = Object.freeze({
  storeFull: 'schedule-store-full',
  createSharePercent: 90,
  percent: 100,
  unavailable: 'schedule-unavailable',
  invalidRule: 'invalid_rule',
  ended: 'ended',
  source: 'schedule',
  tool: Object.freeze({ create: 'schedule_create', list: 'schedule_list', update: 'schedule_update', delete: 'schedule_delete' }),
  title: (i) => 'fbtest-rfix-rem-' + i,
  markerOf: (title) => 'FBTEST-RFIX-REMINDER-' + title,
  pending: '"pending"',
  /** A delay that never comes due within a case. */
  laterSeconds: 3600,
  /** Every minute (its first occurrence is at most 60 s away). */
  cron: Object.freeze({ expression: '* * * * *', time_zone: 'UTC' }),
  cronFireMs: 90_000,
  cronTimeout: Object.freeze({ timeout: 180_000 }),
})

/** Sizes of the R-FIX-CORE-2 rows: the fixed sizing shape, and BVA around the bound (89%, on it, + 1 byte, 91%). */
export const SIZE = Object.freeze({
  fillTitle: 'fbtest-rfix2-fill',
  fillRenamed: 'fbtest-rfix2-fixl',
  fillChar: 'x',
  growChar: 'y',
  seedPromptBytes: 1,
  /** The shortest whole-second delay; calendar time stays frozen until sizing completes. */
  dueSeconds: 1,
  updateStartPercent: 88,
  belowPercent: 89,
  abovePercent: 91,
  oneByte: 1,
  msPerSecond: 1000,
})
export const MAX = INPROC.store.maxBytes
export const percentOf = (percent) => Math.floor(MAX * percent / RFIX.percent)
/** The largest resulting store a create or update may write (R-FIX-CORE-2). */
export const CREATE_BOUND_BYTES = percentOf(RFIX.createSharePercent)

/** schedule tool result fields the rows read. */
export const codeOf = (r) => r.json?.code ?? r.json?.error?.code ?? (r.text.match(/"code"\s*:\s*"([^"]+)"/)?.[1])
export const listOf = (r) => (Array.isArray(r.json) ? r.json : r.json?.reminders ?? r.json?.tasks ?? [])
export const listed = async (w) => listOf(await w.tool(RFIX.tool.list, {}))
export const listedTitles = async (w) => (await listed(w)).map((e) => e.title)
export const storeText = (w) => (fs.existsSync(w.storeFile()) ? fs.readFileSync(w.storeFile(), 'utf8') : '')
export const fileBytes = (w) => fs.statSync(w.storeFile()).size
export const accepted = (r, what) => assert.equal(codeOf(r), undefined, what + ' was refused: ' + r.text.slice(0, 200))
export const refusedFull = (r, what) => assert.equal(codeOf(r), RFIX.storeFull, what + ' was not refused ' + RFIX.storeFull + ': ' + r.text.slice(0, 200))
/** A refusal wrote nothing: the file's bytes are the same as before. */
export const assertUnchanged = (w, before) => assert.ok(fs.readFileSync(w.storeFile()).equals(before), 'the refused change wrote the store')
/** Every schedule tool's error code, in the order list, create, update, delete. */
export async function codesOf(w) {
  const results = [
    await w.tool(RFIX.tool.list, {}),
    await w.tool(RFIX.tool.create, { title: RFIX.title('new'), prompt: 'p', after_seconds: RFIX.laterSeconds }),
    await w.tool(RFIX.tool.update, { id: 'fbtest-none', title: 'x' }),
    await w.tool(RFIX.tool.delete, { id: 'fbtest-none' }),
  ]
  return results.map(codeOf)
}
export const UNAVAILABLE = Object.freeze([RFIX.unavailable, RFIX.unavailable, RFIX.unavailable, RFIX.unavailable])

/** A one-shot reminder `seconds` from now with a prompt marker; returns the marker. */
export async function oneShot(w, title, seconds = 1) {
  const marker = RFIX.markerOf(title)
  accepted(await w.tool(RFIX.tool.create, { title, prompt: marker, after_seconds: seconds }), 'harness: the one-shot create')
  return marker
}
/** `marker` is admitted exactly once (and stays so for a quiet spell). */
export async function admittedOnce(w, marker, wait = eventually) {
  assert.ok(await wait(async () => (await w.admissions(marker)).length >= 1), 'the reminder was not admitted')
  await sleep(INPROC.wait.quietMs * 2)
  const admissions = await w.admissions(marker)
  assert.equal(admissions.length, 1, 'admissions')
  return admissions[0]
}
/** A model hook holding the turn carrying `needle` (and nothing else) until released or stopped. */
export function busyOn(needle) {
  const reached = Promise.withResolvers()
  const released = Promise.withResolvers()
  let held = false
  return {
    onRequest: async (options) => {
      if (held || !JSON.stringify(options.messages ?? []).includes(needle)) return undefined
      held = true
      reached.resolve()
      const aborted = new Promise((resolve) => options.signal?.addEventListener('abort', () => resolve('aborted'), { once: true }))
      return Promise.race([released.promise.then(() => undefined), aborted])
    },
    reached: reached.promise,
    release: () => released.resolve(),
  }
}
export const userTurn = (w, agent, text) => agent.followup(w.p[INPROC.llm].freezeMessage({ id: 'fbtest-rfix-busy-' + Math.random().toString(36).slice(2), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }))
/** A world whose manager is held busy in a user turn (released at teardown first); ¤prepare(w)¤ runs before the turn. */
export async function busyWorld(t, prepare = async () => {}) {
  const busy = busyOn(INPROC.busyText)
  const w = await openInproc(t, { reminders: true, onRequest: busy.onRequest })
  const prepared = await prepare(w)
  w.defer(() => busy.release())
  userTurn(w, await w.activate(), INPROC.busyText)
  await busy.reached
  return { w, busy, prepared }
}

/** A reminder of the fixed sizing shape with an ASCII prompt of `promptBytes`; returns `{id, prompt, r}`. */
export async function createFill(w, promptBytes, title = SIZE.fillTitle) {
  const prompt = SIZE.fillChar.repeat(promptBytes)
  const r = await w.tool(RFIX.tool.create, { title, prompt, after_seconds: RFIX.laterSeconds })
  return { id: r.json?.id, prompt, r }
}
/** Measures what one more sizing reminder adds to the file (two seeds), then offers a create and a prompt update to an exact size. */
export async function sizer(w) {
  accepted((await createFill(w, SIZE.seedPromptBytes)).r, 'harness: the first seed')
  const afterFirst = fileBytes(w)
  accepted((await createFill(w, SIZE.seedPromptBytes)).r, 'harness: the second seed')
  const perSeed = fileBytes(w) - afterFirst
  return {
    /** A create whose resulting file would be exactly `target` bytes. */
    createTo(target) {
      const promptBytes = SIZE.seedPromptBytes + target - fileBytes(w) - perSeed
      assert.ok(promptBytes >= SIZE.seedPromptBytes, 'harness: the store is already too large for a create to ' + target)
      return createFill(w, promptBytes)
    },
    /** An update of `fill`'s prompt whose resulting file would be exactly `target` bytes. */
    updateTo(fill, target) {
      const delta = target - fileBytes(w)
      const prompt = delta >= 0 ? fill.prompt + SIZE.growChar.repeat(delta) : fill.prompt.slice(0, delta)
      return w.tool(RFIX.tool.update, { id: fill.id, prompt })
    },
  }
}
/** Fills the store with creates to exactly the 90% boundary. */
export async function fillToBound(w, size) {
  const fill = await (size ?? await sizer(w)).createTo(CREATE_BOUND_BYTES)
  accepted(fill.r, 'harness: the create to the 90% boundary')
  assert.equal(fileBytes(w), CREATE_BOUND_BYTES, 'harness: the store is not exactly at the 90% boundary')
  return fill
}
/** The tasks listed in a restarted world on the same root (state across a restart). */
export async function listedAfterRestart(t, w) {
  await w.close()
  return listed(await openInproc(t, { root: w.root, reminders: true }))
}

/** Calendar time frozen for a one-shot of SIZE.dueSeconds; `makeDue()` advances it. */
export const oneShotClock = (t, w) => reminderClock(t, w, SIZE.dueSeconds * SIZE.msPerSecond)
/** Advance only after verifying the real store and manager are still in their pre-due state at the 90% boundary. */
export async function makeOneShotDue(clock, w, title, marker) {
  const item = (await listed(w)).find((entry) => entry.title === title)
  assert.ok(Date.parse(item?.scheduledAt) > Date.now(), 'harness: the one-shot is not still in the future')
  assert.equal((await w.admissions(marker)).length, 0, 'the one-shot was admitted before its deadline')
  assert.equal(storeText(w).includes(RFIX.pending), false, 'the one-shot was recorded pending before its deadline')
  assert.equal(fileBytes(w), CREATE_BOUND_BYTES, 'harness: the store is not exactly at the 90% boundary')
  clock.makeDue()
}
/**
 * A store above 90%: creates fill it to exactly the boundary, then a one-shot comes due while the manager is busy, so
 * its pending occurrence is recorded on top. The busy turn is held until released.
 */
export async function aboveBound(t, row) {
  const { w, busy, prepared: clock } = await busyWorld(t, (world) => oneShotClock(t, world))
  const dueTitle = 'fbtest-rfix2-due-' + row
  const marker = await oneShot(w, dueTitle, SIZE.dueSeconds)
  const size = await sizer(w)
  const fill = await fillToBound(w, size)
  await makeOneShotDue(clock, w, dueTitle, marker)
  assert.ok(await clock.eventually(() => storeText(w).includes(RFIX.pending)), 'the due occurrence was not recorded pending in a store at 90%')
  assert.ok(fileBytes(w) > CREATE_BOUND_BYTES, 'harness: the pending record did not take the store above 90%')
  return { w, busy, size, fill, dueTitle, marker, clock }
}
