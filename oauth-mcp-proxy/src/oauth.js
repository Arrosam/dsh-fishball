/**
 * Google OAuth for an installed (Desktop) client: PKCE values, the authorization URL, form posts to the
 * token and revoke endpoints, and the in-memory access-token source the proxy uses. Errors carry only
 * OAuth error codes and HTTP statuses, never a token, code or secret.
 */
import { createHash, randomBytes } from 'node:crypto'
import { MCP, OAUTH } from './constants.js'
import { MESSAGES } from './messages.js'
import { allowedTools, grantedScopes, joinScopes, refusedScopes } from './policy.js'

export class OAuthError extends Error {}

const base64url = (buffer) => buffer.toString('base64url')
export const randomToken = () => base64url(randomBytes(OAUTH.randomBytes))
export const challengeOf = (verifier) => base64url(createHash(OAUTH.digest).update(verifier).digest())

/** The authorization URL for one login attempt. */
export function authorizationUrl(endpoints, profile, { clientId, redirectUri, scopes, state, verifier }) {
  const url = new URL(endpoints.authEndpoint)
  const params = {
    client_id: clientId, redirect_uri: redirectUri, response_type: OAUTH.responseType, scope: joinScopes(scopes), state,
    code_challenge: challengeOf(verifier), code_challenge_method: OAUTH.challengeMethod, ...profile.authParams,
  }
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
  return url.href
}

/** POST a form; resolves with the HTTP status and the parsed JSON body ({} when none). */
export async function postForm(url, fields) {
  const response = await fetch(url, {
    method: MCP.post, headers: { [MCP.header.contentType]: OAUTH.form }, body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(OAUTH.tokenTimeoutMs),
  })
  const text = await response.text()
  let json = {}
  try { json = text ? JSON.parse(text) : {} } catch { json = {} }
  return { status: response.status, ok: response.ok, json }
}

/** A token-endpoint call; rejects with the OAuth error code (or HTTP status) on failure. */
export async function tokenRequest(endpoints, fields) {
  const { ok, status, json } = await postForm(endpoints.tokenEndpoint, fields)
  if (!ok || typeof json.access_token !== 'string') throw new OAuthError(MESSAGES.tokenRefused(typeof json.error === 'string' ? json.error : 'HTTP ' + status))
  return json
}

/** Best-effort revocation; never throws. */
export async function revoke(endpoints, token) {
  try { return (await postForm(endpoints.revokeEndpoint, { token })).ok } catch { return false }
}

/**
 * The scopes a token response grants, once they are within the profile's permitted set. Otherwise the
 * grant is revoked at Google (best effort, so no over-broad token stays alive) and refused. Used at
 * login and at every refresh.
 * @param {string[]} requested - what was asked for (see grantedScopes).
 * @param {string} [revocable] - the token to revoke; default the response's refresh or access token.
 * @throws OAuthError naming the refused scopes.
 */
export async function acceptGrant(endpoints, profile, json, requested, revocable = json.refresh_token ?? json.access_token) {
  const granted = grantedScopes(json, requested)
  const refused = refusedScopes(profile, granted)
  if (refused.length === 0) return granted
  await revoke(endpoints, revocable)
  throw new OAuthError(MESSAGES.scopeRefused(refused.map((scope) => scope || MESSAGES.noScope)))
}

/**
 * Access tokens from the stored refresh token, cached in memory until shortly before expiry. Every
 * refresh re-checks the granted scopes; the allowed tools follow the stored scopes that the latest
 * refresh still grants. The secret is read from the store only for the first refresh, so answers the
 * proxy gives locally never cause the Keychain prompt.
 */
export class TokenSource {
  /**
   * @param {object} endpoints - tokenEndpoint (and the others).
   * @param {object} profile - one of PROFILES.
   * @param {{scopes: string[]}} described - the stored scopes (KeychainStore.describe()); they only
   *   filter tools/list until the first refresh, which replaces them with the record's own scopes.
   * @param {() => Promise<object|null>} readRecord - reads the full stored sign-in.
   */
  constructor(endpoints, profile, described, readRecord, now = Date.now) {
    Object.assign(this, { endpoints, profile, readRecord, now })
    this.scopes = [...described.scopes]
    this.record = null
    this.token = null
    this.expiresAt = 0
    this.pending = null
  }

  allowedTools() { return allowedTools(this.profile, this.scopes) }

  /** @param {boolean} [force] - refresh even when the cached token is still valid (after a 401). */
  async accessToken(force = false) {
    if (!force && this.token && this.now() < this.expiresAt - OAUTH.expirySkewMs) return this.token
    // Concurrent callers share one refresh.
    this.pending ??= this.refresh().finally(() => { this.pending = null })
    return this.pending
  }

  async refresh() {
    this.token = null
    this.record ??= await this.readRecord()
    if (!this.record) throw new OAuthError(MESSAGES.notSignedIn)
    const { clientId, clientSecret, refreshToken } = this.record
    const json = await tokenRequest(this.endpoints, { grant_type: OAUTH.grant.refresh, client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken })
    const recorded = Array.isArray(this.record.scopes) ? this.record.scopes : []
    let granted
    try { granted = await acceptGrant(this.endpoints, this.profile, json, recorded, refreshToken) } catch (error) {
      this.scopes = []
      throw error
    }
    // From now on the record's own scopes (inside the secret) decide, not the comment attribute.
    this.scopes = recorded.filter((scope) => granted.includes(scope))
    this.token = json.access_token
    this.expiresAt = this.now() + (Number(json.expires_in) || 0) * OAUTH.msPerSecond
    return this.token
  }
}