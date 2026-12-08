/**
 * The QR redemption at PATHS.ticket (docs/design/connector-mcp-qr §5.3; owner decisions Q2, Q4,
 * Q7), as a handler for the token endpoint's `formRoute`, so it runs behind the token endpoint's
 * whole pipeline (gate with its `Origin` refusal, form checks, client authentication, address
 * ceiling, failure limiter, per-key limit and queue). Not an OAuth grant and not advertised.
 *
 * The credential is the machine client's (Q2: id + token): the QR's token as the client secret and
 * the phone's own agent id as the client id. Admitted only for an entry **Pair phone** made:
 * - unpaired: the id is bound as a machine pair (so `client_credentials` keeps working) asking for
 *   the name "Fishball Mobile" (a clash gets a generated name, the pair store's rule);
 * - already paired to this id: the same success again (a retry after a lost answer);
 * - anything else (no match, not a phone entry, paired to another id — "the token stops working"
 *   once the scan bound it, Q2/Q4 —, an id another entry holds) is the one counted
 *   `invalid_client`, so the answer never tells which.
 * The answer is the standard token response plus `client_id`, `name` and `mcp_url`.
 */
import { OAUTH_ERROR, oauthUrls } from '../../mcp-schema/index.js'
import { authenticate, issueAccess } from '../mcp/oauth/index.js'
import { isPageBound } from '../pairs/index.js'
import { PHONE_AGENT, REDEEM_FIELD } from './constants.js'

const refused = (countedFailure) => Object.freeze({ ok: false, error: OAUTH_ERROR.invalidClient, countedFailure })
// No secret at all guesses nothing (as client_credentials): not counted.
const UNAUTHENTICATED = refused(false)
const BAD_CREDENTIAL = refused(true)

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
      if (pairStore.pairOf(entry.entryKey) === undefined) await pairStore.pair(entry.entryKey, clientId, PHONE_AGENT.name, ctx.now)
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
