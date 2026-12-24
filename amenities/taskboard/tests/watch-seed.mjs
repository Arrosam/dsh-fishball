/**
 * A seeded watch arm (split task A02, the lead's requirements of 2026-12-19): only a watching card's own task Session
 * may arm it (taskboard_watch_own), so main's taskboard_update {status watching, watch {hookId}} cannot arm a fixture's
 * card any more, and taskDone watches have no arming tool at all. Rows whose subject is NOT arming (fires, wakes, caps, dependencies, owner moves) seed the persisted
 * armed state instead: the stored card carries the arm a write would have stored. The arm is built by the board's own
 * pure definitions (src/watches.js saveWatch and armWatch, src/input.js revisedTask), so the seeded card passes the
 * store's strict reader; the card is left unbound, as the rows' wakes to main expect. The arming rule itself is
 * proved by a02-watch-own.test.mjs.
 */
import { revisedTask } from '../src/input.js'
import { armWatch, saveWatch } from '../src/watches.js'
import { addTasks } from '../src/board.js'
import { snapshotOf } from '../src/procedures.js'
import { WORK_BRIEF } from './work-brief.mjs'

/** What the board's view shows of the stored old watch `watch`: no ids, no evidence; its due time only while it is armed. */
export const shownOldWatch = ({ state, title, kind, dueAt, firedAt }) => ({
  model: 'old', state, title, kind, ...(state === 'armed' && dueAt !== undefined ? { dueAt } : {}), ...(firedAt === undefined ? {} : { firedAt }),
})

/** The status an armed watching card has. */
const ARMED_STATUS = 'watching'

/**
 * The board `doc` with the card `taskId` armed: with a new definition saved from `output`, or with the saved
 * definition `hookId`; `sourceTaskId` is a taskDone watch's source. `at` is the write's clock, `newId(prefix)` makes
 * ids, `maxHooks` the saved-definition cap (omitted: its default). Throws the board's refusal for an arm it refuses.
 * Answers {doc, hook, task} (task: the armed card).
 */
export function seedArm(doc, taskId, { output, hookId, sourceTaskId }, { at, newId, maxHooks }) {
  let next = doc
  let hook
  if (output !== undefined) ({ doc: next, hook } = saveWatch(doc, output, { at, newId, ...(maxHooks === undefined ? {} : { maxHooks }) }))
  else hook = (doc.watchHooks ?? []).find(({ id }) => id === hookId)
  if (hook === undefined) throw new Error('fbtest seedArm: no saved definition ' + hookId)
  const card = next.tasks.find(({ id }) => id === taskId)
  if (card === undefined) throw new Error('fbtest seedArm: no card ' + taskId)
  const watch = armWatch(next, card, { hookId: hook.id, ...(sourceTaskId === undefined ? {} : { taskId: sourceTaskId }) }, { at, newId })
  const task = revisedTask(card, { status: ARMED_STATUS, watch }, at)
  return { doc: { ...next, tasks: next.tasks.map((t) => (t.id === taskId ? task : t)) }, hook, task }
}

/**
 * Legacy-fixture fixture: new watching cards are watches with a prompt (docs/design/simple-watch) and
 * refuse legacy arms, but tests of the existing armed legacy engine still need a schema-less watching card in the
 * stored board. Build the card through the board's own work add (so the strict reader and caps accept it), then
 * stamp it watching; no model tool creates a legacy watching card any more.
 */
export function seedLegacyWatching(doc, fields, { at, newId, maxOpen, project } = {}) {
  const added = addTasks(doc, { ...(project === undefined ? {} : { project }), tasks: [{ ...WORK_BRIEF, ...fields, kind: 'work', status: 'in_progress' }] }, at, newId, maxOpen)
  const card = added.doc.tasks.find((task) => task.id === added.created[0].id)
  // A legacy watching card's procedure stays unopened until its own session starts work; the work-add shape opened it.
  const procedure = fields.procedure === undefined ? undefined
    : snapshotOf(added.doc, added.project.id, fields.procedure, newId, 'procedure', false)
  const task = { ...card, kind: 'watching', status: 'watching', ...(procedure === undefined ? {} : { procedure }) }
  const next = { ...added.doc, tasks: added.doc.tasks.map((item) => (item.id === task.id ? task : item)) }
  return { doc: next, task, created: added.created, project: added.project }
}
