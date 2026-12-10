/**
 * The pairing exchange at PATHS.pairExchange (docs/design/connector-mcp-qr/zero-config-pairing.md §5),
 * a handler for the token endpoint's `formRoute` (gate, form rules, limits, failure limiter, per-key
 * queue), served **only on the phone listener**. The QR's one-time code buys the long-term token
 * once, over the pinned TLS, so a photographed QR never holds a long-lived credential.
 *
 * Form: `client_id` (the phone's new agent id) and `code`. In order:
 * - no code: `invalid_request`; no valid agent id: `invalid_client` (neither counted);
 * - an unknown, used or expired code: `invalid_grant`, counted (a guess);
 * - otherwise the code is taken, a phone entry is made (so no entry exists for a QR nobody scanned)
 *   and bound to the id by the M3 redemption (./redeem.js), whose answer is returned with
 *   `client_secret` = the entry's token;
 * - the id already names an agent here (the pair store's bind says so, the one judge of it, so a
 *   race between two exchanges for one id is decided there too): the entry is removed, the code put
 *   back, and the redemption's `invalid_grant` `id-taken` returned, not counted. Judged after the
 *   code, so only a code holder learns whether an id exists;
 * - any other failure after the entry was made removes it again and is thrown (500), so no token
 *   stands that nobody holds.
 */
import { OAUTH_ERROR, isAgentId } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { SILENT_LOGGER } from '../mcp/oauth/constants.js'
import { EXCHANGE_FIELD, LOG } from './constants.js'
import { ID_TAKEN, isIdTaken, refused } from './redeem.js'

const NO_CODE = refused(OAUTH_ERROR.invalidRequest, false)
const NO_CLIENT = refused(OAUTH_ERROR.invalidClient, false)
const BAD_CODE = refused(OAUTH_ERROR.invalidGrant, true)

/** The redemption's refusal, as the error a failed exchange throws (its entry was removed). */
class ExchangeFailedError extends Error {}

/**
 * @param deps.codes - ./codes.js `createPairingCodes`
 * @param deps.tokens - the token registry (`createPhone`)
 * @param deps.redemption - ./redeem.js `createPhoneRedemption` (binds the id, issues the access token)
 * @param deps.removeToken - `(entryKey) => Promise`: the settings writer's remove (the rollback)
 * @param deps.logger - `{warn}`
 */
export function createPairingExchange({ codes, tokens, redemption, removeToken, logger = SILENT_LOGGER }) {
  const removeEntry = (entryKey) => (entryKey === undefined ? Promise.resolve()
    : removeToken(entryKey).catch((error) => logger.warn(LOG.format, LOG.exchangeRollbackFailed, diagnosticOf(error))))

  return Object.freeze({
    async handle(form, ctx) {
      const code = form[EXCHANGE_FIELD.code]
      const clientId = ctx.client.clientId
      if (code === undefined) return NO_CODE
      if (clientId === undefined || !isAgentId(clientId)) return NO_CLIENT
      const id = codes.take(code)
      if (id === undefined) return BAD_CODE
      let created
      try {
        created = await tokens.createPhone()
        const result = await redemption.handle(form, Object.freeze({ ...ctx, client: Object.freeze({ ...ctx.client, secret: created.value }) }))
        if (isIdTaken(result)) {
          await removeEntry(created.entryKey)
          codes.restore(id)
          return ID_TAKEN
        }
        if (!result.ok) throw new ExchangeFailedError(result.error)
        codes.paired(id, created.entryKey)
        return Object.freeze({ ok: true, body: Object.freeze({ ...result.body, [EXCHANGE_FIELD.clientSecret]: created.value }) })
      } catch (error) {
        codes.drop(id)
        await removeEntry(created?.entryKey)
        throw error
      }
    },
  })
}
