/**
 * PHONE-URL: the Public MCP URL rule (design §3.3; task brief A.1). Equivalence Partitioning over
 * unset / set-invalid / valid values, and Boundary Value Analysis on the path, the query and the
 * fragment (an empty `?` or `#` is already invalid). Level: unit over src/phone/public-url.js and
 * its re-export from src/phone/index.js.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PUBLIC_URL } from './constants.mjs'
import { phoneModule, publicUrlModule } from './subject.mjs'

const ID = Object.freeze({ ep: 'PHONE-URL-EP-01', bva: 'PHONE-URL-BVA-01', reexport: 'PHONE-URL-EP-02' })
const label = (v) => JSON.stringify(v) ?? String(v)

/** The answer is frozen and exactly `expected`. */
function assertAnswer(answer, expected, what) {
  assert.ok(Object.isFrozen(answer), what + ': the answer is not frozen')
  assert.deepEqual({ ...answer }, expected, what)
}

export function registerUrlCases(sdk) {
  const parse = async (value) => (await publicUrlModule(sdk)).parsePublicMcpUrl(value)
  for (const [part, value] of PUBLIC_URL.unset) {
    caseTest(sdk, ID.ep, `unset (${part})`, `${label(value)} is unset: {set: false, valid: false}`, async () => {
      assertAnswer(await parse(value), PUBLIC_URL.unsetAnswer, label(value))
    })
  }
  for (const [part, value] of PUBLIC_URL.invalid) {
    caseTest(sdk, ID.bva, `invalid (${part})`, `${label(value)} is set but invalid: {set: true, valid: false}`, async () => {
      assertAnswer(await parse(value), PUBLIC_URL.invalidAnswer, label(value))
    })
  }
  caseTest(sdk, ID.ep, 'valid', `${PUBLIC_URL.valid} is valid: {set, valid, url (the parsed href), host, hostname}`, async () => {
    const parsed = new URL(PUBLIC_URL.valid)
    assertAnswer(await parse(PUBLIC_URL.valid), { set: true, valid: true, url: parsed.href, host: PUBLIC_URL.validHost, hostname: PUBLIC_URL.validHost }, PUBLIC_URL.valid)
  })
  caseTest(sdk, ID.ep, 'valid (explicit port)', `${PUBLIC_URL.withPort}: host keeps the port, hostname drops it`, async () => {
    const parsed = new URL(PUBLIC_URL.withPort)
    assertAnswer(await parse(PUBLIC_URL.withPort), { set: true, valid: true, url: parsed.href, host: PUBLIC_URL.withPortHost, hostname: PUBLIC_URL.withPortHostname }, PUBLIC_URL.withPort)
  })
  caseTest(sdk, ID.reexport, 'index', 'src/phone/index.js re-exports the same parsePublicMcpUrl answers', async () => {
    const viaIndex = (await phoneModule(sdk)).parsePublicMcpUrl
    for (const value of [PUBLIC_URL.valid, PUBLIC_URL.invalid[0][1], undefined]) assert.deepEqual({ ...viaIndex(value) }, { ...(await parse(value)) }, label(value))
  })
}
