/**
 * What every fake native runtime answers without scripting it: the members of
 * `src/native-runtime/index.js` (its JSDoc) a host row subscribes to or reads at every apply, as a
 * runtime with no attached wire and no launch yet answers them. Each payload-channel subscription
 * (`onCredentialTransport`, `onProviderSyncTransport`, `onChildModelTransport`,
 * `onExposureTransport`) offers nothing and answers its disposer; `launchPorts()` is an automatic
 * launch (no requested Fishball port, not busy); `saveExposure()` keeps nothing; `childGeneration()`
 * names no launch. A fake extends it
 * and overrides only what its world scripts, so a new runtime member is added here once.
 */
import { NO_PORT } from './constants.mjs'

export class RuntimeSurface {
  onCredentialTransport() { return () => {} }
  onProviderSyncTransport() { return () => {} }
  onChildModelTransport() { return () => {} }
  onExposureTransport() { return () => {} }
  launchPorts() { return { requestedPort: NO_PORT.requestedPort, busy: NO_PORT.busy } }
  async saveExposure() {}
  childGeneration() { return undefined }
}
