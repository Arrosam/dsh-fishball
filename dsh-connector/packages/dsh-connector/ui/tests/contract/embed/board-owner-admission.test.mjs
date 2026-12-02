// The route adapter runs after DSH admits the owner; it must still derive
// the parent from this request, never from a caller-controlled JSON field.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { routes } from '../../../src/host/routes.js'

const PATH = '/api/dsh-connector-ui/board/admit'
const SERVICE = 'dshConnectorUi'
const HOST = 'connector.example.test'
const PARENT = 'https://' + HOST
const BOARD = 'https://fishball.example.test'
const INPUT = Object.freeze({ key: 'paired:agent', nonce: randomUUID() })
const HTTP = Object.freeze({ ok: 200, badRequest: 400 })
const TICKET = [16, 32].map((bytes) => randomBytes(bytes).toString('base64url')).join('.')
const RESULT = Object.freeze({
  ok: true, url: BOARD + '/team/api/fishball-board-embed/page?' + new URLSearchParams({ parent: PARENT, nonce: INPUT.nonce }),
  origin: BOARD, ticket: TICKET,
})

function ownerRoute() {
  const calls = []
  const api = { apiVersion: 1, async boardAdmission(input) { calls.push(input); return RESULT } }
  const route = routes({ get: (name) => name === SERVICE ? api : undefined }).find((row) => row.path === PATH)
  assert.ok(route.methods.includes('POST'))
  const request = (origin, body = INPUT, host = HOST) => route.fetch(new Request('http://dsh.internal' + PATH, {
    method: 'POST', headers: { host, ...(origin === undefined ? {} : { origin }), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  return { calls, request }
}

test('board admission on an HTTPS mount derives parent from verified Host/Origin and does not cache a ticket', async () => {
  const { calls, request } = ownerRoute()
  const reply = await request(PARENT)
  assert.equal(reply.status, HTTP.ok)
  assert.match(reply.headers.get('cache-control') ?? '', /no-store/)
  assert.deepEqual(await reply.json(), RESULT)
  assert.deepEqual(calls, [{ ...INPUT, parentOrigin: PARENT }])
})

test('unproved parent and ambient parent claims never invoke connector board admission', async () => {
  const { calls, request } = ownerRoute()
  for (const [origin, body, host] of [
    [undefined], ['null'], [BOARD], [PARENT + '/'], [PARENT, { ...INPUT, parentOrigin: BOARD }],
    [PARENT, INPUT, 'unapproved.example.test'],
  ]) {
    const reply = await request(origin, body, host)
    assert.equal(reply.status, HTTP.badRequest)
    assert.deepEqual(await reply.json(), { ok: false, code: 'invalid-request' })
  }
  assert.deepEqual(calls, [])
})
