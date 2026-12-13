/**
 * The one-time, board-preserving v3.2 → v4 migration (docs/design/taskboard-v4 §6 and the owner's final answers,
 * 2026-12-09). The v3.2 file is first copied to a byte-checked .bak beside it; it is never deleted or written, so a
 * downgrade reopens the pre-v4 board. A failure leaves the board unavailable and migrates nothing.
 */
import { copyFile, readFile, stat } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import path from 'node:path'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { HOST } from './constants/host.js'
import { ID, LIMITS, MIGRATION, STORE } from './constants/persistence.js'
import { ACTIVITY } from './constants/presentation.js'
import { isClosed, STATUS, TASK_KIND, WATCH_STATE } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { isRecord, refusal } from './input.js'
import { isActive, rememberNotice, sessionsOf, unitOf, unitSessions, withActivity } from './tasks.js'
import { answered, boardEvent, boardEventKey } from './board-context.js'
import { awaitsFishball } from './wake.js'
import { BLOCK, HOOK } from './blocks.js'
import { rearmed } from './procedures.js'
import { WATCH_KIND, watchNoticeCurrent } from './watches.js'
const { todo: TODO, watching: WATCHING } = MIGRATION.legacy

/** A v3.2 procedure without todo: every todo step is in_progress (run, note and workers kept). */
function withoutTodo(procedure, count) {
  if (!procedure) return procedure
  const stages = procedure.stages.map(({ steps }) => ({
    steps: steps.map((step) => (step.status === TODO ? (count(), { ...step, status: STATUS.inProgress }) : step)),
  }))
  return { ...procedure, stages }
}

/** An arm as v4 keeps it: the same arm, minus an in-flight poll attempt (its check is not resumed). */
const keptArm = ({ attemptId: _attempt, ...watch }) => watch
/** A title bounded like any task title (code points), for the split's new watching task. */
const bounded = (text, max) => [...text].slice(0, max).join('')
/** The task an armed taskDone watch waits to see done. */
const awaitedDone = ({ watch }) => (watch?.state === WATCH_STATE.armed && watch.kind === WATCH_KIND.taskDone ? watch.taskId : undefined)

/**
 * The v4 document built from a v3.2 one, and a report of what changed per row. Pure: `at` and `newId` come from the caller.
 * @returns {{doc, report: {todo, steps, watching, split, fired, unchanged}}}
 */
export function migrateV32(old, at, newId) {
  const report = { todo: 0, steps: 0, watching: 0, split: 0, fired: 0, unchanged: 0 }
  // A v3.2 watching task keeps its work ID (the split below) while a session works on it, or while another task's
  // taskDone watch waits for it: a watching task is never done, so that watch could never fire (review 2026-12-12).
  const keepsWork = new Set([...old.bindings.filter(isActive).map((binding) => binding.taskId), ...old.tasks.map(awaitedDone).filter(Boolean)])
  const arms = new Map()
  const lines = []
  const tasks = []
  for (const original of old.tasks) {
    const { watch, ...task } = { ...original, kind: TASK_KIND.work, procedure: withoutTodo(original.procedure, () => { report.steps += 1 }) }
    if (task.procedure === undefined) delete task.procedure
    if (original.status === TODO) {
      report.todo += 1
      tasks.push({ ...task, status: STATUS.inProgress, migratedFrom: TODO })
      lines.push([task.id, TODO, STATUS.inProgress])
    } else if (original.status === WATCHING && !keepsWork.has(original.id)) {
      // No live session and no watch waiting for it to be done: it becomes the watching task, with the same arm (pending watch notices keep their identity).
      report.watching += 1
      // Its procedure, the reaction, is made ready for the next fire as a re-arm makes it.
      tasks.push({ ...task, kind: TASK_KIND.watching, ...(task.procedure ? { procedure: rearmed(task.procedure) } : {}), ...(watch ? { watch: keptArm(watch) } : {}) })
      lines.push([task.id, WATCHING, TASK_KIND.watching + ' task'])
    } else if (original.status === WATCHING) {
      // A live session or an awaiting taskDone watch: the work stays here, blocked on a new watching task that takes over
      // the arm. Its arm firing unblocks this work; only this work's own done fires that taskDone watch.
      report.split += 1
      const watcher = {
        id: newId(ID.task), kind: TASK_KIND.watching, project_id: task.project_id,
        title: bounded(MIGRATION.splitTitle + (watch?.title ?? task.title), LIMITS.titleChars.max), note: '', status: STATUS.watching,
        ...(watch ? { watch: keptArm(watch) } : {}), version: LIMITS.firstVersion, createdAt: at, updatedAt: at,
      }
      if (watch) arms.set(watch.id, watcher.id)
      const block = { id: newId(BLOCK.idPrefix), reason: bounded(MIGRATION.splitReason(watch?.title ?? task.title), BLOCK.reasonChars.max), hook: { kind: HOOK.dependency, taskId: watcher.id } }
      tasks.push({ ...task, status: STATUS.blocked, block, statusAt: at }, watcher)
      lines.push([task.id, WATCHING, STATUS.blocked], [watcher.id, WATCHING, TASK_KIND.watching + ' task'])
    } else {
      // A fired watch stays in the activity; a work task has no arm in v4.
      if (watch) report.fired += 1
      else report.unchanged += 1
      tasks.push(task)
    }
  }
  // A notice of an arm that moved to a split's watching task names that task.
  const remap = (item) => arms.has(item.watchId) ? { ...item, taskIds: [arms.get(item.watchId)] } : item
  const outbox = old.outbox.map((item) => item.causes ? { ...item, causes: item.causes.map(remap) } : remap(item))
  // Wake streaks count from one again; the last wake and a standing owner instruction are kept.
  const wakes = Object.fromEntries(Object.entries(old.wakes).map(([id, { streak: _streak, ...wake }]) => [id, wake]))
  let doc = { ...old, tasks, outbox, wakes }
  for (const [taskId, from, to] of lines) doc = withActivity(doc, taskId, ACTIVITY.status, MIGRATION.activity(from, to), at)
  return { doc, report }
}

/**
 * On the first v4 start (no `migration` stamp on a still-empty v4 board): back up the v3.2 file beside it, verify
 * the copy byte for byte, migrate, and commit once with the stamp. No v3.2 file: only the stamp. A later start never
 * migrates again. Nothing here starts, stops or messages a session.
 */
export async function migrateBoard(ctx, store, now, newId) {
  const current = store.read()
  if (current.migration != null) return
  const stamp = (migration) => store.change((doc) => ({ doc: { ...doc, migration } }))
  if (current.revision !== STORE.emptyRevision) return void await stamp({ from: null, at: now() })
  const home = ctx.get(HOST.profileContext)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw refusal(CODE.unavailable)
  const root = path.join(home, STORE.directory)
  if (!(await stat(root)).isDirectory()) throw refusal(CODE.unavailable)
  const source = path.join(root, STORE.previous + STORE.extension)
  let bytes
  try { bytes = await readFile(source) } catch (error) {
    if (error?.code !== MIGRATION.missing) throw error
    return void await stamp({ from: null, at: now() })
  }
  const at = now()
  const backup = path.join(root, MIGRATION.backup(STORE.previous, at))
  // Never over an earlier backup; a copy that does not read back identical stops the migration.
  await copyFile(source, backup, fsConstants.COPYFILE_EXCL)
  if (!(await readFile(backup)).equals(bytes)) throw refusal(CODE.unavailable)
  const old = JSON.parse(bytes.toString())?.global
  if (!isRecord(old) || !Array.isArray(old.tasks)) throw refusal(CODE.unavailable)
  const { doc, report } = migrateV32(old, at, newId)
  // The store's strict v4 reader validates the result before it is written (store.js assertDoc).
  await store.change(() => ({ doc: { ...doc, migration: { from: MIGRATION.from, at, report, backup: path.basename(backup) } } }))
}

const LEGACY = Object.freeze({
  name: STORE.domain,
  member: (key, index) => JSON.stringify([key, index]),
  uncertain: 'board-notice-ownership-unknown',
})

/** Split even frozen batches by original position, never by the subset still standing today. */
function causesOf(item, key) {
  if (typeof item.noticeId !== 'string' || !item.noticeId || typeof item.wake !== 'boolean') throw refusal(CODE.unavailable)
  return (item.causes ?? [item]).map((cause, index) => {
    const { text, taskIds = [], stepId, watchId, closed, instruction, entry, context } = cause
    if (typeof text !== 'string' || !Array.isArray(taskIds)) throw refusal(CODE.unavailable)
    const noticeId = item.causes ? LEGACY.member(key, index) : key
    const wake = item.wake && !context
    return { noticeId, taskIds, text, wake, ...(stepId ? { stepId } : {}), ...(watchId ? { watchId } : {}),
      ...(closed ? { closed } : {}), ...(instruction ? { instruction } : {}),
      ...(entry && wake ? { entry, units: [{ id: stepId ?? taskIds[0], edge: noticeId }] } : {}) }
  })
}

/** Unknown workers defer to the bound source; only a known withdrawal is dropped here. */
function standing(doc, cause, stateOf) {
  if (!cause.wake || !cause.taskIds.length) return true
  return cause.taskIds.some((id) => {
    const task = doc.tasks.find((item) => item.id === id)
    if (!task || !watchNoticeCurrent(cause, task)) return false
    if (cause.closed) return task.status === STATUS.done
    if (isClosed(task)) return false
    if (!cause.entry && !cause.instruction) return true
    const unit = unitOf(task, cause.stepId)
    return unit && awaitsFishball(task, unit) && !answered(unitSessions(task, unit, sessionsOf(doc, id, stateOf)))
  })
}

/**
 * Run after migrateBoard and the journal import, before any binding or board write. journal(key)
 * reports true (already owned), false (definitely unsent), or null (quarantine). pendingOwned
 * distinguishes a still-unsettled journal copy from a terminal one. Only the queue coordinator
 * may authorize cleanup, including after a crash between its commit and the board's.
 */
export async function importBoardFacts(store, { migration, journal, pendingOwned, stateOf }) {
  const original = store.read()
  if (original.facts) return
  const notices = original.outbox.map((item) => {
    const key = boardEventKey(item.noticeId)
    return { key, causes: causesOf(item, key) }
  })
  async function collect() {
    const events = []
    const quarantined = []
    for (const { key, causes } of notices) {
      const owned = await journal(key)
      if (owned === true) continue
      if (owned !== false) {
        quarantined.push({ legacyId: key, reason: LEGACY.uncertain })
        continue
      }
      for (const cause of causes) if (standing(original, cause, stateOf)) {
        events.push({ legacyId: key, event: { ...boardEvent(cause), origin: WAKE_ORIGIN.board } })
      }
    }
    return { events, quarantined }
  }
  async function cleanup({ mapping, quarantined }) {
    const imported = new Set(mapping.map(({ key }) => key))
    const split = new Set(mapping.map(({ legacyId }) => legacyId))
    const uncertain = new Set(quarantined.map(({ legacyId }) => legacyId))
    const { outbox: _retired, stops: _stops, heldStop: _held, ...board } = original
    let doc = { ...board, facts: {}, legacy: {}, quarantine: {} }
    for (const { key, causes } of notices) {
      // Journal-owned copies already have one identity, not one per cause. Keep only their
      // source references for the final validity check; never enqueue their text again.
      const pending = !split.has(key) && !uncertain.has(key) && await pendingOwned(key)
      if (uncertain.has(key)) doc.quarantine[key] = causes
      if (pending) doc.legacy[key] = causes.map(({ noticeId, ...ref }) => ref.units
        ? { ...ref, units: ref.units.map(({ id }) => ({ id, edge: key })) } : ref)
      for (const cause of causes) {
        if (!imported.has(cause.noticeId) && !standing(original, cause, stateOf)) continue
        if (!pending && !imported.has(cause.noticeId) && cause.closed) continue
        doc = rememberNotice(doc, pending ? { ...cause, noticeId: key } : cause)
      }
    }
    await store.change((current) => {
      if (current.facts) return {}
      if (current.revision !== original.revision) throw refusal(CODE.unavailable)
      return { doc }
    })
  }
  return migration.importSource({ name: LEGACY.name, collect, cleanup })
}
