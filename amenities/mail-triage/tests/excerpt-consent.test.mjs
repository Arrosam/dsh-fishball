import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createModel } from '../src/model.js'
import { MAIL, VERDICT } from './fixtures.mjs'
import { fakeLlm, OTHER_MODEL, OTHER_PROVIDER, PRIMARY } from './phase2-llm.mjs'

const SUBJECT = 'Synthetic excerpt consent fixture'
const SECRET_TAIL = 'SYNTHETIC_OUTSIDE_EXCERPT'
const INPUT_BYTES = 2_048
const LARGE_BODY = MAIL.body + '🐟<"'.repeat(INPUT_BYTES) + SECRET_TAIL
const INITIAL_REVISION = 1
const routeOf = ({ provider, model }) => ({ provider, model })

function scenario(excerptConsent = true) {
  const sdk = fakeLlm()
  let selection = { route: PRIMARY, revision: INITIAL_REVISION, excerptConsent }
  // Stock DSH handles carry no physical destination attestation. Explicit route consent is sufficient.
  const model = createModel({ ctx: sdk.ctx, ownerSelection: () => selection })
  const signal = new AbortController().signal
  return {
    ...sdk,
    change(change) { selection = { ...selection, ...change, revision: selection.revision + 1 } },
    available: () => model.available(signal),
    classify(body = MAIL.body) {
      return model.classify({ mail: { sender: MAIL.sender, subject: SUBJECT, body }, rules: { instruction: '' }, signal })
    },
  }
}

test('unchecked route never receives mail; owner consent sends one bounded excerpt to the exact unverified DSH route', async () => {
  const s = scenario(false)
  assert.equal(await s.available(), false)
  await assert.rejects(s.classify())
  assert.deepEqual(s.calls.streams, [])
  s.change({ excerptConsent: true })
  assert.equal(await s.available(), true, 'an unverified destination does not gate an expressly consented route')
  assert.deepEqual(s.calls.streams, [], 'a metadata probe contains no excerpts')
  assert.equal(await s.classify(LARGE_BODY), VERDICT.important)
  assert.deepEqual(s.calls.streams.map(routeOf), [PRIMARY])
  const [{ system, messages }] = s.calls.streams
  const texts = messages.flatMap(({ content }) => content.map(({ text }) => text))
  const wireText = [system, ...texts].join('')
  for (const expected of [MAIL.sender, SUBJECT, MAIL.body]) assert.ok(wireText.includes(expected), expected)
  assert.ok(!wireText.includes(SECRET_TAIL), 'clipping removes the unbounded remainder')
  assert.ok(Buffer.byteLength(wireText, 'utf8') <= INPUT_BYTES, 'budget counts UTF-8 and escaped characters')
  assert.ok(!wireText.includes('�'), 'clipping does not split a Unicode code point')
})

for (const alternate of [OTHER_MODEL, OTHER_PROVIDER]) {
  test('changing the selected ' + (alternate.provider === PRIMARY.provider ? 'model' : 'provider') + ' during preparation does not send on either route', async () => {
    const s = scenario()
    s.controls.onPrepare = () => s.change({ route: alternate, excerptConsent: false })
    await assert.rejects(s.classify())
    assert.deepEqual(s.calls.streams, [])
    s.controls.onPrepare = null
    s.change({ excerptConsent: true })
    assert.equal(await s.classify(), VERDICT.important)
    assert.deepEqual(s.calls.streams.map(routeOf), [alternate])
  })
}

test('revocation during preparation stops the same route before an excerpt is sent', async () => {
  const s = scenario()
  s.controls.onPrepare = () => s.change({ excerptConsent: false })
  await assert.rejects(s.classify())
  assert.deepEqual(s.calls.streams, [])
})

for (const [label, breakRoute] of [
  ['no longer advertised', (s) => s.controls.unavailable.add(PRIMARY.provider + '/' + PRIMARY.model)],
  ['unavailable during preparation', (s) => { s.controls.onPrepare = () => { throw new Error('Synthetic unavailable route') } }],
  ['different route returned by the SDK', (s) => { s.controls.onPrepare = (config) => ({ ...config, ...OTHER_PROVIDER }) }],
]) {
  test('an exact route ' + label + ' does not fall back to another available model', async () => {
    const s = scenario()
    breakRoute(s)
    assert.equal(await s.available(), false)
    await assert.rejects(s.classify())
    assert.deepEqual(s.calls.streams, [])
    assert.ok(s.calls.prepares.every((route) => route.provider === PRIMARY.provider && route.model === PRIMARY.model))
  })
}
