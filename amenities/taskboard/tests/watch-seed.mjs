/**
 * A seeded watch arm (split task A02, the lead's requirements of 2026-12-19): only a watching card's own task Session
 * may arm it (taskboard_watch_own), so neither main's taskboard_update {status watching, watch {hookId}} nor
 * taskboard_write_watch_hook {taskId} can arm a fixture's card any more, and poll or taskDone watches have no arming
 * tool at all. Rows whose subject is NOT arming (fires, wakes, caps, dependencies, owner moves) seed the persisted
 * armed state instead: the stored card carries the arm a write would have stored. The arm is built by the board's own
 * pure definitions (src/watches.js saveWatch and armWatch, src/input.js revisedTask), so the seeded card passes the
 * store's strict reader; the card is left unbound, as the rows' wakes to main expect. The arming rule itself is
 * proved by a02-watch-own.test.mjs.
 */
import { revisedTask } from '../src/input.js'
import { armWatch, saveWatch } from '../src/watches.js'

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
