/**
 * One interactive sign-in: a loopback listener receives Google's redirect (authorization code + PKCE),
 * the code is exchanged, the grant is checked against the profile's permitted scopes, and only then is
 * the sign-in stored in the Keychain. A refused grant is revoked so no over-broad token stays alive.
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { HTTP, KEYCHAIN, OAUTH } from './constants.js'
import { MESSAGES } from './messages.js'
import { allowedTools, requestedScopes } from './policy.js'
import { OAuthError, acceptGrant, authorizationUrl, randomToken, tokenRequest } from './oauth.js'

/** The Desktop-app client in Google's downloaded JSON; any other client type is refused. */
export async function readDesktopClient(file) {
  let json
  try { json = JSON.parse(await readFile(file, 'utf8')) } catch (error) { throw new OAuthError(MESSAGES.unreadableClient + (error.code ?? error.name)) }
  const client = json?.installed
  if (typeof client?.client_id !== 'string' || typeof client?.client_secret !== 'string' || !client.client_id || !client.client_secret) throw new OAuthError(MESSAGES.notDesktopClient)
  return { clientId: client.client_id, clientSecret: client.client_secret }
}

const loopbackOrigin = (port) => OAUTH.loopbackScheme + OAUTH.loopbackHost + (port === undefined ? '' : ':' + port)

function answer(response, status, text) {
  response.writeHead(status, HTTP.pageHeaders)
  response.end(text)
}

/**
 * Listen on 127.0.0.1 (OS port) for the redirect. `result` resolves with { code, respond } where
 * respond(ok) answers the browser once the outcome is known, or rejects (timeout, error, state mismatch).
 */
async function listenForCallback(state) {
  const server = createServer()
  let settle
  const result = new Promise((resolve, reject) => { settle = { resolve, reject } })
  const timer = setTimeout(() => settle.reject(new OAuthError(MESSAGES.loginTimeout)), OAUTH.loginTimeoutMs)
  server.on('request', (request, response) => {
    const url = new URL(request.url, loopbackOrigin())
    if (url.pathname !== OAUTH.callbackPath) return answer(response, HTTP.notFound, MESSAGES.page.notFound)
    const error = url.searchParams.get('error')
    const code = url.searchParams.get('code')
    const fail = (message) => { answer(response, HTTP.badRequest, MESSAGES.page.failed); settle.reject(new OAuthError(message)) }
    if (error !== null) return fail(MESSAGES.loginDenied(error))
    if (url.searchParams.get('state') !== state) return fail(MESSAGES.stateMismatch)
    if (!code) return fail(MESSAGES.loginDenied(MESSAGES.noCode))
    settle.resolve({ code, respond: (ok) => answer(response, ok ? HTTP.ok : HTTP.badRequest, ok ? MESSAGES.page.ok : MESSAGES.page.failed) })
  })
  await new Promise((resolve) => server.listen(0, OAUTH.loopbackHost, resolve))
  const close = () => { clearTimeout(timer); server.closeAllConnections(); server.close() }
  return { port: server.address().port, result, close }
}

/**
 * Run the sign-in and store it.
 * @param {object} options - { profile, endpoints, store, clientFile, optional: Set<'drafts'|'organize'>, browser: boolean, out }
 * @returns {Promise<{scopes: string[], tools: string[]}>}
 */
export async function login({ profile, endpoints, store, clientFile, optional, browser, out }) {
  const { clientId, clientSecret } = await readDesktopClient(clientFile)
  const scopes = requestedScopes(profile, optional)
  const state = randomToken()
  const verifier = randomToken()
  const listener = await listenForCallback(state)
  const redirectUri = loopbackOrigin(listener.port) + OAUTH.callbackPath
  try {
    const url = authorizationUrl(endpoints, profile, { clientId, redirectUri, scopes, state, verifier })
    out(MESSAGES.openUrl + '\n' + url + '\n' + MESSAGES.waiting)
    if (browser) spawn(OAUTH.browser, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
    const { code, respond } = await listener.result
    try {
      const json = await tokenRequest(endpoints, { grant_type: OAUTH.grant.code, code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret, code_verifier: verifier })
      const granted = await acceptGrant(endpoints, profile, json, scopes)
      if (typeof json.refresh_token !== 'string' || !json.refresh_token) throw new OAuthError(MESSAGES.noRefreshToken)
      await store.write({ version: KEYCHAIN.itemVersion, clientId, clientSecret, refreshToken: json.refresh_token, scopes: granted })
      respond(true)
      return { scopes: granted, tools: [...allowedTools(profile, granted)] }
    } catch (error) {
      respond(false)
      throw error
    }
  } finally {
    listener.close()
  }
}