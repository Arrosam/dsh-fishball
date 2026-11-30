/** Which scopes a sign-in may hold and which tools they unlock (pure functions over a profile). */
import { OAUTH } from './constants.js'

/**
 * The tools the granted scopes unlock.
 * @param {object} profile - one of PROFILES.
 * @param {string[]} grantedScopes - scope URLs; unknown ones add nothing.
 * @returns {Set<string>} tool names that may be listed and called.
 */
export function allowedTools(profile, grantedScopes) {
  return new Set(grantedScopes.flatMap((scope) => Object.hasOwn(profile.tools, scope) ? profile.tools[scope] : []))
}

/**
 * The granted scopes the profile does not permit; every one of them is a reason to refuse the grant.
 * An empty grant is refused too (reported as the empty string).
 */
export function refusedScopes(profile, grantedScopes) {
  if (grantedScopes.length === 0) return ['']
  const permitted = new Set(Object.values(profile.scopes))
  return grantedScopes.filter((scope) => !permitted.has(scope))
}

/**
 * The scopes a token response grants. Google omits `scope` only when it equals the request, so
 * `requested` must be what was really asked for: the login's request, or at refresh the scopes in
 * the Keychain record's secret part (never the unprotected comment attribute).
 */
export function grantedScopes(tokenResponse, requested) {
  return typeof tokenResponse.scope === 'string' ? tokenResponse.scope.split(/\s+/).filter(Boolean) : [...requested]
}

/** The scope URLs a login requests: the required one plus each selected optional one. */
export function requestedScopes(profile, selectedOptional) {
  return [profile.requiredScope, ...profile.optionalScopes.filter((key) => selectedOptional.has(key))].map((key) => profile.scopes[key])
}

export const joinScopes = (scopes) => scopes.join(OAUTH.scopeSeparator)
