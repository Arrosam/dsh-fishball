/** Read the newer board without opening either DSH storage domain for writing. */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { isRecord } from './board.js'
import { LEGACY, SESSION_STATE } from './constants.js'
import { assertDoc, emptyDoc } from './store.js'
import { zoneOf } from './tasks.js'
import { boardView } from './view.js'

const SNAPSHOT = Object.freeze({
  directory: 'storages', name: 'fishball_task_scopes_v2', version: 1, extension: '.json', missing: 'ENOENT',
  unreadable: 'Task Board v2 snapshot could not be read; the older board will not be opened.',
  taskFields: Object.freeze(['id', 'parentId', 'title', 'note', 'status', 'progress', 'version', 'createdAt', 'updatedAt', 'hold']),
  memoFields: Object.freeze(['id', 'text', 'createdAt', 'updatedAt']),
  bindingFields: Object.freeze(['bindingId', 'taskId', 'targetId', 'endpointEpoch', 'sessionId', 'title', 'endedAt']),
})
const pick = (item, fields) => Object.fromEntries(fields.filter((key) => Object.hasOwn(item, key)).map((key) => [key, item[key]]))

/** Undefined means there is no v2 file. An unreadable v2 file must not resume the stale v1 board. */
export async function loadRollbackSnapshot(ctx) {
  const home = ctx.get(LEGACY.profileService)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) return undefined
  try {
    const filename = path.join(home, SNAPSHOT.directory, SNAPSHOT.name + SNAPSHOT.extension)
    const { unit, global } = JSON.parse(await readFile(filename, LEGACY.record.encoding))
    if (unit?.name !== SNAPSHOT.name || unit.version !== SNAPSHOT.version) throw new Error(SNAPSHOT.unreadable)
    const doc = assertDoc(global)
    // Only fields understood by the old renderer. Work identifiers, hooks, receipts and scheduler
    // state stay in the v2 file, never in the frame and never reinterpreted as pre-v2 instructions.
    return { doc: {
      ...emptyDoc(), revision: doc.revision, timeZone: doc.timeZone,
      tasks: doc.tasks.map((task) => pick(task, SNAPSHOT.taskFields)),
      memos: doc.memos.filter(isRecord).map((memo) => pick(memo, SNAPSHOT.memoFields)),
      bindings: doc.bindings.filter(isRecord).map((binding) => pick(binding, SNAPSHOT.bindingFields)),
    } }
  } catch (error) {
    if (error?.code === SNAPSHOT.missing) return undefined
    ctx.logger().warn(SNAPSHOT.unreadable)
    return { doc: null }
  }
}

export function snapshotService(doc, instance, now) {
  if (!doc) return undefined
  const view = () => boardView(doc, {
    now: now(), timeZone: zoneOf(doc), managerSessionId: instance.manager.sessionId?.(),
    stateOf: () => SESSION_STATE.unknown, targets: [], listed: [], readOnly: true,
  })
  return { view, readOnly: true }
}
