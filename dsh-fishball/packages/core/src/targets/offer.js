/**
 * One volatile offer core makes to a target's connector (`set_access_url`): the value core reads now,
 * sent when the link connects, when it lists its tools and when the setting changes, at most once per
 * accepted value and connection (a refused or unanswered value is sent again on the next occasion).
 * An optional capability: a connector that does not list the tool is never called. Calls are
 * serialised, so an earlier send cannot overwrite a later one, and the value is re-read when the
 * queued call runs.
 */
import { LINK } from '../../contracts/constants.js'
import { OFFER } from './constants.js'

/**
 * @param {object} link the epoch's link (`status`, `tools`, `onStatus`, `onTools`, `callTool`)
 * @param {{tool: string, value: () => string | null, isRetired: () => boolean}} options
 * @returns {{announce(): void, dispose(): void}}
 */
export function createOffer(link, { tool, value, isRetired }) {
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
      const result = await link.callTool(tool, { [OFFER.argument]: next })
      if (connection !== epoch) return
      if (result?.ok === true) accepted = { value: next }
    }).catch(() => { /* Optional capability; never log the offered URL or the transport error. */ })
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
