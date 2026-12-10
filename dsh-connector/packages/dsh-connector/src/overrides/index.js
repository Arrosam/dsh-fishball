/**
 * The connector's tool-override service `dshConnectorToolOverrides` v2
 * (docs/design/override-name-shadowing ARCH §2.6; contract host-services/overrides.d.ts): a plugin
 * registers a tool under a built-in (K1 core) tool's bare name, and of all tools of that name only
 * the last registered live one is exposed; the others, the built-in included, are not.
 *
 * Composition only: the shadows live in the contribution registry (src/contrib, `shadows`), so a
 * shadow has its package's identity, lifetime, quarantine and list notices; dispatch.js (C-TOOLS)
 * lists and routes them. K2's `dshConnectorTools` stays as frozen: this is a separate service
 * with the same caller identity (Cordis' tracker, so `this.ctx` is the caller's context).
 *
 * `createToolOverrides({contributions})` → `{service, provide, list}`. It has no `close`: the
 * registry closes with `contributions.provide`'s effect.
 */
import { HOST, SHADOW } from '../contrib/constants.js'
import { LABEL, OVERRIDES_API, SERVICE_REUSED } from './constants.js'

export { OVERRIDES_API } from './constants.js'
/** A row's state in the owner's view (settings state `overrides`). */
export const OVERRIDE_STATE = SHADOW.state

/** @param deps.contributions - src/contrib's createContributions result (its `shadows`) */
export function createToolOverrides({ contributions }) {
  let provided = false

  const service = Object.freeze({
    [HOST.tracker]: HOST.trackerOptions,
    apiVersion: OVERRIDES_API.version,
    register(definition) { return contributions.shadows.register(this?.[HOST.trackerOptions.property], definition) },
  })

  return Object.freeze({
    service,
    /** Provides the service on the connector row's context (once per connector activation). */
    provide(ctx) {
      if (provided) throw new Error(SERVICE_REUSED)
      provided = true
      return ctx.effect(() => ctx.provide(OVERRIDES_API.service, service), LABEL.service)
    },
    /** The owner's view: per shadowed built-in name, its registrations and the built-in (ARCH §2.7). */
    list: contributions.shadows.rows,
  })
}
