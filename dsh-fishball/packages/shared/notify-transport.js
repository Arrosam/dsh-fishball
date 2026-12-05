/** Best-effort Fishball sidebar notices over embed-UI. This transport never wakes or sends chat. */
import { SEAM_TARGETS } from './ui-seam.js'

// Raw MCP operation (the model façade replaces its dot with `__`).
export const NOTIFY_TOOL = 'embed-ui.notify'
// The existing embed-UI MCP payload limit is in Unicode code points, not UTF-16 units.
const NOTICE = Object.freeze({ maxChars: 4000, ellipsis: '…' })

/**
 * At most maxChars code points: the message itself, or its first maxChars − 1 points and the ellipsis.
 * Scans at most maxChars + 1 points, so a huge message (a long joined title list) costs no more than a
 * short one, and never splits a surrogate pair (the string iterator yields whole code points).
 */
function clip(message) {
  let points = 0
  let keptUnits = 0
  for (const point of message) {
    if (++points > NOTICE.maxChars) return message.slice(0, keptUnits) + NOTICE.ellipsis
    if (points < NOTICE.maxChars) keptUnits += point.length
  }
  return message
}

/**
 * @param {{targets: {list(): {targets: object[]}|undefined, callTool(source: object, name: string, args: object): Promise<object>}, onFailure?: (code: string) => void}} options
 *   The call port is bound to the destination epoch and scoped to the notify operation.
 * @returns {(input: {message: string, important: boolean}) => void} dispatch one notice without waiting
 */
export function createNotifyTransport({ targets, onFailure }) {
  function failed(code) {
    try { onFailure?.(code) } catch { /* diagnostics cannot fail the caller */ }
  }
  // Log only a code or name, never an exception's text, which may contain payloads or credentials.
  const failedWith = (error) => failed(String(error?.code ?? error?.name ?? typeof error))
  async function send(source, args) {
    try {
      const result = await targets.callTool(source, NOTIFY_TOOL, args)
      if (result?.ok !== true) failed(result?.code)
    } catch (error) { failedWith(error) }
  }

  return ({ message, important }) => {
    try {
      const views = targets.list()?.targets ?? []
      const parent = views.find((view) => view.kind === SEAM_TARGETS.kind.parent)
      const destinations = parent === undefined ? views.filter((view) => view.state === SEAM_TARGETS.state.connected) : [parent]
      // Built on the first eligible destination only, then shared: no clipping work without a send.
      let args
      for (const { targetId, endpointEpoch } of destinations) {
        // Never let an unspecified epoch resolve to some later endpoint. No retry: acceptance counts
        // even when the acknowledgement is lost.
        if (typeof endpointEpoch === 'string') void send({ targetId, endpointEpoch }, args ??= { message: clip(message), important })
      }
    } catch (error) { failedWith(error) }
  }
}
