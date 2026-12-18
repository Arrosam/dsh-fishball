/**
 * The ownership credentials of Fishball's own schedules (DESIGN §41.3, split task F06). Only a trusted
 * own_schedule_create writes one, after DSH stored the schedule, naming the session that created it.
 * Nothing else is copied: the schedule itself stays DSH's, read from its service on every use. DSH's
 * own `involvedSessionIds` is no credential, since a record made without an actor and targeting a
 * session lists that session alone.
 */
import { OWN_SCHEDULE } from './constants.js'

const { store: STORE } = OWN_SCHEDULE

const ownerSchema = Object.freeze({
  parse(value) {
    if (typeof value?.sessionId !== 'string' || value.sessionId === '') throw new TypeError(STORE.malformed)
    return { sessionId: value.sessionId }
  },
})

/**
 * @param ctx - a Cordis context with `ctx.storage.domain`
 * @param storageDomain - `{defineDomain, domainTable}` from `@deepseek-ai/dsh-storage-domain`
 * @returns {Promise<{creatorOf(id: string): string|undefined, record(id: string, sessionId: string): Promise<void>,
 *   forget(id: string): Promise<void>, close(): Promise<void>}>} `creatorOf`: the creating session's id, or undefined
 *   for an id with no credential; `record` and `forget` write durably.
 */
export async function openScheduleOwners(ctx, { defineDomain, domainTable }) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: STORE.domain,
    version: STORE.version,
    tables: { [STORE.table]: domainTable(ownerSchema) },
  }))
  const owners = domain.table(STORE.table)
  return Object.freeze({
    creatorOf: (id) => owners.get(id)?.sessionId,
    record: (id, sessionId) => owners.put(id, { sessionId }),
    forget: (id) => owners.delete(id),
    close: () => domain.close(),
  })
}
