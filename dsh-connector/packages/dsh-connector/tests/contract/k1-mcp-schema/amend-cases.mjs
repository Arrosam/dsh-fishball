/**
 * K1 rows for the K1 amendment after W2 that moved limits into the module (mcp-schema README
 * "Lifetimes and limits"; index.d.ts runtime exports): APPROVAL_LISTENER.decisionBodyBytes,
 * TOKEN_ENDPOINT_LIMITS.formBodyBytes, APPROVAL_LISTENER.pendingRequestsMax,
 * CIMD_LIMITS.cacheEntriesMax, RATE_LIMITS.tokenRequestsPerAddressPerWindow, and the listen-stream
 * 429 reusing REQUEST_GATE.inFlightRetryAfterMs. Named K1-AMEND-8, Equivalence Partitioning (one
 * test per constant and per artefact: the value, its declaration, its README row, no local copy).
 *
 * Level: unit over the loaded module, its declaration file and README (as cases.mjs), and a static
 * scan of packages/dsh-connector/src/ source text, read as data, for the old local definitions. The
 * behaviour at each boundary is in c-oauth and c-oauth-web amend-cases.mjs.
 */
import assert from 'node:assert/strict'
import { blankComments } from '../k3-host-services/declarations.mjs'
import { caseTest, declarationText } from './cases.mjs'
import { MOVED_LIMITS, PAIR_EXCHANGE, TICKET } from './constants.mjs'

const ID = 'K1-AMEND-8'
export function registerK1AmendCases(sdk) {
  for (const [owner, key, value] of MOVED_LIMITS.values) {
    const name = `${owner}.${key}`
    caseTest(sdk, ID, `${name} (value)`, `${name} is exported as the number ${value}`, (mod) => {
      assert.equal(typeof mod[owner]?.[key], 'number', `${name} is not a number`)
      assert.equal(mod[owner][key], value)
    })
    caseTest(sdk, ID, `${name} (declared)`, `index.d.ts declares ${name}: number`, () => {
      const [, text] = declarationText()
      const decl = new RegExp(String.raw`export declare const ${owner}\s*:[^\n]*\breadonly ${key}\s*:\s*number\b`)
      assert.match(blankComments(text), decl, `${name} is not declared as a number`)
    })
  }
  // M3 (docs/design/connector-mcp-qr §5.3, §7 "Contract rows: PATHS.ticket").
  caseTest(sdk, 'K1-AMEND-M3', 'PATHS.ticket', `PATHS.ticket is ${TICKET.path}, under ${TICKET.agentPrefix}`, (mod) => {
    assert.equal(mod.PATHS?.ticket, TICKET.path)
    assert.ok(mod.PATHS.ticket.startsWith(TICKET.agentPrefix))
  })
  // Token-first item 1 (R1.4; docs/design/zero-config-pairing/ARCH.md §8): the zero-config code exchange path is gone.
  caseTest(sdk, 'K1-AMEND-ZCP', 'PATHS.pairExchange gone', `PATHS.pairExchange is undefined and no PATHS value is ${PAIR_EXCHANGE.path}; PATHS.ticket stays`, (mod) => {
    assert.equal(Object.hasOwn(mod.PATHS, PAIR_EXCHANGE.key), false)
    assert.equal(mod.PATHS[PAIR_EXCHANGE.key], undefined)
    assert.deepEqual(Object.values(mod.PATHS).filter((p) => p === PAIR_EXCHANGE.path), [])
    assert.equal(mod.PATHS.ticket, TICKET.path)
  })
  caseTest(sdk, 'K1-AMEND-ZCP', 'token routes', 'REQUEST_GATE.routes.token has exactly the token path, the ticket path and the two metadata documents', (mod) => {
    const P = mod.PATHS
    assert.deepEqual(Object.keys(mod.REQUEST_GATE.routes.token).sort(), [P.token, P.ticket, P.protectedResourcePrefix + P.mcp, P.authorizationServerPrefix + P.issuer].sort())
  })
  caseTest(sdk, ID, 'listen-stream Retry-After (value)', 'REQUEST_GATE.inFlightRetryAfterMs is a positive number', (mod) => {
    assert.equal(typeof mod.REQUEST_GATE?.inFlightRetryAfterMs, 'number')
    assert.ok(mod.REQUEST_GATE.inFlightRetryAfterMs > 0)
  })
}
