/**
 * The guarded work-session starts whose outcome is not known yet (starts.js), so that a restart between a start and its
 * worker's first event still knows whose the session is. One record per start, kept until its answer came or it is matched.
 */
import { STARTS } from './constants.js'

const isText = (value) => typeof value === 'string' && value !== ''
const startSchema = Object.freeze({
  parse(value) {
    if (!isText(value?.targetId) || !isText(value.taskId) || !Number.isFinite(value.startedAt)) throw new TypeError(STARTS.store.malformed)
    return { targetId: value.targetId, taskId: value.taskId, title: isText(value.title) ? value.title : '', startedAt: value.startedAt }
  },
})

/**
 * @param ctx - a Cordis context with `ctx.storage.domain`
 * @param storageDomain - `{defineDomain, domainTable}` from `@deepseek-ai/dsh-storage-domain`
 * @returns {Promise<{all(): object[], record(id: string, start: object): Promise<void>, forget(id: string): Promise<void>, close(): Promise<void>}>}
 */
export async function openStarts(ctx, { defineDomain, domainTable }) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: STARTS.store.domain, version: STARTS.store.version,
    // Only an aid: a malformed record is set aside and logged by DSH, never a reason not to start.
    invalidRecords: 'backup-and-skip',
    tables: { [STARTS.store.table]: domainTable(startSchema) },
  }))
  const starts = domain.table(STARTS.store.table)
  return Object.freeze({
    all: () => [...starts.entries()].map(([id, start]) => ({ id, ...start })),
    record: (id, start) => starts.put(id, start),
    forget: (id) => starts.delete(id),
    close: () => domain.close(),
  })
}
