/**
 * The managed start of the core `session_start` tool (handlers.js). The order is the port's
 * (domain/session-port.js `start`): create → title → model → `onCreated` → first message.
 * `onCreated` makes the caller the session's manager (R-ROUTE-01) before the first message is
 * sent, so the session's first turn already asks its manager.
 */
import { REFUSAL } from '../../../mcp-schema/index.js'
import { diagnosticOf } from '../../errors.js'
import { hasVisibleCharacter } from '../../text.js'
import { LOG } from './constants.js'

/**
 * @param deps.sessions - the domain's `sessions` port (`start`)
 * @param deps.managed - K1c `ManagedState` (`manage`)
 * @param deps.manage - optional `(sessionId, principalKey)` work-assignment path: the native MCP
 *   start's `manageWork` for its caller
 * @param deps.logger - `{warn}`
 * @param args - session_start's arguments, already checked against its schema and payload rules
 * @param principalKey - the principal that will manage the session
 * @returns `{ok: true, sessionId, managed, running, titleError?, workspaceError?}` or `{ok: false, code}`
 * @throws a domain RefusalError (the port's refusals) or any other failure, as the port throws them
 */
export async function startManaged({ sessions, managed, logger, manage }, args, principalKey) {
  // V2's rule (bridge.js): a title with no visible character is refused before anything is created.
  if (!hasVisibleCharacter(args.title)) return { ok: false, code: REFUSAL.limitExceeded }
  let managedNow = false
  const onCreated = async (sessionId) => {
    try {
      managedNow = (await (manage === undefined ? managed.manage(sessionId, principalKey) : manage(sessionId, principalKey))).ok === true
    } catch (error) {
      // As V2's start: a session whose management could not be stored still starts, unmanaged.
      logger.warn(LOG.format, LOG.manageFailed, diagnosticOf(error))
    }
  }
  const started = await sessions.start(args, { onCreated })
  return {
    ok: true, sessionId: started.sessionId, managed: managedNow, running: started.running === true,
    ...(started.titleError === undefined ? {} : { titleError: started.titleError }),
    ...(started.workspaceError === undefined ? {} : { workspaceError: started.workspaceError }),
  }
}
