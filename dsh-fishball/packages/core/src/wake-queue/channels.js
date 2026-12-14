/**
 * The core-trusted direct-channel adapter registry (owner-approved design docs/design/wake-queue,
 * ARCH "Direct-message drain"; audit M1). A direct message is a 0 s wake that drains the queue into
 * its own step (D1, D3), so which step inputs count as direct is a trust decision, kept here and
 * nowhere else:
 * - native owner input: DSH's `user` source with no `principal` (dsh-typert-protocol
 *   `principalOf` stamps none for the owner; manager/owner-source.js);
 * - adapter input: DSH's `user` source whose `principal.kind` an adapter registered here. The
 *   registration is an authenticated capability (`fishballInstance.directChannels`): its caller
 *   must be an identified Cordis producer (`callerOf`), one adapter owns a principal kind, and the
 *   registration ends with the adapter's context or its disposer;
 * - anything else, including a `user` source naming a principal kind no adapter registered, is not
 *   direct input: it never supplies a drain or the immediacy of a direct channel.
 * A plain extension's notice or wake can never become direct input here: it is not a step input
 * with DSH's `user` source, and its origin is derived from its producer (`originOfProducer`).
 */
import { WAKE_ORIGIN, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { HOST } from '../events/constants.js'
import { NOTICES, WakeRefusal, callerOf } from './notices.js'

/**
 * - `member`: the `fishballInstance` member (additive, apiVersion 2); `register` its method as
 *   named in refusals;
 * - `ownerKind`: DSH's owner principal kind, which `principalOf` never stamps on a message, so no
 *   adapter may claim it;
 * - `label`: the effect that ends a registration with its adapter.
 */
export const DIRECT_CHANNELS = Object.freeze({
  member: 'directChannels',
  register: 'directChannels.registerAdapter',
  ownerKind: 'owner',
  label: 'fishball-core: direct channel adapter',
})

/**
 * @returns {{classify(message: object): string|undefined, isDirect(message: object): boolean, service: Readonly<object>}}
 *   `classify`: `WAKE_ORIGIN.owner` for native owner input, `WAKE_ORIGIN.channel` for a registered
 *   adapter's input, undefined otherwise; `isDirect`: whether it is either; `service`: the traced
 *   instance member (`registerAdapter(kind) => dispose`).
 */
export function createDirectChannels(ctx) {
  /** principal kind → its registration `{producer}` (a fresh object per registration). */
  const adapters = new Map()

  function classify(message) {
    const source = message?.source
    if (source?.kind !== HOST.userSource) return undefined
    if (source.principal === undefined) return WAKE_ORIGIN.owner
    return adapters.has(source.principal?.kind) ? WAKE_ORIGIN.channel : undefined
  }

  const service = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    /**
     * Register the caller as the adapter of DSH principal kind `kind`. Refused `wake-invalid` for an
     * unidentified caller, a kind that is not a non-empty string or is the owner's, and
     * `wake-conflict` for a kind another registration holds. Returns the disposer; the registration
     * also ends with the caller's context.
     * @param {string} kind
     * @returns {() => void}
     */
    registerAdapter(kind) {
      const { caller: producer, ctx: owner } = callerOf(ctx, service, this, DIRECT_CHANNELS.register)
      if (typeof kind !== 'string' || kind === '' || kind === DIRECT_CHANNELS.ownerKind) {
        throw new WakeRefusal(WAKE_REFUSAL.invalid, DIRECT_CHANNELS.register)
      }
      if (adapters.has(kind)) throw new WakeRefusal(WAKE_REFUSAL.conflict, DIRECT_CHANNELS.register)
      const registration = Object.freeze({ producer })
      adapters.set(kind, registration)
      const release = () => { if (adapters.get(kind) === registration) adapters.delete(kind) }
      let unbind
      try { unbind = owner.effect(() => release, DIRECT_CHANNELS.label) } catch { unbind = undefined }
      return () => { release(); unbind?.() }
    },
  })

  return Object.freeze({ classify, isDirect: (message) => classify(message) !== undefined, service })
}
