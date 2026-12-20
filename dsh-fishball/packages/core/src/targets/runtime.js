/**
 * One target epoch's runtime (task MULTI-1; PLAN-MULTI §3.1, §4, §5): the existing link (with its
 * pairing gate), credentials and Connect, bridge façade and poll pipeline, composed once for one
 * `(targetId, endpointEpoch)` and disposed alone. Nothing here is shared with another target but the
 * collection's stores and services passed in; a failure of one target never stalls another.
 *
 * The poll pipeline: every `inbox_poll` page is handed to the interception service event by event,
 * with this epoch's trusted `source`. A page waits for the ledger's recovery before any intake.
 * There are no permission cards to store first any more (the user, 2026-11-30: a managed session's
 * request never reaches the user from Fishball's side), so nothing else takes the page.
 */
import { TARGETS } from '../../contracts/constants.js'
import { createBridge } from '../bridge/index.js'
import { codeOf } from '../events/diagnostics.js'
import { createPairing, createRecords } from '../identity/index.js'
import { LINK_SAVE, createLinkCredentials, emitIsolated, subscribe } from '../link/index.js'
import { credentialNames } from '../link/credentials.js'
import { TARGET_LOG } from './constants.js'
import { toolNameOf } from './names.js'
import { createOffer } from './offer.js'
import { createRunningSessions } from './sessions.js'

const ORIGIN = TARGETS.toolName.origin

/**
 * @param {object} ctx core's main row context (`credentials`, `authorization`, `on`, `logger`)
 * @param {object} options
 * @param {{id: string, endpointEpoch: string}} options.record the target record at creation
 * @param {() => {serverName: string | null, name: string | null}} options.names the target's current names
 * @param {() => unknown} options.url the endpoint captured for this epoch
 * @param {() => boolean} options.isClosing whether the collection has begun draining its writes
 * @param {() => string} options.clientId `identity.id`; `options.clientMetadataUrl`, `options.name` the settings
 * @param {object} options.identityRecords the identity records KvTable (scoped here)
 * @param {object} options.events the interception (`intake`)
 * @param {{admit(name: string, tuple: string): boolean}} options.bindings the tool bindings
 * @param {Promise<void>} options.recovered settles once the ledger's recovery ran
 * @param {object} options.bridgeOptions the façade's shared options (logger, attachments, imagesSupported, toolText, guard, markerKey)
 * @param {(serverName: string) => void} options.onServerName the link discovered a (new) server name
 * @param {Object<string, {tool: string, argument: string, value: () => unknown}>} [options.offers] this epoch's
 *   volatile offers by kind (offer.js, `OFFER.kind`): `quickAccess` and `mainIcon` to every target
 * @param {object} [options.watch] whether a Fishball page watches (targets/index.js `deps.watch`)
 */
export function createTargetRuntime(ctx, options) {
  const { record, names, url, clientId, clientMetadataUrl, name, offers: offerSpecs = {}, identityRecords, events, bindings, recovered, bridgeOptions, onServerName, watch, logger } = options
  const targetId = record.id
  const endpointEpoch = record.endpointEpoch
  const listeners = new Set()
  const disposers = []
  const changed = () => emitIsolated(listeners, undefined)
  const source = () => Object.freeze({ targetId, endpointEpoch, ...names() })
  let disposed = false
  let disposal
  const isRetired = () => disposed || options.isClosing()

  const credentialNamesOf = credentialNames({ targetId, endpointEpoch })
  const credentials = createLinkCredentials(ctx, { target: url, clientId, clientMetadataUrl, names: credentialNamesOf })
  const pairing = createPairing({
    records: createRecords(identityRecords, { targetId, endpointEpoch }),
    isRetired, name, target: url, credentials: credentials.credentials, logger: ctx.logger?.(LINK_SAVE.logger),
  })
  const { link } = pairing
  const reconnect = () => { if (!isRetired()) link.reconnect() }
  disposers.push(credentials.onChange(reconnect))

  // The volatile offers of this epoch (offer.js), each sent on connect, on a tools list and on its
  // setting's change (`announce`).
  const offers = Object.freeze(Object.fromEntries(Object.entries(offerSpecs)
    .map(([kind, { tool, argument, value }]) => [kind, createOffer(link, {
      tool, argument, value, isRetired, refused: (code) => logger?.warn(TARGET_LOG.refused, kind, code),
    })])))
  for (const offer of Object.values(offers)) disposers.push(offer.dispose)

  /** The naming of this epoch's façade (bridge/index.js header): target-qualified, binding-checked. */
  const naming = Object.freeze({
    finalName: (facade, rawName) => toolNameOf(source(), facade, rawName, ORIGIN.remote),
    admit: (entry) => {
      const admitted = bindings.admit(entry.modelName, entry.tuple)
      if (!admitted) logger?.warn(TARGET_LOG.binding, JSON.stringify(entry.modelName))
      return admitted
    },
    label: () => Object.freeze({ name: names().name, targetId }),
  })
  // The sidebar's running managed sessions of this epoch (sessions.js): refreshed on connect, on a
  // polled session event, after Fishball's own session calls and, while a page watches, on an
  // interval; fenced by this disposal. Subscribed
  // before the view's own status listener, so a link that leaves `connected` has cleared its list
  // before the view is rebuilt.
  const sessions = createRunningSessions(link, { onChange: changed, watch, logger })
  disposers.push(sessions.dispose)

  // `target` is this epoch's own, so a required task start (`bridgeOptions.taskStart`, kept as given) attaches
  // its session to the target and epoch that started it; set after the spread so no shared option replaces it.
  const bridge = createBridge({ link, naming, called: (toolName) => sessions.called(toolName), ...bridgeOptions, target: Object.freeze({ targetId, endpointEpoch }) })
  disposers.push(bridge.onChange(changed))

  let listed = false
  disposers.push(link.onTools(() => { listed = true }))
  disposers.push(link.onStatus(changed), link.onDetail(changed), pairing.onChange(changed), credentials.connect.onChange(changed))

  // A newly discovered server name is the collection's to allocate (names.js); it then renames the façade.
  let lastName = null
  disposers.push(link.onDetail((detail) => {
    if (detail.serverName === null || detail.serverName === lastName) return
    lastName = detail.serverName
    onServerName(detail.serverName)
  }))

  // The pipeline of this epoch's pages (the module header).
  let pipeline = recovered
  disposers.push(link.onPoll((result) => {
    // Each page is its own link of the chain and ends caught, so one failed page never stops the
    // pages after it (a page left untaken is polled again: nothing was acked for it).
    pipeline = pipeline.then(async () => {
      if (disposed) return
      const at = source()
      if (result?.ok !== true || !Array.isArray(result.events)) return
      for (const event of result.events) {
        if (disposed) continue
        try { await events.intake(event, at) } catch (error) { logger?.warn(TARGET_LOG.failed, TARGET_LOG.intake, codeOf(error)) }
      }
    }).catch((error) => logger?.warn(TARGET_LOG.failed, TARGET_LOG.page, codeOf(error)))
  }))

  return Object.freeze({
    targetId,
    endpointEpoch,
    link,
    pairing,
    connect: credentials.connect,
    bridge,
    credentialNames: credentialNamesOf,
    source,
    /** Whether the bridge listed tools at least once on this epoch (`TargetView.contributedTools` is `null` before). */
    listed: () => listed,
    /** This epoch's running managed sessions, `null` before the first answer on the current connection (`TargetView.runningSessions`). */
    runningSessions: sessions.list,
    start: () => { if (!isRetired()) link.start() },
    reconnect,
    /** This epoch's volatile offers by kind (`announce()`, `state()`); a kind not given is absent. */
    offers,
    /** Calls `fn()` after any change of what this epoch's view shows. Returns its disposer. */
    onChange: (fn) => subscribe(listeners, fn),
    /** Stops everything of this epoch: no request, status or registration after it. */
    dispose() {
      if (disposed) return disposal
      disposed = true
      // Shutdown and a queued retirement can both need to wait for credential writes to settle.
      disposal = (async () => {
        for (const dispose of disposers.splice(0)) { try { dispose() } catch { /* one disposer's fault never stops the rest */ } }
        listeners.clear()
        bridge.close()
        await Promise.all([link.stop(), credentials.dispose()])
      })()
      return disposal
    },
  })
}
