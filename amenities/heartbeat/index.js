import { followCore } from 'fishball-shared/instance-follower'
import { Config, enabled } from './src/config.js'
import { HOST, LOG, NAMESPACE } from './src/constants.js'
import { startHeartbeat } from './src/heartbeat.js'
import { runWithSettings } from './src/live-settings.js'

export { Config }
export const name = NAMESPACE
// fishballInstance is looked up at runtime, never injected: both supported Cordis versions treat
// every injected name as required, and this row must load without fishball-core (R-FB-06).
export const inject = []

/**
 * The row's settings are volatile (src/config.js): `runWithSettings` runs the body below with their
 * plain values and runs it again after a live change, which the comment in the body relies on.
 * `async` so Cordis awaits it (it runs a plain function as a constructor, cordis isConstructor).
 */
export async function apply(ctx, config) {
  await runWithSettings(ctx, config, applyWith)
}

function applyWith(ctx, config) {
  const logger = ctx.logger(NAMESPACE)
  const on = enabled(config)
  // fishball-shared's followCore: bind to a compatible fishballInstance, report its absence once.
  followCore(ctx, (instance) => {
    // Off until the user sets both settings: no timer, nothing sent. A settings change
    // re-applies this body (runWithSettings, on the Loader's volatile update).
    if (!on) return () => {}
    const { manager } = instance
    return manager.registerSetup(NAMESPACE, (agentCtx, live) => {
      startHeartbeat({
        agentCtx, agent: live, config, logger, now: Date.now,
        enqueueWake: (input) => manager.enqueueWake(input),
      })
    })
  }, () => logger.warn(LOG.coreMissing), HOST)
}
