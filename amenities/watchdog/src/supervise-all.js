/**
 * Supervise new sessions (the owner, 2026-12-10; docs/design/override-name-shadowing ARCH §4):
 * while the setting is on, Watchdog registers its own `session_start` under the built-in's name
 * through the connector's `dshConnectorToolOverrides` v2 (name shadowing: the last registered tool
 * of a name is the one agents see). It is the built-in session_start in full
 * (`dshConnectorSessions.start`: the same schema check, payload rules, start and manage) plus
 * Watchdog: the session is briefed exactly as `watchdog_brief` would brief it for the principal that
 * started it, with title and message as purpose and no approvable scope, once it is managed and
 * before its first message. Callers see the built-in's input schema and answers, plus `supervised`.
 */
import { SUPERVISE_ALL, TEXT } from './constants.js'
import { clip, trimmed } from './text.js'
import { annotationsOf } from './tools.js'

/** The brief's purpose: the start's title and first message, cut to SUPERVISE_ALL.purposeChars. */
export const derivedPurpose = ({ title, message }) => clip([trimmed(title), trimmed(message)].join(SUPERVISE_ALL.purposeSeparator), SUPERVISE_ALL.purposeChars)

/** The built-in's success schema (`dshConnectorSessions.startOutput`, without `ok`) plus `supervised`. */
const outputSchema = (startOutput) => ({
  ...startOutput,
  properties: { ...startOutput.properties, [SUPERVISE_ALL.supervisedField]: { type: 'boolean', description: TEXT.supervised } },
  required: [...(startOutput.required ?? []), SUPERVISE_ALL.supervisedField],
})

/**
 * @param deps.sessions - the connector's dshConnectorSessions (`start`, `startInput`, `startOutput`, `startDescription`)
 * @param deps.supervisedStart - core.js's `(sessions, args, principalKey, brief) → ContributedResult` (BriefCommands)
 * @returns the ContributedTool definition
 */
export function startShadow({ sessions, supervisedStart }) {
  return Object.freeze({
    name: SUPERVISE_ALL.tool,
    description: sessions.startDescription + TEXT.superviseAllSuffix,
    inputSchema: sessions.startInput,
    outputSchema: outputSchema(sessions.startOutput),
    // A start is not idempotent (as watchdog_session_start's row). No codes: the built-in's K1
    // codes pass as a shadow's, and Watchdog's own never reach this path.
    annotations: annotationsOf(false),
    execute: (args, { principal }) => supervisedStart(sessions, args, principal.key, { purpose: derivedPurpose(args), scope: SUPERVISE_ALL.scope }),
  })
}
