/**
 * The gate on approval_answer and prompt_answer (SPEC B8–B11), black box over createHighRiskGate({enabled, useApproval, authorize,
 * inspect, declined, answered}).guard with stand-in ports. Written from the SPEC alone. The live read, the cards and the connector behind these
 * ports run in ../approval-card-system.test.mjs.
 *
 * Techniques: DT GATE-DT (tool x decision x assessed risk x switch x proof), EP GATE-READ-EP (what the live read answers), EP GATE-RISK-EP
 * (a risk sent anyway), DT GATE-DECLINED-DT, ST GATE-SWITCH-ST (the switch moves during the checks), ST GATE-SPEND-ST (given back only
 * when it surely did not land), EP GATE-CALL-EP (what the ports are asked).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { TOOL, TOOLS } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { ASSESSED } from '../support/live-requests.mjs'
import { SEAM_TARGETS, SOURCE, connectorTools } from '../support/targets-oracle.mjs'
import { CARD } from './approval-port.mjs'
import { SUBJECT } from './constants.mjs'
import { json, row } from './world.mjs'

const { createHighRiskGate } = await importBound(path.join(SUBJECT.packageDir, 'src', 'asks', 'high-risk.js'))
const { createBridge } = await importBound(path.join(SUBJECT.packageDir, 'src', 'bridge', 'index.js'))
const OFFER = TOOL.approvalAnswer
const PROMPT = TOOL.promptAnswer
const D = Object.freeze({ allow: 'allow', grant: 'grant', reject: 'reject' })
const RISK = Object.freeze({ low: 'low', high: 'high' })
const WORKER = 'fbtest-worker-1'
const ID = 'apr_' + 'a'.repeat(32)
const GRANT = Object.freeze({ kind: 'exact', expiresAt: 1_900_000_000_000 })
const PROOF = Object.freeze({ cardId: 'fbtest-card', questionId: CARD.questionId })
const CALLER = Object.freeze({ targetId: SOURCE.a.targetId, endpointEpoch: SOURCE.a.endpointEpoch })
const NOT_LANDED = Object.freeze({ ok: false, code: 'expired' })
const MAYBE_LANDED = Object.freeze({ ok: false, code: 'operation-failed', message: 'The call failed after it was sent, so it may have reached the connector. Check its effect before you repeat it.' })

/** The connector's own arguments of one call: with `risk` when given, never a `userApproval`. */
function argsOf(tool, decision, risk) {
  const answer = { decision, reason: 'FBTEST why', ...(risk === undefined ? {} : { risk }), ...(decision === D.grant ? { grant: { ...GRANT } } : {}) }
  return tool === OFFER ? { sessionId: WORKER, approvalId: ID, offerId: ID + '.r1', answer } : { sessionId: WORKER, promptId: ID, ...answer }
}
const requestOf = (tool) => ({ sessionId: WORKER, requestId: ID, ...(tool === OFFER ? { offerId: ID + '.r1' } : {}) })
const found = (assessment) => async () => ({ ok: true, ...(assessment === undefined ? {} : { assessment }) })

/** The gate over recording ports. `spent`: approvals used and not given back; `call(tool, args)` runs one guarded call. */
function gateOf({ on = true, inspect = found(ASSESSED.high), proof = { ok: true }, declined = () => false, authorize, reply = { ok: true } } = {}) {
  const g = { on, sent: [], asked: [], spent: 0, uses: [], answered: [] }
  const gate = createHighRiskGate({
    enabled: () => g.on, ...(authorize ? { authorize } : {}),
    inspect: async (request, caller) => { g.asked.push({ request, caller }); return inspect(g) },
    declined: (request, caller) => declined(request, caller),
    answered: (request, caller) => { g.answered.push({ request, caller }) },
    async useApproval(ref, request, give, caller, assessment) {
      g.uses.push({ ref, request, give: give === true, caller, assessment })
      if (give) { g.spent -= 1; return { ok: true } }
      if (proof.ok === true) g.spent += 1
      return proof
    },
  })
  g.gate = gate
  g.call = (tool, args) => gate.guard(tool, args, async (sent) => { g.sent.push(structuredClone(sent)); return reply }, CALLER)
  return g
}
/** One refused call: `code` when given, nothing sent, no approval left spent. */
async function refused(g, tool, args, code, note) {
  const out = await g.call(tool, args)
  assert.equal(out?.ok, false, note + ': ' + json(out))
  if (code !== undefined) assert.equal(out.code, code, note)
  assert.deepEqual([g.sent, g.spent], [[], 0], note + ': nothing sent, nothing spent')
}
async function sentAs(g, tool, args, expected, note) {
  const out = await g.call(tool, args)
  assert.equal(out?.ok, true, note + ': ' + json(out))
  assert.deepEqual(g.sent, [expected], note)
}
const withProof = (args) => ({ ...args, userApproval: { ...PROOF } })

// ============================================================================ the decision table (B9)
const JUDGED = Object.freeze({ low: ASSESSED.low, high: ASSESSED.high, unknown: ASSESSED.unknown })
const PROOFS = Object.freeze({ none: undefined, valid: { ok: true }, invalid: { ok: false, code: CARD.proof.used } })
for (const tool of [OFFER, PROMPT]) for (const [judged, assessment] of Object.entries(JUDGED)) for (const on of [true, false]) for (const [given, proof] of Object.entries(PROOFS)) {
  const low = judged === RISK.low
  const code = given === 'invalid' ? CARD.proof.used : given === 'none' && !low && on ? CARD.proof.required : undefined
  row('GATE-DT', [tool, 'allow', judged, on ? 'on' : 'off', 'proof ' + given].join(', '), 'B9: ' + (code ? 'refused ' + code + ', nothing sent' : 'sent once with the assessed risk ' + (low ? RISK.low : RISK.high) + (given === 'valid' ? ', the proof spent and stripped' : '')), async () => {
    const g = gateOf({ on, inspect: found(assessment), ...(proof ? { proof } : {}) })
    const args = argsOf(tool, D.allow)
    const call = proof ? withProof(args) : args
    if (code) return refused(g, tool, call, code, given)
    await sentAs(g, tool, call, argsOf(tool, D.allow, low ? RISK.low : RISK.high), given)
    assert.equal(g.spent, given === 'valid' ? 1 : 0)
  })
}
for (const [judged, assessment] of Object.entries(JUDGED)) for (const on of [true, false]) {
  const low = judged === RISK.low
  row('GATE-DT', ['grant', judged, on ? 'on' : 'off'].join(', '), 'B9: a grant of a request assessed ' + judged + ' → ' + (low ? 'sent once, risk low' : CARD.grantNeedsLow + ', nothing sent'), async () => {
    const g = gateOf({ on, inspect: found(assessment) })
    if (low) await sentAs(g, OFFER, argsOf(OFFER, D.grant), argsOf(OFFER, D.grant, RISK.low), judged)
    else await refused(g, OFFER, argsOf(OFFER, D.grant), CARD.grantNeedsLow, judged)
  })
}
row('GATE-DT', 'grant beside a userApproval', 'B9: a userApproval beside a grant, well-formed or not, at the top level or inside `answer`, is ignored: no card is asked or spent and it is not forwarded; low → sent as without it, high → ' + CARD.grantNeedsLow, async () => {
  for (const on of [true, false]) for (const ref of [{ ...PROOF }, 'x', null]) for (const place of ['top', 'nested']) {
    const plain = argsOf(OFFER, D.grant)
    const args = place === 'top' ? { ...plain, userApproval: ref } : { ...plain, answer: { ...plain.answer, userApproval: ref } }
    const note = json([on, ref, place])
    const low = gateOf({ on, inspect: found(ASSESSED.low) })
    await sentAs(low, OFFER, args, argsOf(OFFER, D.grant, RISK.low), note)
    const high = gateOf({ on })
    await refused(high, OFFER, args, CARD.grantNeedsLow, note)
    assert.deepEqual([low.uses, high.uses], [[], []], note)
  }
})
for (const tool of [OFFER, PROMPT]) row('GATE-DT', tool + ', reject', 'B10: a reject → sent once without a risk, whatever risk was named, on or off, also for a request assessed low', async () => {
  for (const on of [true, false]) for (const assessment of Object.values(JUDGED)) for (const risk of [undefined, RISK.low, RISK.high]) {
    await sentAs(gateOf({ on, inspect: found(assessment) }), tool, argsOf(tool, D.reject, risk), argsOf(tool, D.reject), json([on, assessment.risk, risk ?? null]))
  }
})
row('GATE-DT', 'a malformed proof', 'B9: userApproval that is not {cardId, questionId} of non-empty strings, beside an allow of a low or high request, on or off → ' + CARD.proof.invalid + ', nothing sent, no card asked', async () => {
  for (const on of [true, false]) for (const assessment of [ASSESSED.low, ASSESSED.high]) for (const ref of [null, 'x', 1, [], {}, { cardId: 'x' }, { cardId: '', questionId: 'q' }, { cardId: 'x', questionId: 2 }]) {
    const g = gateOf({ on, inspect: found(assessment) })
    await refused(g, OFFER, { ...argsOf(OFFER, D.allow), userApproval: ref }, CARD.proof.invalid, json([on, assessment.risk, ref]))
    assert.deepEqual(g.uses, [])
  }
})

// ============================================================================ the live read (B9)
/** [row, what `inspect` answers]. A call without an assessment or with an incomplete one is the port's to refuse: ../approval-card-system.test.mjs. */
const UNREADABLE = Object.freeze([
  ...[...Object.values(CARD.gone), CARD.blocked.incomplete].map((reason) => [reason, async () => ({ ok: false, code: CARD.refusal.expired, reason })]),
])
row('GATE-READ-EP', 'throws', 'B9 (fails closed): the live read throws → nothing is sent and no approval is spent, on and off', async () => {
  for (const on of [true, false]) {
    const g = gateOf({ on, inspect: async () => { throw new Error('fbtest: the list cannot be read') } })
    const out = await g.call(OFFER, withProof(argsOf(OFFER, D.allow))).catch(() => ({ ok: false }))
    assert.equal(out?.ok, false)
    assert.deepEqual([g.sent, g.spent], [[], 0])
  }
})
for (const [label, inspect] of UNREADABLE) row('GATE-READ-EP', label, 'B9: the live read: ' + label + ' → allow and grant refused, on and off, with and without a valid proof, whatever risk is named; nothing sent, no approval spent', async () => {
  for (const tool of [OFFER, PROMPT]) for (const decision of tool === OFFER ? [D.allow, D.grant] : [D.allow]) for (const on of [true, false]) for (const risk of [undefined, RISK.low]) for (const proof of decision === D.allow ? [false, true] : [false]) {
    const args = argsOf(tool, decision, risk)
    await refused(gateOf({ on, inspect }), tool, proof ? withProof(args) : args, undefined, json([tool, decision, on, risk ?? null, proof]))
  }
})
row('GATE-READ-EP', 'a risk word the SPEC does not have', 'B9/B10 (fails closed): assessed "LOW", "safe", "", true or nothing → never let through as low while the switch is on', async () => {
  for (const risk of ['LOW', 'safe', '', true, undefined]) for (const decision of [D.allow, D.grant]) await refused(gateOf({ inspect: found({ ...ASSESSED.low, risk }) }), OFFER, argsOf(OFFER, decision, RISK.low), undefined, json([risk, decision]))
})
for (const blocked of ['hidden', 'incomplete']) row('GATE-READ-EP', 'blocked ' + blocked, 'SPEC-3 C1: a request whose content is ' + blocked + ', assessed low, high or unknown → allow and grant ' + CARD.refusal.expired + ' (' + CARD.blocked[blocked] + '), on and off, with and without a valid proof; nothing sent, no card asked; a reject goes', async () => {
  for (const tool of [OFFER, PROMPT]) for (const assessment of Object.values(JUDGED)) for (const on of [true, false]) {
    const inspect = found({ ...assessment, blocked })
    for (const [decision, proof] of [[D.allow, false], [D.allow, true], ...(tool === OFFER ? [[D.grant, false]] : [])]) {
      const g = gateOf({ on, inspect })
      const note = json([tool, assessment.risk, on, decision, proof])
      const out = await g.call(tool, proof ? withProof(argsOf(tool, decision)) : argsOf(tool, decision))
      assert.deepEqual([out?.ok, out?.code, out?.reason], [false, CARD.refusal.expired, CARD.blocked[blocked]], note)
      assert.deepEqual([g.sent, g.uses], [[], []], note)
    }
    await sentAs(gateOf({ on, inspect }), tool, argsOf(tool, D.reject), argsOf(tool, D.reject), 'reject')
  }
})

// ============================================================================ a risk sent anyway (B10)
for (const tool of [OFFER, PROMPT]) row('GATE-RISK-EP', tool, 'B10: a named risk, in its old place, at the top level, inside `answer` or in both, neither lowers a high request nor raises a low one; the connector gets the assessed one only', async () => {
  const places = (risk) => [argsOf(tool, D.allow, risk), { ...argsOf(tool, D.allow), risk }, ...(tool === OFFER ? [{ ...argsOf(tool, D.allow, risk), risk }] : [])]
  for (const risk of [RISK.low, RISK.high, 'none', null]) for (const args of places(risk)) {
    await refused(gateOf(), tool, args, CARD.proof.required, 'high named ' + json(args))
    await sentAs(gateOf({ on: false }), tool, args, argsOf(tool, D.allow, RISK.high), 'off, high named ' + json(args))
    await sentAs(gateOf({ inspect: found(ASSESSED.low) }), tool, args, argsOf(tool, D.allow, RISK.low), 'low named ' + json(args))
  }
})
row('GATE-RISK-EP', 'the tool schema', 'B10: the argument the gate adds to the tools does not speak of a risk, and no gate text asks for one', async () => {
  assert.doesNotMatch(json(gateOf().gate.schema), /\brisk \\?"/)
})

/** The real façade over `gate` and a link listing the connector's tools; `calls` are what reached the link. */
function bridgeOf(t, gate) {
  const calls = []
  const tools = connectorTools(TOOLS)
  const link = {
    status: () => ({ state: SEAM_TARGETS.state.connected }), onStatus: () => () => {}, tools: () => structuredClone(tools), onTools: () => () => {},
    async callTool(name, args) { calls.push({ name, args: structuredClone(args) }); return { ok: true, accepted: true } },
  }
  const bridge = createBridge({ link, guard: gate })
  t.after(() => bridge.close?.())
  return { bridge, calls }
}
/** Every property name a JSON schema declares, at any depth. */
const declared = (schema) => (schema === null || typeof schema !== 'object' ? []
  : [...(schema.properties && !Array.isArray(schema.properties) ? Object.keys(schema.properties) : []), ...Object.values(schema).flatMap(declared)])
row('GATE-RISK-EP', 'the façade schemas', 'B10: approval_answer and prompt_answer as the model and a task are offered them declare no `risk` at any level, and still an optional userApproval', async (t) => {
  const { bridge } = bridgeOf(t, gateOf().gate)
  const offered = []
  bridge.mount({ register(definition) { offered.push(definition); return () => {} } })
  for (const tool of [OFFER, PROMPT]) {
    const parameters = offered.find(({ name }) => name === tool || name.endsWith(tool))?.parameters
    assert.ok(parameters, 'harness: ' + tool + ' is offered')
    const names = declared(parameters)
    assert.equal(names.includes('risk'), false, tool + ' declares a risk: ' + json(names))
    assert.ok(names.includes('decision') && names.includes('reason'), tool + ' keeps its other arguments: ' + json(names))
    assert.equal(json(parameters.required).includes('userApproval'), false)
    assert.ok(Object.hasOwn(parameters.properties, 'userApproval'))
  }
})
row('GATE-RISK-EP', 'a plugin\'s client', 'B9/B10: a plugin\'s scoped client passes the same gate: a high request named low → ' + CARD.proof.required + ' and nothing reaches the link; off → once, as high', async (t) => {
  const g = gateOf()
  const { bridge, calls } = bridgeOf(t, g.gate)
  const client = bridge.bridge('fbtest-approval-plugin', [OFFER, PROMPT])
  for (const tool of [OFFER, PROMPT]) assert.equal((await client.call(tool, argsOf(tool, D.allow, RISK.low))).code, CARD.proof.required)
  assert.deepEqual(calls, [])
  g.on = false
  for (const tool of [OFFER, PROMPT]) assert.equal((await client.call(tool, argsOf(tool, D.allow, RISK.low))).ok, true)
  assert.deepEqual(calls, [OFFER, PROMPT].map((tool) => ({ name: tool, args: argsOf(tool, D.allow, RISK.high) })))
})

// ============================================================================ a request the owner rejected (B8)
for (const tool of [OFFER, PROMPT]) row('GATE-DECLINED-DT', tool, 'B8: a request the owner rejected → allow and grant refused, on and off, low or high, with or without a valid proof; nothing sent, nothing spent', async () => {
  const seen = []
  for (const on of [true, false]) for (const assessment of [ASSESSED.low, ASSESSED.high]) for (const decision of tool === OFFER ? [D.allow, D.grant] : [D.allow]) for (const proof of [false, true]) {
    const g = gateOf({ on, inspect: found(assessment), declined: (request, caller) => { seen.push({ request, caller }); return true } })
    const args = argsOf(tool, decision)
    await refused(g, tool, proof ? withProof(args) : args, undefined, json([on, assessment.risk, decision, proof]))
  }
  for (const one of seen) assert.deepEqual(one, { request: requestOf(tool), caller: CALLER })
  assert.ok(seen.length > 0, 'the rejected requests were asked for')
})

// ============================================================================ the switch (B9, ST)
for (const [label, from, to] of [['off → on', false, true], ['on → off', true, false]]) row('GATE-SWITCH-ST', label + ' during the live read', 'B9: the switch is read right before sending: ' + label + ' while the request is read, a high allow without a card → ' + (to ? CARD.proof.required + ', nothing sent' : 'sent as high'), async () => {
  const g = gateOf({ on: from, inspect: async (gate) => { gate.on = to; return { ok: true, assessment: ASSESSED.high } } })
  if (to) await refused(g, OFFER, argsOf(OFFER, D.allow), CARD.proof.required, label)
  else await sentAs(g, OFFER, argsOf(OFFER, D.allow), argsOf(OFFER, D.allow, RISK.high), label)
})

// ============================================================================ spent, or given back (B11, ST)
for (const tool of [OFFER, PROMPT]) for (const on of [true, false]) for (const [label, reply, spent] of [['accepted', { ok: true }, 1], ['surely not landed', NOT_LANDED, 0], ['maybe landed', MAYBE_LANDED, 1]]) {
  row('GATE-SPEND-ST', [tool, on ? 'on' : 'off', label].join(', '), 'B11: an allow with a valid proof answered "' + label + '" → the approval ' + (spent ? 'stays spent' : 'is given back for the same request and caller') + ', the answer passed on', async () => {
    const g = gateOf({ on, reply })
    assert.deepEqual(await g.call(tool, withProof(argsOf(tool, D.allow))), reply)
    assert.equal(g.spent, spent)
    for (const use of g.uses) assert.deepEqual({ ref: use.ref, request: use.request, caller: use.caller }, { ref: { ...PROOF }, request: requestOf(tool), caller: CALLER })
    assert.deepEqual(g.uses.map(({ give }) => give), spent ? [false] : [false, true])
    assert.deepEqual(g.uses[0].assessment, ASSESSED.high, 'the approval is checked against the live assessment')
  })
}

// ============================================================================ who is told of an accepted answer (B6)
for (const tool of [OFFER, PROMPT]) row('GATE-ANSWERED-DT', tool, 'B6/seam: `answered` is told once of each allow, grant and reject the connector accepted, never of one refused by the gate or the connector', async () => {
  for (const decision of tool === OFFER ? [D.allow, D.grant, D.reject] : [D.allow, D.reject]) {
    const g = gateOf({ inspect: found(ASSESSED.low) })
    await g.call(tool, argsOf(tool, decision))
    assert.deepEqual(g.answered, [{ request: requestOf(tool), caller: CALLER }], decision)
    const refusing = gateOf({ inspect: found(ASSESSED.low), reply: NOT_LANDED })
    await refusing.call(tool, argsOf(tool, decision))
    assert.deepEqual(refusing.answered, [], decision + ', refused by the connector')
  }
  const gated = gateOf()
  await gated.call(tool, argsOf(tool, D.allow))
  assert.deepEqual(gated.answered, [], 'refused by the gate')
})

// ============================================================================ what the ports are asked (B9)
for (const tool of [OFFER, PROMPT]) row('GATE-CALL-EP', tool, 'seam: `inspect` is asked about {sessionId, requestId' + (tool === OFFER ? ', offerId' : '') + '} with the caller; a call `authorize` refuses is not read, sent or spent', async () => {
  const g = gateOf({ inspect: found(ASSESSED.low) })
  await g.call(tool, argsOf(tool, D.allow))
  assert.ok(g.asked.length > 0)
  for (const one of g.asked) assert.deepEqual(one, { request: requestOf(tool), caller: CALLER })
  await refused(gateOf({ on: false, inspect: found(ASSESSED.low), authorize: async () => ({ ok: false, code: 'forbidden' }) }), tool, withProof(argsOf(tool, D.allow)), 'forbidden', 'not authorized')
})
