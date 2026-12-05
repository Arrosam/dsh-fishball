/**
 * The tool-override service's own values (docs/design/connector-tool-override). The stage
 * vocabulary is the built-in tools' (../mcp/tools/constants.js TOOL_STAGES) and the hook timeout
 * K2's; both are imported where used, never restated.
 */

/** The host service a plugin looks up at runtime (host-services/overrides.d.ts). */
export const OVERRIDES_API = Object.freeze({ version: 1, service: 'dshConnectorToolOverrides' })

/** `override(definition)` refusals, thrown as ToolContributionError {code}. */
export const OVERRIDE_REFUSAL = Object.freeze({
  invalid: 'override-invalid',
  exists: 'override-exists',
  contributorUnidentified: 'contributor-unidentified',
  registryClosed: 'registry-closed',
})

/** What an override does to its tool's body: wrap it (before / after / stages) or replace it. */
export const OVERRIDE_MODE = Object.freeze({ wrap: 'wrap', replace: 'replace' })

/**
 * An override's state in the owner's list: `active` runs; `shadowed` is a replacement behind an
 * earlier enabled one of the same tool; `disabled` is in the owner's disabledOverrides setting.
 */
export const OVERRIDE_STATE = Object.freeze({ active: 'active', shadowed: 'shadowed', disabled: 'disabled' })

/** What a failing hook does to the call: skip the hook (`open`, the default) or fail the call. */
export const FAILURE_POLICY = Object.freeze({ open: 'open', closed: 'closed' })

/** The definition's hook members, also the hook names in the log. */
export const HOOK = Object.freeze({ before: 'before', after: 'after', replace: 'replace', stages: 'stages' })

/** Why a hook counted as failed; each is logged once per override and kind. */
export const HOOK_FAILURE = Object.freeze({
  threw: 'threw',
  timeout: 'timeout',
  invalidArguments: 'invalid-arguments',
  invalidAnswer: 'invalid-answer',
  nextReused: 'next-reused',
})

/** `<namespace>:<tool>`: neither the namespace alphabet nor a K1 tool name holds this character. */
export const OVERRIDE_ID = Object.freeze({ separator: ':' })

/** Cordis effect labels. */
export const LABEL = Object.freeze({
  service: 'dsh-connector: dshConnectorToolOverrides',
  override: 'dsh-connector: tool override',
})

/** Thrown by a second `provide` (one table per connector activation, as contrib/index.js). */
export const SERVICE_REUSED = 'dsh-connector overrides: provide() called twice; create one per connector activation'

/** The log: ids, hook names and kinds only, never arguments, answers or principals. */
export const LOG = Object.freeze({
  registered: 'tool override %s registered (%s)',
  refused: 'tool override by %s refused (%s)',
  unidentified: '(unidentified)',
  failed: 'tool override %s: %s failed (%s)',
  /** Joins a hook name and a failure kind in an override's logged-once set. */
  keySeparator: '/',
  bypassed: 'tool override: %s called from inside a hook runs without overrides',
})
