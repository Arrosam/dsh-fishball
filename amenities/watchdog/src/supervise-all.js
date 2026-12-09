/**
 * Supervise new sessions (the owner, 2026-12-09; docs/design/connector-tool-override "Watchdog"):
 * a `session_start` override with the `afterManaged` stage only. The connector awaits it after
 * the new session is managed and before its first message, so the brief holds from the session's
 * first request, as watchdog_session_start's own step does. The session is briefed exactly as
 * `watchdog_brief` would brief it for the principal that started it, with no approvable scope; a
 * refusal (`conflict`, `forbidden`) leaves things as they are.
 *
 * Why not refuse a plain session_start and send the caller to watchdog_session_start (the owner's
 * first choice): an override's refusal can carry only a K1 code; the connector drops its `message`
 * (dispatch.js `shaped`), so the caller could not be told what to call instead.
 */
import { LOG, SUPERVISE_ALL, TOOL } from './constants.js'
import { clip, trimmed } from './text.js'

/** The brief's purpose: the start's title and first message, cut to SUPERVISE_ALL.purposeChars. */
export const derivedPurpose = ({ title, message }) => clip([trimmed(title), trimmed(message)].join(SUPERVISE_ALL.purposeSeparator), SUPERVISE_ALL.purposeChars)

/**
 * @param deps.config - `{superviseAllStarts}`: on unless explicitly false (default on, src/config.js;
 *   a snapshot may leave an unset field undefined)
 * @param deps.call - core.js `call(toolName, args, principalKey)` (BriefCommands)
 * @param deps.warn - `(line, error)`
 * @returns the override definition, or undefined while the setting is off
 */
export function startOverride({ config, call, warn }) {
  if (config.superviseAllStarts === false) return undefined
  async function afterManaged({ sessionId, managed }, { args, principal }) {
    if (!managed) return
    try {
      const briefed = await call(TOOL.brief, { sessionId, purpose: derivedPurpose(args), scope: SUPERVISE_ALL.scope }, principal.key)
      // Logged by code, so the owner can tell why a started session runs unsupervised.
      if (briefed.ok !== true) warn(LOG.startBriefRefused, briefed)
    } catch (error) {
      warn(LOG.startBriefFailed, error)
    }
  }
  return Object.freeze({ tool: SUPERVISE_ALL.tool, stages: Object.freeze({ [SUPERVISE_ALL.stage]: afterManaged }) })
}
