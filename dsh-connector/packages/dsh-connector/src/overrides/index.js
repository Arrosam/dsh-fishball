/**
 * The connector's tool-override service `dshConnectorToolOverrides`
 * (docs/design/connector-tool-override; contract host-services/overrides.d.ts): a plugin wraps or
 * replaces a built-in (K1 core) tool's body. Composition only:
 * - table.js: who may override, ownership, order, the owner's view;
 * - chain.js: one call through the active overrides, with validation, isolation and loop protection;
 * - dispatch.js (C-TOOLS) calls `run` at its step 5, so the MCP contract is unchanged.
 *
 * `createToolOverrides({logger, disabled, timeoutMs?})` → `{service, provide, list, run, close}`.
 * K2's `dshConnectorTools` stays as frozen: this is a separate service with the same caller
 * identity (Cordis' tracker, so `this.ctx` is the caller's context).
 */
import { HOST } from '../contrib/constants.js'
import { createChain } from './chain.js'
import { LABEL, OVERRIDES_API, SERVICE_REUSED } from './constants.js'
import { createOverrideTable } from './table.js'

export { OVERRIDES_API, OVERRIDE_MODE, OVERRIDE_REFUSAL, OVERRIDE_STATE } from './constants.js'

/**
 * @param deps.logger - `{info, warn}`
 * @param [deps.disabled] - `() => string[]`: the owner's disabled override ids, read live
 * @param [deps.timeoutMs] - one hook's bound (chain.js)
 */
export function createToolOverrides({ logger, disabled = () => [], timeoutMs }) {
  const table = createOverrideTable({ logger, disabled })
  const chain = createChain({ table, logger, timeoutMs })
  let provided = false

  const service = Object.freeze({
    [HOST.tracker]: HOST.trackerOptions,
    apiVersion: OVERRIDES_API.version,
    override(definition) { return table.register(this?.[HOST.trackerOptions.property], definition) },
  })

  return Object.freeze({
    service,
    /** Provides the service on the connector row's context; the table closes when the row unloads. */
    provide(ctx) {
      if (provided) throw new Error(SERVICE_REUSED)
      provided = true
      table.bindHost(ctx.fiber)
      return ctx.effect(() => {
        const dispose = ctx.provide(OVERRIDES_API.service, service)
        return () => {
          table.close()
          dispose?.()
        }
      }, LABEL.service)
    },
    list: table.list,
    run: chain.run,
    close: table.close,
  })
}
