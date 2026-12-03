/** Convert the v2 board once, before any pre-v2 tool or observer can access the store. */
import { randomUUID } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import path from 'node:path'
import { depthOf, isProgress, isRecord, revisedTask } from './board.js'
import { CLOSED_STATUSES, CUTOVER, LEGACY, STATUS, STATUSES, STORE } from './constants.js'
import { isTimeZone } from './time-zone.js'
import { assertDoc, emptyDoc } from './store.js'
import { isActive } from './tasks.js'

const ROLLBACK = Object.freeze({
  directory: 'storages', extension: '.json', source: 'fishball_task_scopes_v2', version: 1,
  missing: 'ENOENT', privateMode: 0o600, exclusive: 'wx', readOnly: 'r', backup: '.rollback-', suffix: '.bak',
  watching: 'watching', watchingNote: 'Task Board v2: Watching.', blockNote: 'Task Board v2 block: ', noteSeparator: '\n\n',
  taskFields: Object.freeze(['id', 'parentId', 'title', 'note', 'status', 'progress', 'version', 'createdAt', 'updatedAt', 'hold']),
  memoFields: Object.freeze(['id', 'text', 'createdAt', 'updatedAt']),
  bindingIdentity: Object.freeze(['bindingId', 'taskId', 'targetId', 'endpointEpoch', 'sessionId']),
  bindingFields: Object.freeze(['title', 'attachedAt', 'endedAt', 'endReason']),
  reportFields: Object.freeze(['at', 'outcome', 'text', 'truncated']),
  badSnapshot: 'Invalid Task Board rollback snapshot',
})
const validId = (value) => typeof value === 'string' && value.length > 0
const pick = (item, fields) => Object.fromEntries(fields.filter((key) => Object.hasOwn(item, key)).map((key) => [key, item[key]]))
const invalid = () => { throw new Error(ROLLBACK.badSnapshot) }

async function readIfPresent(file) {
  try { return await readFile(file) }
  catch (error) { if (error?.code !== ROLLBACK.missing) throw error }
}

function parse(bytes, name, version) {
  const envelope = JSON.parse(bytes.toString(LEGACY.record.encoding))
  if (envelope?.unit?.name !== name || envelope.unit.version !== version) invalid()
  return assertDoc(envelope.global)
}

function project(source, revision, at) {
  const tasks = source.tasks.map((item) => {
    if (!validId(item.id) || !validId(item.title) || typeof item.note !== 'string' || !isProgress(item.progress)) invalid()
    const task = pick(item, ROLLBACK.taskFields)
    const reason = typeof item.block?.reason === 'string' ? item.block.reason : undefined
    const changes = item.status === ROLLBACK.watching
      ? { status: STATUS.blocked, note: [task.note, ROLLBACK.watchingNote].filter(Boolean).join(ROLLBACK.noteSeparator) }
      : item.status === STATUS.blocked && reason
        ? { note: [task.note, ROLLBACK.blockNote + reason].filter(Boolean).join(ROLLBACK.noteSeparator) } : {}
    if (!STATUSES.includes(changes.status ?? task.status)) invalid()
    return revisedTask(task, changes, at)
  })
  // Never discard or flatten a task to make a malformed tree fit the rollback.
  if (new Set(tasks.map(({ id }) => id)).size !== tasks.length) invalid()
  for (const task of tasks) depthOf(tasks, task.id)
  const openTasks = new Set(tasks.filter(({ status }) => !CLOSED_STATUSES.includes(status)).map(({ id }) => id))
  if (!source.memos.every((memo) => isRecord(memo) && validId(memo.id) && typeof memo.text === 'string')) invalid()
  const bindings = source.bindings.flatMap((item) => {
    if (!isRecord(item) || !isActive(item) || !openTasks.has(item.taskId) || !ROLLBACK.bindingIdentity.every((key) => validId(item[key]))) return []
    const binding = { ...pick(item, [...ROLLBACK.bindingIdentity, ...ROLLBACK.bindingFields]), requiresReattach: true }
    return [typeof item.lastReport?.text === 'string' ? { ...binding, lastReport: pick(item.lastReport, ROLLBACK.reportFields) } : binding]
  })
  return {
    ...emptyDoc(), revision, tasks, bindings, memos: source.memos.map((memo) => pick(memo, ROLLBACK.memoFields)),
    timeZone: isTimeZone(source.timeZone) ? source.timeZone : null, updater: { model: source.updater.model ?? null },
    paused: source.paused, cutover: source.cutover ?? { state: CUTOVER.imported, at },
    imported: source.imported,
    rollbackMigration: { sourceRevision: source.revision, at },
  }
}

async function withHandle(file, flags, work) {
  const handle = await open(file, flags, ROLLBACK.privateMode)
  try { await work(handle) } finally { await handle.close() }
}

export async function migrateRollback(ctx, store, now) {
  const previous = store.read()
  if (previous.rollbackMigration) return
  const home = ctx.get(LEGACY.profileService)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) return
  const directory = path.join(home, ROLLBACK.directory)
  const storeFile = (name) => path.join(directory, name + ROLLBACK.extension)
  const sourceFile = storeFile(ROLLBACK.source)
  const sourceBytes = await readIfPresent(sourceFile)
  if (sourceBytes === undefined) return
  const source = parse(sourceBytes, ROLLBACK.source, ROLLBACK.version)
  // V2 can publish diagnostics before successfully importing v1. That is not an authoritative board.
  if (source.cutoverBlocked != null) invalid()
  const destinationFile = storeFile(STORE.domain)
  const destinationBytes = await readIfPresent(destinationFile)
  if (destinationBytes !== undefined && parse(destinationBytes, STORE.domain, STORE.version).revision !== previous.revision) invalid()
  if (destinationBytes === undefined && previous.revision !== STORE.emptyRevision) invalid()
  const at = now()
  const baseRevision = Math.max(previous.revision, source.revision)
  if (!Number.isSafeInteger(baseRevision + 1)) invalid()
  const converted = project(source, baseRevision, at)
  const suffix = ROLLBACK.backup + new Date(at).toISOString().replaceAll(':', '-') + '-' + randomUUID() + ROLLBACK.suffix
  // A crash may leave a partial backup, but never a converted store before both backups are durable.
  for (const [file, bytes] of [[sourceFile, sourceBytes], [destinationFile, destinationBytes]]) {
    if (bytes === undefined) continue
    await withHandle(file + suffix, ROLLBACK.exclusive, async (handle) => { await handle.writeFile(bytes); await handle.sync() })
  }
  // Match the JSON backend's durability policy: Windows cannot fsync a directory handle.
  if (process.platform !== 'win32') await withHandle(directory, ROLLBACK.readOnly, (handle) => handle.sync())
  // DSH's JSON backend atomically publishes the new board and its one-time marker together.
  await store.change(() => ({ doc: converted, initialRevision: baseRevision }))
}
