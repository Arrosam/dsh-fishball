/**
 * One volatile offer core makes to a target's connector (`set_access_url`, embed-UI's `identity.set`):
 * the arguments core reads now, sent when the link connects, when it lists its tools and when a value
 * changes, at most once per accepted arguments and connection (refused or unanswered ones are sent again on
 * the next occasion).
 * An optional capability: a connector that does not list the tool is never called, and `args` reads from the
 * listed tool what this connector takes. Calls are serialised, so an earlier send cannot overwrite a later one,
 * and the arguments are read again when the queued call runs. A connector that stops listing the tool may have
 * dropped what it held, so its next listing gets the value again. A refusal (`{ok: false, code}`) is
 * reported through `refused(code)` (the code only, never the value), so a connector that keeps
 * refusing a value shows in core's log instead of leaving the two silently out of step.
 */
import { LINK } from '../../contracts/constants.js'
import { OFFER } from './constants.js'

/**
 * @param {object} link the epoch's link (`status`, `tools`, `onStatus`, `onTools`, `callTool`)
 * @param {{tool: string, args: (listed: object) => object, isRetired: () => boolean, refused?: (code: string) => void}} options
 *   `args` the call's arguments for the tool as this connector lists it; undefined: none to send yet, its next
 *   change announces them
 * @returns {{announce(): void, dispose(): void}}
 */
export function createOffer(link, { tool, args, isRetired, refused }) {
  let pending = Promise.resolve()
  let connection = 0
  /** The arguments the connector accepted on this connection, as JSON text; undefined for none. */
  let accepted
  const listed = () => link.tools().find(({ name }) => name === tool)
  /** What was accepted, or is being answered, no longer counts. */
  const forget = () => {
    connection++
    accepted = undefined
  }

  function announce() {
    pending = pending.then(async () => {
      if (isRetired() || link.status().state !== LINK.state.connected) return
      const target = listed()
      if (target === undefined) return
      const next = args(target)
      if (next === undefined) return
      const text = JSON.stringify(next)
      if (accepted === text) return
      const epoch = connection
      const result = await link.callTool(tool, next)
      if (connection !== epoch) return
      if (result?.ok === true) accepted = text
      else if (result?.ok === false) refused?.(typeof result.code === 'string' ? result.code : OFFER.unknownCode)
    }).catch(() => { /* Optional capability; never log the offered value or the transport error. */ })
  }

  const offStatus = link.onStatus(({ state }) => {
    forget()
    if (state === LINK.state.connected) announce()
  })
  const offTools = link.onTools(() => {
    if (listed() === undefined) forget()
    announce()
  })

  return Object.freeze({
    announce,
    dispose() { offStatus(); offTools() },
  })
}
