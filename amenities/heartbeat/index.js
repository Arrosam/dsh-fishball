import { followCore } from 'fishball-shared/instance-follower'
import { Config, enabled } from './src/config.js'
import { HOST, LOG, NAMESPACE } from './src/constants.js'
import { createFocusStore } from './src/focus.js'
import { startHeartbeat } from './src/heartbeat.js'
import { runWithSettings } from './src/live-settings.js'
import { createFocusTool } from './src/tool.js'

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
  // Opened on the first attach, never at row load: a row without core has no use for the profile
  // home. Its writes queue per file (src/focus.js), so a store of an earlier run cannot reorder them.
  let store
  const openStore = () => store ??= createFocusStore({ home: ctx.get(HOST.profile).home })
  const on = enabled(config)
  // fishball-shared's followCore: bind to a compatible fishballInstance, report its absence once.
  followCore(ctx, (instance) => {
    // Off until the user sets both settings: no tool, no timer, nothing sent. A settings change
    // re-applies this body (runWithSettings, on the Loader's volatile update).
    if (!on) return () => {}
    const { manager } = instance
    return manager.registerSetup(NAMESPACE, (agentCtx, live) => {
      const focus = openStore()
      // X2 disposal removes the tool and, through agentCtx.effect, the timer.
      agentCtx.tools.register(createFocusTool({ store: focus, sessionId: live.session.id }))
      startHeartbeat({
        agentCtx, agent: live, config, logger, now: Date.now,
        enqueueWake: (input) => manager.enqueueWake(input),
        readFocus: () => focus.read(),
      })
    })
  }, () => logger.warn(LOG.coreMissing), HOST)
}
