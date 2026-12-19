/**
 * The connector's browser authorization (task C-OAUTH-WEB; design §5.5a; R-OA-11…20). C-WIRE mounts
 * it: builds the approval handler with C-HTTP's `RequestGate`, C-OAUTH's `originOf`,
 * `OAuthTokenStore` and `FailureLimiter`, C-TOKENS' `TokenRegistry` and C-PAIR's `PairStore`; binds
 * it with `createApprovalListener`; and registers the two grants with C-OAUTH's `GrantRegistry`
 * (K1b). One CIMD fetcher is shared by the approval page and the grants; the JWKS fetcher and
 * client-assertion verifier add private_key_jwt authentication to both browser grants.
 */
export { createApprovalHandler } from './approval.js'
export { approvalOriginFor } from './origin.js'
export { createApprovalListener } from './listener.js'
export { createCimdFetcher } from './cimd.js'
export { createJwksFetcher } from './jwks.js'
export { CLIENT_ASSERTION_REFUSAL, createClientAssertionVerifier } from './client-assertion.js'
export { createAuthorizationCodeGrant, createRefreshTokenGrant } from './grants.js'
