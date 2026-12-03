// Synthetic data in the actual DSH JSON unit layout; no data from a DSH profile.
import { FIXTURE, MODEL, MS_PER_SECOND, STATUS, STORE, TARGET } from './constants.mjs'

export const MIGRATION = Object.freeze({
  v1: STORE.domain,
  v2: 'fishball_task_scopes_v2',
  unitVersion: 1,
  sourceRevision: 977,
  destinationRevision: 503,
  zone: 'UTC',
  watching: 'watching',
  pause: Object.freeze({ at: FIXTURE.stamp }),
  blockReason: 'Wait for the child to finish',
  note: 'Original note: keep café ☕ and the newline.\nSecond line.',
  oldWakeText: 'Do not redeliver this synthetic v2 wake',
})
const stamp = { createdAt: FIXTURE.stamp, updatedAt: FIXTURE.stamp }
const task = (number, title, fields = {}) => ({
  id: FIXTURE.oldId(number), parentId: null, title, note: '', status: STATUS.todo,
  progress: FIXTURE.startProgress, version: 1, ...stamp, ...fields,
})
const parent = task(2, 'V2 parent', {
  status: STATUS.blocked, progress: FIXTURE.progress, note: MIGRATION.note, version: 5,
  block: { id: 'b_fbtest_child', reason: MIGRATION.blockReason, hook: { kind: 'task', taskId: FIXTURE.oldId(3) } },
})
export const TASK = Object.freeze({
  stale: task(1, 'Stale v1 task'),
  parent,
  child: task(3, 'V2 worker', { parentId: parent.id, status: STATUS.inProgress, progress: FIXTURE.oldProgress }),
  review: task(4, 'V2 review', {
    parentId: parent.id, status: STATUS.awaitingReview, progress: FIXTURE.otherProgress, note: 'Review notes',
    review: { id: 'r_fbtest_review', createdAt: FIXTURE.stamp, resultSummary: 'Synthetic result', whatToReview: 'Inspect the result' },
  }),
  watching: task(5, 'V2 watch', { status: MIGRATION.watching, note: 'Watch notes' }),
  done: task(6, 'V2 done', { status: STATUS.done, progress: FIXTURE.fullProgress }),
  dropped: task(7, 'V2 dropped', { status: STATUS.dropped }),
  todo: task(8, 'V2 todo', { hold: true }),
})
export const MEMO = { id: FIXTURE.oldMemoId, text: 'V2 memo: café ☕\nKeep this second line.', ...stamp }
const binding = (label, taskId, target, fields = {}) => ({
  bindingId: 'b_fbtest_' + label, taskId, targetId: target.targetId, endpointEpoch: target.endpointEpoch,
  sessionId: 'fbtest-session-' + label, title: 'Worker ' + label, attachedAt: FIXTURE.stamp,
  endedAt: null, endReason: null, ...fields,
})
export const BINDING = Object.freeze({
  managed: binding('managed', TASK.child.id, TARGET.a, { work: { assignmentId: 'asg-fbtest-v2' } }),
  invalid: binding('invalid', TASK.child.id, TARGET.a, { sessionId: null }),
  missing: binding('missing', TASK.child.id, TARGET.a),
  oldEpoch: binding('old_epoch', TASK.child.id, { ...TARGET.a, endpointEpoch: TARGET.b.endpointEpoch }, { sessionId: 'fbtest-session-managed' }),
  disconnected: binding('disconnected', TASK.review.id, TARGET.b),
  ended: binding('ended', TASK.child.id, TARGET.a, { endedAt: FIXTURE.stamp, endReason: 'detached' }),
  closedTask: binding('closed', TASK.done.id, TARGET.a),
})
const routine = {
  maxWakesPerDay: 1, minIntervalSeconds: null, durationSeconds: FIXTURE.routineSeconds,
  startAt: FIXTURE.stamp, expiresAt: FIXTURE.stamp + FIXTURE.routineSeconds * MS_PER_SECOND, period: 1,
}
const doc = (fields = {}) => ({
  revision: MIGRATION.destinationRevision, tasks: [], memos: [], bindings: [], routines: {}, wakes: {},
  stops: null, heldStop: null, outbox: [], receipts: [], paused: null, updater: { model: null },
  timeZone: MIGRATION.zone, imported: null, cutover: { state: 'empty', at: FIXTURE.stamp }, cutoverBlocked: null, activity: {}, ...fields,
})
export const SOURCE = doc({
  revision: MIGRATION.sourceRevision,
  tasks: Object.entries(TASK).filter(([key]) => key !== 'stale').map(([, value]) => value),
  memos: [MEMO], bindings: Object.values(BINDING),
  routines: { [TASK.child.id]: routine }, archivedRoutines: { [TASK.done.id]: routine },
  wakes: { [TASK.child.id]: { lastAt: FIXTURE.stamp } },
  reminders: [], watches: [], causes: [], migrationConflicts: [],
  migration: { source: MIGRATION.v1, sourceRevision: MIGRATION.destinationRevision, at: FIXTURE.stamp },
  boardHost: null, boardOrigins: null, paused: MIGRATION.pause,
  outbox: [{ noticeId: 'n_fbtest_v2', taskIds: [TASK.child.id], text: MIGRATION.oldWakeText, wake: true }],
  updater: { model: MODEL },
})
export const EMPTY_SOURCE = { ...SOURCE, tasks: [], memos: [], bindings: [], routines: {}, wakes: {}, archivedRoutines: {}, outbox: [] }
export const DESTINATION = doc({ tasks: [TASK.stale] })

// CRLF, tabs and trailing whitespace make a reserialized copy fail the byte-for-byte backup oracle.
export function unitBytes(name, global, unit = { name, version: MIGRATION.unitVersion }) {
  return Buffer.from(JSON.stringify({ unit, global, tables: {} }, null, '\t').replaceAll('\n', '\r\n') + '\r\n  \r\n')
}
