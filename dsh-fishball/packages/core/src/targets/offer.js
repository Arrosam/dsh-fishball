/**
 * One volatile offer core makes to a target's connector (`set_access_url`, `set_page_url`): the value
 * core reads now, sent when the link connects, when it lists its tools and when the setting changes,
 * at most once per accepted value and connection. An optional capability: a connector that does not
 * list the tool is never called. Calls are serialised, so an earlier send cannot overwrite a later
 * one, and the value is re-read when the queued call runs.
 *
 * `state()` is the delivery of the CURRENT value on the current connection (`OFFER.state`): `sent`
 * once the connector accepted it, `refused` when it answered a refusal, else `waiting` (not
 * connected, the tool not listed, a call in flight or one whose fate is unknown).
 */
import { LINK } from '../../contracts/constants.js'
import { OFFER } from './constants.js'

/**
 * @param {object} link the epoch's link (`status`, `tools`, `onStatus`, `onTools`, `callTool`)
 * @param {{tool: string, value: () => string | null, isRetired: () => boolean}} options
 * @returns {{announce(): void, state(): string, dispose(): void}}
 */
export function createOffer(link, { tool, value, isRetired }) {
  let pending = Promise.resolve()
  let connection = 0
  /** The last answer on this connection: `{value, accepted}`. */
  let answered

  function announce() {
    pending = pending.then(async () => {
      if (isRetired() || link.status().state !== LINK.state.connected || !link.tools().some(({ name }) => name === tool)) return
      const next = value()
      if (answered?.accepted === true && answered.value === next) return
      const epoch = connection
      const result = await link.callTool(tool, { [OFFER.argument]: next })
      if (connection !== epoch) return
      // `disconnected` never reached the connector: it stays waiting, as a call that threw.
      if (result?.ok === true) answered = { value: next, accepted: true }
      else if (result?.ok === false && result.code !== LINK.disconnected) answered = { value: next, accepted: false }
    }).catch(() => { /* Optional capability; never log the offered URL or the transport error. */ })
  }

  const offStatus = link.onStatus(({ state }) => {
    connection++
    answered = undefined
    if (state === LINK.state.connected) announce()
  })
  const offTools = link.onTools(announce)

  return Object.freeze({
    announce,
    state() {
      if (answered === undefined || answered.value !== value()) return OFFER.state.waiting
      return answered.accepted ? OFFER.state.sent : OFFER.state.refused
    },
    dispose() { offStatus(); offTools() },
  })
}
