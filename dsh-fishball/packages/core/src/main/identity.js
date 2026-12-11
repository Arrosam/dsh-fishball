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
 *
 * The same record keeps the install's tool-marker key (`IDENTITY_STORE.markerKey`), generated at the
 * first start the same way: the façades derive every tool's block marker from it, so markers stay
 * stable across restarts (bridge/constants.js `MARKER`). It is local only and never sent.
 */
import { randomBytes } from 'node:crypto'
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
 * @returns {Promise<{id: string, markerKey: string, close: () => Promise<void>}>} the generated id and
 *   the tool-marker key (each created and saved when absent) and the domain's closer
 */
export async function openGeneratedId(ctx, { defineDomain, domainTable }) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: IDENTITY_STORE.domain,
    version: IDENTITY_STORE.version,
    tables: { [IDENTITY_STORE.table]: domainTable(recordSchema) },
  }))
  const table = domain.table(IDENTITY_STORE.table)
  /** The value kept under `key`, generated and saved at the first start. */
  const kept = async (key, generate) => {
    let value = table.get(key)
    if (value === undefined) {
      value = generate()
      await table.put(key, value)
    }
    return value
  }
  const id = await kept(IDENTITY_STORE.key, generateId)
  const markerKey = await kept(IDENTITY_STORE.markerKey, () => randomBytes(IDENTITY_STORE.markerKeyBytes).toString(IDENTITY_STORE.markerKeyEncoding))
  return { id, markerKey, close: () => domain.close() }
}

/**
 * Runs `save` outside any running dsh-hmr transaction. DSH's app-ready service calls a late
 * subscriber at once, so a row applied into a running DSH (an install, an enable, a remount) runs
 * `ready()` inside apply, in dsh-hmr's transaction store, where a settings save is refused ("HMR
 * transactions cannot be nested"); a timer or a promise stays in that store. Exiting it queues the
 * save behind the running transaction, as dsh-connector's own saves do (its settings/index.js
 * `outsideHmr`). dsh-hmr exposes no public way out, so this reads its private `executing` store
 * (the same field on 0.2.1-rc.5 and 0.2.2-rc.x); without one, the save runs as it is. Revisit if
 * dsh-hmr adds a public escape.
 */
function outsideHmr(ctx, save) {
  const store = ctx.get(MAIN.hmr.service)?.[MAIN.hmr.transactionField]
  return typeof store?.exit === 'function' ? store.exit(save) : save()
}

/**
 * Saves the generated id into core's `identity.id` setting when that setting holds no value, so
 * the settings page shows the id in force. A set value, valid or not, is the user's and is never
 * overwritten (`idInForce` applies the save rule to it). The setting is read again just before
 * the save, since a queued save may run after a user's own save of the field. Runs on each load
 * (app ready), not on a later clear: a cleared field reads the same generated id (`idInForce`)
 * and is filled again at the next load.
 * @param ctx - core's row context (`settings.mutate(ns, ops)`, `get`)
 * @param {() => unknown} read - the `identity.id` setting as stored, live
 * @param {string} generated - the stored generated id (`openGeneratedId`)
 * @returns {Promise<boolean>} whether it saved
 */
export function saveGeneratedId(ctx, read, generated) {
  return outsideHmr(ctx, async () => {
    if (read()) return false
    await ctx.settings.mutate(MAIN.name, [{ op: MAIN.settingsOp, path: [...MAIN.setting.id], value: generated }])
    return true
  })
}
