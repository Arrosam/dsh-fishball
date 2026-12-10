/**
 * The pairing exchange at PATHS.pairExchange (docs/design/connector-mcp-qr/zero-config-pairing.md §5),
 * a handler for the token endpoint's `formRoute` (gate, form rules, limits, failure limiter, per-key
 * queue), served **only on the phone listener**. The QR's one-time code buys the long-term token
 * once, over the pinned TLS, so a photographed QR never holds a long-lived credential.
 *
 * Form: `client_id` (the phone's new agent id) and `code`. In order:
 * - no code: `invalid_request`; no valid agent id: `invalid_client` (neither counted);
 * - an unknown, used or expired code: `invalid_grant`, counted (a guess);
 * - the id already names an agent here: `invalid_grant` `id-taken`, not counted, the code kept
 *   (put back). Judged after the code, so only a code holder learns whether an id exists;
 * - otherwise the code is used up at once, a phone entry is made (so no entry exists for a QR
 *   nobody scanned) and bound to the id by the M3 redemption (./redeem.js), whose answer is returned
 *   with `client_secret` = the entry's token. A failure after the entry was made removes it again
 *   and is thrown (500), so no token stands that nobody holds.
 */
import { OAUTH_ERROR, isAgentId } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { SILENT_LOGGER } from '../mcp/oauth/constants.js'
import { EXCHANGE_FIELD, EXCHANGE_REFUSAL, LOG } from './constants.js'

const refused = (error, countedFailure, description = undefined) =>
  Object.freeze({ ok: false, error, countedFailure, ...(description === undefined ? {} : { description }) })
const NO_CODE = refused(OAUTH_ERROR.invalidRequest, false)
const NO_CLIENT = refused(OAUTH_ERROR.invalidClient, false)
const ID_TAKEN = refused(OAUTH_ERROR.invalidGrant, false, EXCHANGE_REFUSAL.idTaken)
const BAD_CODE = refused(OAUTH_ERROR.invalidGrant, true)

/** The redemption's refusal, as the error a failed exchange throws (its entry was removed). */
class ExchangeFailedError extends Error {}

/**
 * @param deps.codes - ./codes.js `createPairingCodes`
 * @param deps.tokens - the token registry (`createPhone`)
 * @param deps.pairs - the pair store (`list`)
 * @param deps.redemption - ./redeem.js `createPhoneRedemption` (binds the id, issues the access token)
 * @param deps.removeToken - `(entryKey) => Promise`: the settings writer's remove (the rollback)
 * @param deps.logger - `{warn}`
 */
export function createPairingExchange({ codes, tokens, pairs, redemption, removeToken, logger = SILENT_LOGGER }) {
  async function rollback(id, entryKey) {
    codes.drop(id)
    if (entryKey !== undefined) await removeToken(entryKey).catch((error) => logger.warn(LOG.format, LOG.exchangeRollbackFailed, diagnosticOf(error)))
  }

  return Object.freeze({
    async handle(form, ctx) {
      const code = form[EXCHANGE_FIELD.code]
      const clientId = ctx.client.clientId
      if (code === undefined) return NO_CODE
      if (clientId === undefined || !isAgentId(clientId)) return NO_CLIENT
      const id = codes.take(code)
      if (id === undefined) return BAD_CODE
      if (pairs.list().some((pair) => pair.id === clientId)) {
        codes.restore(id)
        return ID_TAKEN
      }
      let created
      try {
        created = await tokens.createPhone()
        const result = await redemption.handle(form, Object.freeze({ ...ctx, client: Object.freeze({ ...ctx.client, secret: created.value }) }))
        if (!result.ok) throw new ExchangeFailedError(result.error)
        codes.paired(id, created.entryKey)
        return Object.freeze({ ok: true, body: Object.freeze({ ...result.body, [EXCHANGE_FIELD.clientSecret]: created.value }) })
      } catch (error) {
        await rollback(id, created?.entryKey)
        throw error
      }
    },
  })
}
