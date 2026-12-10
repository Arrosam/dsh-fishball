/**
 * The tool-override service's own values (docs/design/override-name-shadowing ARCH §2.6). The
 * shadowing rule itself (which names, the row states) is the contribution registry's
 * (../contrib/constants.js SHADOW); its refusals are K2's REGISTER_REFUSAL.
 */

/**
 * The host service a plugin looks up at runtime (host-services/overrides.d.ts). Version 2 is name
 * shadowing; v1 (wrap / replace / stages) is gone, and a v1 consumer seeing 2 stays idle.
 */
export const OVERRIDES_API = Object.freeze({ version: 2, service: 'dshConnectorToolOverrides' })

/** Cordis effect labels. */
export const LABEL = Object.freeze({ service: 'dsh-connector: dshConnectorToolOverrides' })

/** Thrown by a second `provide` (one service per connector activation, as contrib/index.js). */
export const SERVICE_REUSED = 'dsh-connector overrides: provide() called twice; create one per connector activation'
