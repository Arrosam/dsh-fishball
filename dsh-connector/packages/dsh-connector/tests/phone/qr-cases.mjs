/**
 * QR-V1: the pairing QR is the installed app's v1 again (token-first item 1, R1.1–R1.2; ARCH §1, §4).
 *
 * - pairingPayload({mcpUrl, token, dshName}) is exactly
 *   'fishball://pair?v=1&mcp=' + enc(mcpUrl) + '&t=' + enc(token) + '&n=' + enc(dshName), enc = encodeURIComponent:
 *   Equivalence Partitioning over the characters that need encoding (& = ? # % +, space, Unicode) in each of n and t,
 *   Boundary Value Analysis on n (empty → 'n=' present and empty) and t (one character).
 * - Every payload is read by the app's published rules, restated here as an independent decoder (appRead): scheme
 *   fishball, host pair, v == 1; mcp an https URL with a host, path exactly /api/agent/mcp, no query, fragment or
 *   userinfo; t non-empty; n optional. The decoded values must be the inputs.
 * - mcpUrl for a tunnel host h is mcp-schema's oauthUrls('https://' + h).resource (what the redemption answers as
 *   mcp_url), and that payload passes the app's rules.
 * - qrSvg and loadQrRenderer draw with the real, pinned qrcode (imported statically here: a missing package fails
 *   this file, it is never skipped).
 * Level: unit over src/phone/qr.js.
 */
import assert from 'node:assert/strict'
import QRCode from 'qrcode'
import { PAIRING, PATHS, QR_V1, oauthUrls } from './constants.mjs'
import { qrModule } from './subject.mjs'

const ID = Object.freeze({ shape: 'QR-V1-EP-01', encode: 'QR-V1-EP-02', bva: 'QR-V1-BVA-01', mcp: 'QR-V1-EP-03', rules: 'QR-V1-DT-01', draw: 'QR-V1-EP-04' })
const F = QR_V1.field
/** Fixture inputs. */
const SAMPLE = Object.freeze({
  mcpUrl: oauthUrls('https://' + QR_V1.tunnelHost).resource,
  token: 'dsht_Q1w2E3r4T5y6U7i8O9p0-_aSdFgHjKlZxCvBnMqWeRtYu',
  dshName: 'Studio DSH',
})
/** Values that need percent-encoding, one class per row. */
const SPECIALS = Object.freeze([
  ['ampersand', 'a&b'], ['equals sign', 'a=b'], ['question mark', 'a?b'], ['hash', 'a#b'], ['percent', '100%'], ['plus', 'a+b'],
  ['space', 'Studio DSH'], ['Unicode', '北京 ünï 🐟'], ['all of them', 'Studio DSH & ünï/?=#%+'],
])

/** The payload the requirement spells for these inputs. */
const expected = ({ mcpUrl, token, dshName }) => QR_V1.prefix + F.version + '=' + QR_V1.version + '&' + F.mcp + '=' + encodeURIComponent(mcpUrl) + '&' + F.token + '=' + encodeURIComponent(token) + '&' + F.name + '=' + encodeURIComponent(dshName)

/**
 * The installed app's published parsing rules (ARCH §1; restated, not the product's code): throws on a payload the app
 * refuses, else answers the values it reads {mcp, t, n}. Unknown parameters are ignored, as the app ignores them.
 */
export function appRead(payload) {
  const url = new URL(payload)
  assert.equal(url.protocol, QR_V1.scheme, 'scheme')
  assert.equal(url.host, QR_V1.host, 'host')
  const q = url.searchParams
  assert.equal(q.get(F.version), QR_V1.version, 'v')
  const mcp = q.get(F.mcp)
  assert.equal(typeof mcp, 'string', 'no mcp')
  assert.ok(!mcp.includes('?') && !mcp.includes('#'), 'mcp has a query or fragment')
  const m = new URL(mcp)
  assert.equal(m.protocol, QR_V1.mcpScheme, 'mcp is not https')
  assert.ok(m.hostname.length > 0, 'mcp has no host')
  assert.ok(m.username === '' && m.password === '' && !m.href.slice(m.protocol.length + 2).split('/')[0].includes('@'), 'mcp has userinfo')
  assert.equal(m.pathname, PATHS.mcp, 'mcp path')
  assert.equal(m.search + m.hash, '', 'mcp query or fragment')
  const t = q.get(F.token)
  assert.ok(typeof t === 'string' && t.length > 0, 't is empty')
  return { mcp, t, n: q.has(F.name) ? q.get(F.name) : undefined }
}

/** Registers the QR v1 rows through `counter` (../support/case-count.mjs). */
export function registerQrCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, fn)
  const payloadOf = async (input) => (await qrModule(sdk)).pairingPayload(input)
  /** The payload is exactly the spelled one and the app reads the inputs back. */
  const assertV1 = async (input) => {
    const payload = await payloadOf(input)
    assert.equal(payload, expected(input))
    assert.deepEqual(appRead(payload), { mcp: input.mcpUrl, t: input.token, n: input.dshName })
    return payload
  }

  row(ID.shape, 'sample', 'a tunnel MCP URL, a dsht_ token, a plain DSH name → exactly the v1 payload; the app reads the three values back', async () => {
    const payload = await assertV1(SAMPLE)
    assert.ok(payload.startsWith(QR_V1.prefix + F.version + '=' + QR_V1.version + '&'), payload)
  })
  row(ID.shape, 'field order', `the parameters are exactly ${QR_V1.order.join(', ')}, in that order, each once`, async () => {
    assert.deepEqual([...new URL(await payloadOf(SAMPLE)).searchParams.keys()], [...QR_V1.order])
  })
  for (const [part, value] of SPECIALS) {
    row(ID.encode, `name: ${part}`, `dshName ${JSON.stringify(value)} is encodeURIComponent-ed in n; the app reads it back unchanged`, async () => {
      await assertV1({ ...SAMPLE, dshName: value })
    })
    row(ID.encode, `token: ${part}`, `token ${JSON.stringify(value)} is encodeURIComponent-ed in t; the app reads it back unchanged`, async () => {
      await assertV1({ ...SAMPLE, token: value })
    })
  }
  row(ID.encode, 'mcp', 'the MCP URL is encodeURIComponent-ed (its ":" and "/" too) and read back unchanged', async () => {
    const payload = await assertV1(SAMPLE)
    assert.ok(payload.includes('&' + F.mcp + '=' + encodeURIComponent(SAMPLE.mcpUrl) + '&'), payload)
  })
  row(ID.bva, 'empty name', 'dshName "" → the payload ends with "&n=": n is present and empty', async () => {
    const payload = await assertV1({ ...SAMPLE, dshName: '' })
    assert.ok(payload.endsWith('&' + F.name + '='), payload)
    assert.equal(appRead(payload).n, '')
  })
  row(ID.bva, 'one-character token', 'a one-character token → t=<it>; the app accepts it (t non-empty)', async () => {
    await assertV1({ ...SAMPLE, token: 'x' })
  })
  row(ID.mcp, 'tunnel host', `mcpUrl for ${QR_V1.tunnelHost} is oauthUrls('https://' + host).resource = https://${QR_V1.tunnelHost}${PATHS.mcp}, and its payload passes the app's rules`, async () => {
    const mcpUrl = oauthUrls('https://' + QR_V1.tunnelHost).resource
    assert.equal(mcpUrl, 'https://' + QR_V1.tunnelHost + PATHS.mcp)
    assert.equal(appRead(await payloadOf({ ...SAMPLE, mcpUrl })).mcp, mcpUrl)
  })
  // The oracle's own check: the restated rules are not vacuous (each payload breaks one rule and is refused).
  row(ID.rules, 'restated rules refuse', 'appRead refuses a v2 payload, another scheme or host, an http / query / fragment / userinfo / other-path mcp, and an empty t', async () => {
    /** A hand-built payload: the sample with `change` applied (fixture, not the product's builder). */
    const built = ({ prefix = QR_V1.prefix, v = QR_V1.version, mcpUrl = SAMPLE.mcpUrl, token = SAMPLE.token } = {}) => prefix + new URLSearchParams([[F.version, v], [F.mcp, mcpUrl], [F.token, token], [F.name, SAMPLE.dshName]]).toString()
    const good = built()
    const bad = [
      built({ v: '2' }), built({ prefix: 'other://pair?' }), built({ prefix: 'fishball://pairx?' }),
      built({ mcpUrl: 'http://' + QR_V1.tunnelHost + PATHS.mcp }), built({ mcpUrl: SAMPLE.mcpUrl + '?a=1' }), built({ mcpUrl: SAMPLE.mcpUrl + '#x' }),
      built({ mcpUrl: 'https://u:p@' + QR_V1.tunnelHost + PATHS.mcp }), built({ mcpUrl: 'https://' + QR_V1.tunnelHost + PATHS.token }), built({ token: '' }),
    ]
    for (const payload of bad) assert.throws(() => appRead(payload), payload)
    assert.doesNotThrow(() => appRead(good + '&fp=ignored'), 'an unknown parameter must be ignored')
  })

  // ---------------------------------------------------------------- the drawing (R1.2)
  row(ID.draw, 'qrSvg', 'qrSvg(a v1 payload) resolves an SVG string: qrcode\'s own SVG (error correction M) of exactly that payload', async () => {
    const payload = expected(SAMPLE)
    const svg = await (await qrModule(sdk)).qrSvg(payload)
    assert.equal(typeof svg, 'string')
    assert.match(svg, PAIRING.svgStart)
    assert.equal(svg, await QRCode.toString(payload, { ...PAIRING.qrOptions }))
  })
  row(ID.draw, 'loadQrRenderer', 'loadQrRenderer() resolves a drawer whose SVG of a v1 payload equals qrSvg\'s', async () => {
    const mod = await qrModule(sdk)
    assert.equal(typeof mod.loadQrRenderer, 'function', 'qr.js exports no loadQrRenderer()')
    const payload = expected(SAMPLE)
    const draw = await mod.loadQrRenderer()
    assert.equal(await draw(payload), await mod.qrSvg(payload))
  })
}
