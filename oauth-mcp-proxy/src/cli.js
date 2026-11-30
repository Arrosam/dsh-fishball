/**
 * Command-line entry: parses options, resolves the profile and endpoints, and runs login, status,
 * logout or serve. Output never contains a secret; `serve` keeps stdout for JSON-RPC only.
 */
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline'
import { EXIT, PROFILES, URLS } from './constants.js'
import { MESSAGES } from './messages.js'
import { allowedTools } from './policy.js'
import { KeychainStore } from './keychain.js'
import { TokenSource, revoke } from './oauth.js'
import { login } from './login.js'
import { McpProxy } from './proxy.js'

class UsageError extends Error {}

const COMMON = {
  profile: { type: 'string', default: PROFILES.gmailSelf.id }, keychain: { type: 'string' }, service: { type: 'string' },
  upstream: { type: 'string' }, 'auth-endpoint': { type: 'string' }, 'token-endpoint': { type: 'string' }, 'revoke-endpoint': { type: 'string' },
}
// --no-read-prompt exists for throwaway test keychains only (keychain.js explains the default).
const LOGIN = { 'client-file': { type: 'string' }, drafts: { type: 'boolean' }, organize: { type: 'boolean' }, 'no-browser': { type: 'boolean' }, 'no-read-prompt': { type: 'boolean' } }
const COMMANDS = { login: { ...COMMON, ...LOGIN }, status: COMMON, logout: COMMON, serve: COMMON }
/** Endpoint option → profile field. */
const ENDPOINTS = { upstream: 'upstream', 'auth-endpoint': 'authEndpoint', 'token-endpoint': 'tokenEndpoint', 'revoke-endpoint': 'revokeEndpoint' }

function checkedUrl(text) {
  let url
  try { url = new URL(text) } catch { throw new UsageError(MESSAGES.badUrl + text) }
  const local = url.protocol === URLS.plain && URLS.loopbackHosts.includes(url.hostname)
  if (url.protocol !== URLS.secure && !local) throw new UsageError(MESSAGES.badUrl + text)
  return url.href
}

function setup(command, argv) {
  if (!Object.hasOwn(COMMANDS, command)) throw new UsageError(MESSAGES.usage)
  let values
  try { ({ values } = parseArgs({ args: argv, options: COMMANDS[command], strict: true, allowPositionals: false })) } catch (error) { throw new UsageError(error.message + '\n' + MESSAGES.usage) }
  const profile = Object.values(PROFILES).find((p) => p.id === values.profile)
  if (!profile) throw new UsageError(MESSAGES.unknownProfile + values.profile)
  const endpoints = Object.fromEntries(Object.entries(ENDPOINTS).map(([option, field]) => [field, checkedUrl(values[option] ?? profile[field])]))
  let store
  try { store = new KeychainStore({ keychain: values.keychain, service: values.service, account: profile.id, readPrompt: !values['no-read-prompt'] }) } catch (error) { throw new UsageError(error.message) }
  return { values, profile, endpoints, store }
}

const listing = (profile, scopes) => [MESSAGES.scopes, ...scopes.map((s) => '  ' + s), MESSAGES.tools, ...[...allowedTools(profile, scopes)].map((t) => '  ' + t)].join('\n')

async function serve({ profile, endpoints, store }, io) {
  const described = await store.describe()
  if (!described) { io.err(MESSAGES.notSignedIn); return EXIT.failed }
  const tokens = new TokenSource(endpoints, profile, described, () => store.read())
  const proxy = new McpProxy({ upstream: endpoints.upstream, tokens, anonymousMethods: profile.anonymousMethods, send: (message) => io.stdout.write(JSON.stringify(message) + '\n'), log: io.err })
  io.err(MESSAGES.serveReady + endpoints.upstream)
  const pending = new Set()
  const lines = createInterface({ input: io.stdin, crlfDelay: Infinity })
  // Requests run concurrently (a slow tool call must not block ping or cancellation).
  for await (const line of lines) {
    const task = proxy.receive(line).catch((error) => io.err(error.message)).finally(() => pending.delete(task))
    pending.add(task)
  }
  await Promise.all(pending)
  return EXIT.ok
}

const RUN = {
  async login(context, io) {
    const { values } = context
    if (!values['client-file']) throw new UsageError(MESSAGES.usage)
    // Each optional scope key is also its login flag (--drafts, --organize).
    const optional = new Set(context.profile.optionalScopes.filter((key) => values[key]))
    const result = await login({ ...context, clientFile: values['client-file'], optional, browser: !values['no-browser'], out: io.out })
    io.out(MESSAGES.signedIn + '\n' + listing(context.profile, result.scopes))
    return EXIT.ok
  },
  async status({ profile, store }, io) {
    // Attributes only: reading the secret would show the Keychain prompt (keychain.js).
    const record = await store.describe()
    io.out(record ? MESSAGES.signedInStatus + profile.id + ').\n' + listing(profile, record.scopes ?? []) : MESSAGES.notSignedIn)
    return EXIT.ok
  },
  async logout({ endpoints, store }, io) {
    if (!await store.describe()) { io.out(MESSAGES.nothingToRemove); return EXIT.ok }
    // Reading the token to revoke it shows the Keychain prompt once. The item is deleted even when the
    // user denies that prompt (then the token is not revoked; README explains how to revoke it).
    try {
      const record = await store.read()
      if (typeof record?.refreshToken === 'string') await revoke(endpoints, record.refreshToken)
    } catch (error) {
      io.err(error.message)
    } finally {
      await store.remove()
    }
    io.out(MESSAGES.loggedOut)
    return EXIT.ok
  },
  serve,
}

/**
 * Run one command.
 * @param {string[]} argv - arguments after the script.
 * @param {object} io - { stdin, stdout, out(text), err(text) }.
 * @returns {Promise<number>} the exit code.
 */
export async function main(argv, io) {
  const [command, ...rest] = argv
  try {
    const context = setup(command, rest)
    return await RUN[command](context, io)
  } catch (error) {
    io.err(error.message)
    return error instanceof UsageError ? EXIT.usage : EXIT.failed
  }
}