/**
 * The guarded work-session starts whose outcome is not known yet (starts.js), so that a restart between a start and its
 * worker's first event still knows whose the session is. One record per start, kept until its answer came or it is matched.
 */
import { STARTS } from './constants.js'

/** What a stored record that is not a start reads as. DSH sets such a record aside itself only in a directory-backed store. */
const MALFORMED = Object.freeze({ malformed: true })
const isText = (value) => typeof value === 'string' && value !== ''
const startSchema = Object.freeze({
  parse(value) {
    // Only an aid: one malformed record is skipped (`openStarts`), never a reason for core not to start.
    if (!isText(value?.targetId) || !isText(value.taskId) || !Number.isFinite(value.startedAt)) return MALFORMED
    return { targetId: value.targetId, taskId: value.taskId, title: isText(value.title) ? value.title : '', startedAt: value.startedAt }
  },
})

/**
 * @param ctx - a Cordis context with `ctx.storage.domain`
 * @param storageDomain - `{defineDomain, domainTable}` from `@deepseek-ai/dsh-storage-domain`
 * @param {(id: string) => void} [warn] - told of each malformed record; it stays where it is and is not used
 * @returns {Promise<{all(): object[], record(id: string, start: object): Promise<void>, forget(id: string): Promise<void>, close(): Promise<void>}>}
 */
export async function openStarts(ctx, { defineDomain, domainTable }, warn = () => {}) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: STARTS.store.domain, version: STARTS.store.version,
    tables: { [STARTS.store.table]: domainTable(startSchema) },
  }))
  const starts = domain.table(STARTS.store.table)
  const stored = [...starts.entries()]
  for (const [id, start] of stored) if (start.malformed === true) warn(id)
  return Object.freeze({
    all: () => stored.filter(([, start]) => start.malformed !== true).map(([id, start]) => ({ id, ...start })),
    record: (id, start) => starts.put(id, start),
    forget: (id) => starts.delete(id),
    close: () => domain.close(),
  })
}
