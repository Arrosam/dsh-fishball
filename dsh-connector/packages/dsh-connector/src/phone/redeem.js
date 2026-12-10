/**
 * The phone credential's redemption (docs/design/connector-mcp-qr §5.3; owner decisions Q2, Q4, Q7),
 * run only by the pairing exchange (./exchange.js) on the phone listener, inside the token endpoint's
 * pipeline. (Its own public route, PATHS.ticket, went with QR v1.) Not an OAuth grant.
 *
 * The credential is the machine client's (Q2: id + token): the QR's token as the client secret and
 * the phone's own agent id as the client id. Admitted only for an entry **Pair phone** made:
 * - unpaired: the id is bound as a machine pair (so `client_credentials` keeps working) asking for
 *   the name "Fishball Mobile" (a clash gets a generated name, the pair store's rule);
 * - already paired to this id: the same success again (a retry after a lost answer);
 * - an id another pair holds: `invalid_grant` `id-taken`, not counted (ID_TAKEN). The pair store's
 *   bind is the one judge of it, so two exchanges racing for one id get one success and one
 *   `id-taken`;
 * - anything else (no match, not a phone entry, paired to another id — "the token stops working"
 *   once the scan bound it, Q2/Q4) is the one counted `invalid_client`, so the answer never tells which.
 * The answer is the standard token response plus `client_id`, `name` and `mcp_url`.
 */
import { OAUTH_ERROR, REFUSAL, oauthUrls } from '../../mcp-schema/index.js'
import { authenticate, issueAccess } from '../mcp/oauth/index.js'
import { isPageBound } from '../pairs/index.js'
import { EXCHANGE_REFUSAL, PHONE_AGENT, REDEEM_FIELD } from './constants.js'

/** A GrantHandler refusal: the OAuth `error`, whether it counts as a failure, and an optional `error_description`. */
export const refused = (error, countedFailure, description = undefined) =>
  Object.freeze({ ok: false, error, countedFailure, ...(description === undefined ? {} : { description }) })
// No secret at all guesses nothing (as client_credentials): not counted.
const UNAUTHENTICATED = refused(OAUTH_ERROR.invalidClient, false)
const BAD_CREDENTIAL = refused(OAUTH_ERROR.invalidClient, true)
/** The id names another agent here: judged only after the code and the entry's secret, so only a code holder learns it. */
export const ID_TAKEN = refused(OAUTH_ERROR.invalidGrant, false, EXCHANGE_REFUSAL.idTaken)
/** Whether a redemption answer is the id-taken refusal (judged by value: the answer is a GrantResult, not an identity). */
export const isIdTaken = (result) => result.ok === false && result.error === ID_TAKEN.error && result.description === ID_TAKEN.description

/**
 * @param deps.tokenStore - the K1 `OAuthTokenStore` (`putAccess`)
 * @param deps.tokenRegistry - the token registry (`match`; entries carry `phone`)
 * @param deps.pairStore - the pair store (`pairOf`, `pair`)
 * @returns `{handle(form, ctx)}`, the K1b GrantHandler shape the token endpoint's `formRoute` runs
 */
export function createPhoneRedemption({ tokenStore, tokenRegistry, pairStore }) {
  return Object.freeze({
    async handle(form, ctx) {
      if (ctx.client.secret === undefined || ctx.client.clientId === undefined) return UNAUTHENTICATED
      const found = authenticate(tokenRegistry, ctx.client)
      if (found === undefined || found.entry.phone !== true) return BAD_CREDENTIAL
      const { entry, clientId } = found
      // Bind only an unpaired entry; then judge the pair as it stands, which also settles a race
      // with another redemption or a `pair` call: only the id that holds the entry succeeds.
      if (pairStore.pairOf(entry.entryKey) === undefined) {
        const bound = await pairStore.pair(entry.entryKey, clientId, PHONE_AGENT.name, ctx.now)
        if (bound.code === REFUSAL.idTaken) return ID_TAKEN
      }
      const pair = pairStore.pairOf(entry.entryKey)
      if (pair === undefined || pair.id !== clientId || isPageBound(pair)) return BAD_CREDENTIAL
      const audience = oauthUrls(ctx.origin).resource
      return Object.freeze({
        ok: true,
        body: Object.freeze({
          ...issueAccess(tokenStore, { entry, clientId, audience, pair, now: ctx.now }),
          [REDEEM_FIELD.clientId]: clientId,
          [REDEEM_FIELD.name]: pair.name,
          [REDEEM_FIELD.mcpUrl]: audience,
        }),
      })
    },
  })
}
