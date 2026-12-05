/**
 * superviseAllStarts (the owner's decision, 方案 B; docs/design/connector-tool-override "Watchdog"):
 * a `session_start` override with the `afterManaged` stage only. The connector awaits it after
 * the new session is managed and before its first message, so the brief holds from the session's
 * first request, as watchdog_session_start's own step does. The session is briefed exactly as
 * `watchdog_brief` would brief it for the principal that started it; a refusal (`conflict`,
 * `forbidden`) leaves things as they are.
 */
import { LOG, SUPERVISE_ALL, TOOL } from './constants.js'
import { clip, trimmed } from './text.js'

/** The brief's purpose: the start's title and first message, cut to SUPERVISE_ALL.purposeChars. */
export const derivedPurpose = ({ title, message }) => clip([trimmed(title), trimmed(message)].join(SUPERVISE_ALL.purposeSeparator), SUPERVISE_ALL.purposeChars)

/**
 * @param deps.config - `{superviseAllStarts, defaultScope}`
 * @param deps.call - core.js `call(toolName, args, principalKey)` (BriefCommands)
 * @param deps.warn - `(line, error)`
 * @returns the override definition, or undefined while superviseAllStarts is off
 */
export function startOverride({ config, call, warn }) {
  if (config.superviseAllStarts !== true) return undefined
  async function afterManaged({ sessionId, managed }, { args, principal }) {
    if (!managed) return
    try {
      const briefed = await call(TOOL.brief, { sessionId, purpose: derivedPurpose(args), scope: config.defaultScope }, principal.key)
      // Logged by code, so the owner can tell why a started session runs unsupervised.
      if (briefed.ok !== true) warn(LOG.startBriefRefused, briefed)
    } catch (error) {
      warn(LOG.startBriefFailed, error)
    }
  }
  return Object.freeze({ tool: SUPERVISE_ALL.tool, stages: Object.freeze({ [SUPERVISE_ALL.stage]: afterManaged }) })
}
