// Shared fixtures for the Watch redesign re-audit regression tests (tests only).
import assert from 'node:assert/strict'
import { activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, NOW, SCHEDULED_AT } from './watch-slice-a/helpers.mjs'

export { activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, NOW, SCHEDULED_AT }

export const ok = (result, label) => assert.equal(result?.ok, true, label + ': ' + JSON.stringify(result))
export const failed = (result, label) => assert.equal(result?.ok, false, label + ': ' + JSON.stringify(result))

/** Stored pending intents, accepting both the current queue and the legacy single notification slot. */
export function pendingIntentsOf(watch) {
  if (Array.isArray(watch?.pending?.notifications)) return watch.pending.notifications
  return watch?.pending?.notification ? [watch.pending.notification] : []
}

/** Race one coordinator call against a hard deadline so a hung Host fake fails promptly instead of hanging the run. */
export async function withDeadline(promise, ms, label) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error((label || 'operation') + ' did not settle within ' + ms + 'ms')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export const LEGACY_ARM = Object.freeze({
  id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000,
})
export const LEGACY_HOOK = Object.freeze({ id: 'wh_legacy', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 })

/** A real coordinator harness over a board whose one legacy watching task can be converted. */
export async function legacyTaskHarness(t, opts = {}) {
  const base = await coordinatorHarness(t)
  const taskId = await base.addWork(opts.taskTitle ?? 'Legacy convert task')
  const doc = clone(base.doc())
  const legacyTitle = opts.taskTitle ?? 'Legacy convert task'
  const card = doc.tasks.find((task) => task.id === taskId)
  Object.assign(card, {
    kind: 'watching', status: 'watching', title: legacyTitle, note: opts.taskNote ?? 'legacy note',
    watch: clone(opts.arm ?? LEGACY_ARM),
  })
  doc.watchHooks = [clone(opts.hook ?? LEGACY_HOOK)]
  const h = await coordinatorHarness(t, { ...opts, doc })
  return { h, taskId }
}

/**
 * Build the stale-adoption precondition through the real convert path: a legacy task with a durable
 * watchConversions intent and an OLD marker schedule left in the Host catalog after a failed board
 * commit whose delete also failed. The stable watchId/scheduleId are the ones the old entry carries.
 */
export async function staleConversionFixture(t, opts = {}) {
  const oldInput = opts.oldWatch ?? makeWatchInput({
    schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '21:00' }, timeZone: 'Pacific/Auckland' },
    waitFor: 'OLD waitFor: waiting for the old reply',
    lookIn: { sources: ['gmail:personal'], guidance: 'OLD search guidance' },
    replyCriteria: 'OLD reply criteria',
    stop: { whenReplyReceived: true },
  })
  const oldTitle = opts.oldTitle ?? 'Legacy stale title'
  const oldNote = opts.oldNote ?? 'old legacy note'
  let failDeletes = true
  const { h, taskId } = await legacyTaskHarness(t, {
    ...opts,
    editFailAt: (attempt, request) => (typeof opts.editFailAt === 'function' ? opts.editFailAt(attempt, request) : false)
      || (failDeletes && request?.action === 'delete'),
  })
  const version = h.task(taskId).version
  const originalCreate = h.schedule.create.bind(h.schedule)
  let bumped = false
  h.schedule.create = async (...args) => {
    const created = await originalCreate(...args)
    if (!bumped) {
      bumped = true
      await h.seedDocChange((current) => ({
        ...current,
        tasks: current.tasks.map((task) => (task.id === taskId ? { ...task, version: task.version + 1 } : task)),
      }))
    }
    return created
  }
  const first = await h.convert({ id: taskId, title: oldTitle, note: oldNote, watch: oldInput, expectedVersion: version })
  failed(first, 'precondition: stale convert fails at commit')
  failDeletes = false
  h.schedule.create = originalCreate
  const intent = Object.values(h.doc().watchConversions ?? {}).find((item) => item?.taskId === taskId)
  assert.ok(intent, 'precondition: durable watchConversions intent exists')
  assert.equal(typeof intent.scheduleId, 'string', 'precondition: intent records the created schedule id')
  const oldEntry = clone(h.records.get(intent.scheduleId))
  assert.ok(oldEntry, 'precondition: old marker schedule exists in Host catalog')
  assert.equal(oldEntry.title, oldTitle)
  assert.equal(h.task(taskId).watch?.schema, undefined, 'precondition: board task remains legacy')
  return {
    h, taskId, oldInput, oldTitle, oldNote, watchId: intent.watchId, scheduleId: intent.scheduleId, oldEntry,
  }
}

/** A fresh watch used only as a public-API oracle for the Host title/prompt/rrule of a definition. */
export async function scheduleOracle(t, { title, note, input }) {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(input, { title, ...(note === undefined ? {} : { note }) })
  ok(out, 'oracle watch creation')
  const watch = h.watch(out.created[0].id)
  const entry = clone(h.records.get(watch.hostSchedule.scheduleId))
  return { entry, watchId: watch.id }
}

export function markerLine(watchId) {
  return '[fishball-watch] watch_id=' + watchId
}

export function pendingReportIds(watch) {
  return pendingIntentsOf(watch).map((intent) => intent.reportId)
}

/** A bounded wait that resolves or rejects exactly like the operation, for tests that need elapsed timing. */
export async function timed(promise, ms, label) {
  const started = Date.now()
  const result = await withDeadline(promise, ms, label)
  return { result, elapsed: Date.now() - started }
}
