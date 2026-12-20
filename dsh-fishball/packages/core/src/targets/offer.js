/**
 * One volatile offer core makes to a target's connector (`set_access_url`, embed-UI's `identity.set`):
 * the value core reads now, sent as the tool's one `argument` when the link connects, when it lists
 * its tools and when the value changes, at most once per
 * accepted value and connection (a refused or unanswered value is sent again on the next occasion).
 * An optional capability: a connector that does not list the tool is never called. Calls are
 * serialised, so an earlier send cannot overwrite a later one, and the value is re-read when the
 * queued call runs. Values are compared by identity, so an object value's reader must return the
 * same object until it changes (main-icon/index.js `offered`). A refusal (`{ok: false, code}`) is
 * reported through `refused(code)` (the code only, never the value), so a connector that keeps
 * refusing a value shows in core's log instead of leaving the two silently out of step.
 */
import { LINK } from '../../contracts/constants.js'
import { OFFER } from './constants.js'

/**
 * @param {object} link the epoch's link (`status`, `tools`, `onStatus`, `onTools`, `callTool`)
 * @param {{tool: string, argument?: string, value: () => unknown, isRetired: () => boolean, refused?: (code: string) => void}} options
 *   `argument` defaults to the quick access offer's (`set_access_url({url})`, this function's first and original offer)
 * @returns {{announce(): void, dispose(): void}}
 */
export function createOffer(link, { tool, argument = OFFER.argument.quickAccess, value, isRetired, refused }) {
  let pending = Promise.resolve()
  let connection = 0
  /** The value the connector accepted on this connection, if any (`{value}`, so `null` counts too). */
  let accepted

  function announce() {
    pending = pending.then(async () => {
      if (isRetired() || link.status().state !== LINK.state.connected || !link.tools().some(({ name }) => name === tool)) return
      const next = value()
      if (accepted !== undefined && accepted.value === next) return
      const epoch = connection
      const result = await link.callTool(tool, { [argument]: next })
      if (connection !== epoch) return
      if (result?.ok === true) accepted = { value: next }
      else if (result?.ok === false) refused?.(typeof result.code === 'string' ? result.code : OFFER.unknownCode)
    }).catch(() => { /* Optional capability; never log the offered value or the transport error. */ })
  }

  const offStatus = link.onStatus(({ state }) => {
    connection++
    accepted = undefined
    if (state === LINK.state.connected) announce()
  })
  const offTools = link.onTools(announce)

  return Object.freeze({
    announce,
    dispose() { offStatus(); offTools() },
  })
}
