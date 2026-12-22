/**
 * Two real DSHs for the connected look (main-look.test.mjs): one with the connector (its embed-UI included)
 * and a standalone Fishball (fishball-core with the board it bundles) that has the first as a target. Each
 * stops and starts on its own; the connector's DSH keeps its port, since the target's URL is saved.
 *
 * Only public surfaces: the connector's and Fishball's owner routes, DSH's settings and credential services,
 * the main session's own tool, and the stock MCP client. Nothing of either product is imported.
 */
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { bootHost, newHome, removeHome, untilValue } from '@dsh-instance/test-helpers/host-dsh'
import { hostedLinks, HOSTED } from '@dsh-instance/test-helpers/hosted'
import { importSdk } from '@dsh-instance/test-helpers/sdk'
import { siblingPackage } from '@dsh-instance/test-helpers/siblings'
import { POLL_MS, tokenEntries, uiState } from './hosted-world.mjs'

/** The two products' documented surfaces (connector mcp-schema README and ui.d.ts; core contracts README; board project-icon.md). */
export const LOOK = Object.freeze({
  connectorNs: 'dsh-connector',
  createToken: '/api/dsh-connector/tokens/create',
  /** GET, server-sent events: one UI snapshot at once and one per change. */
  events: '/api/dsh-connector/ui/events',
  mcp: '/api/agent/mcp',
  issuer: '/api/agent/oauth',
  protocol: '2026-07-28',
  pairTool: 'pair',
  identityTool: 'embed-ui.identity.set',
  fishballNs: 'fishball-core',
  targets: '/api/fishball/targets',
  addTarget: '/api/fishball/targets/add',
  mainSession: '/api/fishball/session',
  iconTool: 'set_project_icon',
})
const FIXTURE = Object.freeze({
  label: Object.freeze({ fishball: 'Look Fishball', reader: 'Look reader' }),
  readerId: 'look-listing-reader',
  client: Object.freeze({ name: 'fbtest-look', version: '0.0.0' }),
})
const SSE = Object.freeze({ end: '\n\n', data: 'data:' })

/** Added credentials (core contracts README): FISHBALL_TARGET_TOKEN_<id>__<epoch>, `-` written `_`. */
const tokenRef = ({ targetId, endpointEpoch }) => 'FISHBALL_TARGET_TOKEN_' + [targetId, endpointEpoch].map((part) => part.replaceAll('-', '_')).join('__')

const connectorLinks = () => hostedLinks().filter(({ name }) => name !== HOSTED.instance.name)
const AMENITIES = Object.freeze(['fishball-taskboard', 'fishball-heartbeat', 'fishball-consultant'])
// Core's patch inserts its amenities' rows. In a checkout they lie outside core's folder, so each is linked beside
// it as a plain dependency (never a bundle): DSH resolves its own packages only for folders the profile links.
const fishballLinks = () => [
  { name: 'fishball-shared', dir: siblingPackage('fishball', 'shared'), bundle: false },
  ...AMENITIES.map((name) => ({ name, dir: siblingPackage('fishball', name), bundle: false })),
  { name: 'fishball-core', dir: siblingPackage('fishball', 'core') },
]

/** The JSON of an owner route that must answer {ok: true} (the refusal is shown, never a success body: it may hold a token). */
async function owned(host, route, body) {
  const answer = await host.post(route, body)
  if (answer.json?.ok !== true) throw new Error('harness: ' + route + ' answered ' + answer.status + ' ' + answer.json?.code)
  return answer.json
}

/** What a UI snapshot says of one principal: its look and its drawing, null when it has none. */
export const lookIn = (state, key) => ({ appearance: state.appearances?.[key] ?? null, icon: state.icons?.[key] ?? null })
/** The look of a principal the connector knows nothing about. */
export const NO_LOOK = Object.freeze({ appearance: null, icon: null })

/** One reader of the connector's snapshot stream, from its first frame on. */
class LookStream {
  #abort = new AbortController()
  #frames = []
  #ended
  #last = NO_LOOK

  static async open(host) {
    const stream = new LookStream()
    const response = await fetch(host.origin + LOOK.events, { headers: { cookie: host.cookie }, signal: stream.#abort.signal })
    if (!response.ok) throw new Error('harness: the UI stream answered ' + response.status)
    stream.#pump(response.body).then(() => new Error('the UI stream ended'), (error) => error).then((error) => { stream.#ended = error })
    return stream
  }

  async #pump(body) {
    let text = ''
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
      const parts = (text + chunk).split(SSE.end)
      text = parts.pop()
      for (const part of parts) {
        const data = part.split('\n').filter((line) => line.startsWith(SSE.data)).map((line) => line.slice(SSE.data.length)).join('\n')
        if (data) this.#frames.push(JSON.parse(data))
      }
    }
  }

  /** The principal's next look that differs from the one before it, whichever frame brings it. */
  next(key) {
    return untilValue(() => {
      while (this.#frames.length > 0) {
        const look = lookIn(this.#frames.shift(), key)
        if (!isDeepStrictEqual(look, this.#last)) return this.#last = look
      }
      if (this.#ended) throw this.#ended
    }, POLL_MS)
  }

  /** Every look up to and including `expected`. */
  async through(key, expected) {
    const seen = []
    do seen.push(await this.next(key)); while (!isDeepStrictEqual(seen.at(-1), expected))
    return seen
  }

  close() { this.#abort.abort() }
}

/** One DSH of the pair: `start()` boots it on its own home, again after `stop()`. */
class Side {
  constructor(sdk, label, links, { keepPort = false } = {}) { Object.assign(this, { sdk, label, links, keepPort, home: newHome(label) }) }

  async start() {
    this.host = await bootHost(this.home, { sdk: this.sdk, links: this.links(), port: this.port })
    if (this.keepPort) this.port = new URL(this.host.origin).port
  }

  stop() { return this.host?.stop() }

  async close() {
    await this.stop()
    removeHome(this.home, this.label)
  }
}

export class LookPair {
  constructor(sdk) {
    this.sdk = sdk
    this.connector = new Side(sdk, 'look-connector', connectorLinks, { keepPort: true })
    this.fishball = new Side(sdk, 'look-fishball', fishballLinks)
  }

  /** Boot the connector's DSH and follow its stream from the first frame. */
  async startConnector() {
    await this.connector.start()
    this.stream = await LookStream.open(this.connector.host)
  }

  async stopConnector() {
    this.stream?.close()
    await this.connector.stop()
  }

  /** Give Fishball a fresh token of the connector, as the owner does: Add a DSH, then the pasted token. */
  async pair() {
    const token = await owned(this.connector.host, LOOK.createToken, { label: FIXTURE.label.fishball })
    this.entryKey = token.entryKey
    const url = this.connector.host.origin + LOOK.mcp
    await owned(this.fishball.host, LOOK.addTarget, { url })
    const target = (await this.fishball.host.get(LOOK.targets)).json.targets.find((t) => t.url === url)
    await this.fishball.host.call('credentialSet', { ref: tokenRef(target), value: token.value })
    const entry = await this.entryWhen((e) => e?.paired && e.connected)
    this.key = (await uiState(this.connector.host)).targets.find((t) => t.id === entry.id).key
  }

  /** Wait until Fishball's token entry (undefined once removed) satisfies `test`; answers it. */
  entryWhen(test) {
    return untilValue(async () => { const entry = (await tokenEntries(this.connector.host)).find((e) => e.key === this.entryKey); return test(entry) && (entry ?? true) }, POLL_MS)
  }

  /** What the state route says now of Fishball's main session. */
  async look() { return lookIn(await uiState(this.connector.host), this.key) }

  /** Remove every token entry, as Delete and Save on the connector's settings page do. */
  unpair() { return this.connector.host.call('settingsUpdate', { ns: LOOK.connectorNs, patch: { tokens: [] } }) }

  /** Save the main session's appearance, as the settings card's Save does. */
  save(appearance) { return this.fishball.host.call('settingsUpdate', { ns: LOOK.fishballNs, patch: { appearance } }) }
  async saved() { return (await this.fishball.host.call('settingsValue', { ns: LOOK.fishballNs })).appearance }

  /** Draw (or, with `svg` null, clear) the main session's icon with that session's own tool. */
  async draw(args) {
    const { sessionId } = (await this.fishball.host.post(LOOK.mainSession, {})).json
    const tool = { sessionId, name: LOOK.iconTool }
    // The board attaches its tools to the main session once its own storage is open.
    await untilValue(() => this.fishball.host.call('agentHasTool', tool), POLL_MS)
    return this.fishball.host.call('agentTool', { ...tool, args })
  }

  /** The principals that have a look now. */
  async principals() { return Object.keys((await uiState(this.connector.host)).appearances ?? {}) }

  /** The tools another agent of this connector is listed once paired, read with the SDK's stock MCP client. */
  async listing() {
    const { origin } = this.connector.host
    const { value } = await owned(this.connector.host, LOOK.createToken, { label: FIXTURE.label.reader })
    const { Client, ClientCredentialsProvider, StreamableHTTPClientTransport } = await importSdk(this.sdk, '@modelcontextprotocol/client', path.join('dist', 'index.mjs'))
    const authProvider = new ClientCredentialsProvider({ clientId: FIXTURE.readerId, clientSecret: value, expectedIssuer: origin + LOOK.issuer })
    const client = new Client(FIXTURE.client, { capabilities: {}, versionNegotiation: { mode: { pin: LOOK.protocol } } })
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + LOOK.mcp), { authProvider }))
    try {
      const paired = await client.callTool({ name: LOOK.pairTool, arguments: {} })
      if (paired.isError) throw new Error('harness: the listing reader could not pair')
      return (await client.listTools()).tools
    } finally { await client.close() }
  }

  async close() {
    this.stream?.close()
    // Both homes go even when one DSH cannot stop.
    const results = await Promise.allSettled([this.fishball.close(), this.connector.close()])
    const failed = results.find((r) => r.status === 'rejected')
    if (failed) throw failed.reason
  }
}
