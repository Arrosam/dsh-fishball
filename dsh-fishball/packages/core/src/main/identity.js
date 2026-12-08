/**
 * The generated `identity.id` (R-ID-10 "generated at first start"; F-WIRE). The user's own
 * `identity.id` setting wins whenever it holds a value; without one, core uses the id it generated
 * at its first start in this DSH, kept in its own storage domain so every later start reuses it.
 *
 * The settings document also holds it (the user, 2026-12-09: the Identity page's "Fishball id"
 * shows a fixed default): once the app is ready, a load that finds `identity.id` empty saves the
 * stored id there (`saveGeneratedId`). The storage record stays the source, so an id generated
 * before that save existed (and already paired) is the one saved, and a settings document the
 * instance rebuilds gets the same id back. Accepted cost (the user, 2026-12-09): a settings save
 * reconciles the profile at once (dsh-config-editor, both SDKs), so the first start also applies
 * core's moved bundle order, earlier than R-FB-12's "from the next start" with HMR off.
 */
import { generateId } from '../identity/index.js'
import { IDENTITY_STORE, MAIN } from './constants.js'

const recordSchema = Object.freeze({
  parse(value) {
    if (typeof value !== 'string' || value === '') throw new TypeError(IDENTITY_STORE.malformed)
    return value
  },
})

/**
 * @param ctx - a Cordis context with `ctx.storage.domain`
 * @param storageDomain - `{defineDomain, domainTable}` from `@deepseek-ai/dsh-storage-domain`
 * @returns {Promise<{id: string, close: () => Promise<void>}>} the generated id (created and saved
 *   when absent) and the domain's closer
 */
export async function openGeneratedId(ctx, { defineDomain, domainTable }) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: IDENTITY_STORE.domain,
    version: IDENTITY_STORE.version,
    tables: { [IDENTITY_STORE.table]: domainTable(recordSchema) },
  }))
  const table = domain.table(IDENTITY_STORE.table)
  let id = table.get(IDENTITY_STORE.key)
  if (id === undefined) {
    id = generateId()
    await table.put(IDENTITY_STORE.key, id)
  }
  return { id, close: () => domain.close() }
}

/**
 * Saves the generated id into core's `identity.id` setting when that setting holds no value, so
 * the settings page shows the id in force. A set value, valid or not, is the user's and is never
 * overwritten (`idInForce` applies the save rule to it). Called after app ready, outside the
 * row's apply, because DSH refuses a settings save inside a running HMR transaction.
 * @param settings - DSH's `settings` service (`mutate(ns, ops)`)
 * @param {unknown} current - the `identity.id` setting as stored
 * @param {string} generated - the stored generated id (`openGeneratedId`)
 * @returns {Promise<boolean>} whether it saved
 */
export async function saveGeneratedId(settings, current, generated) {
  if (current) return false
  await settings.mutate(MAIN.name, [{ op: IDENTITY_STORE.settingOp, path: [...MAIN.setting.id], value: generated }])
  return true
}
