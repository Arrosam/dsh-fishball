/**
 * SESSION-PRESETS rows at the tool layer (the user, 2026-11-30; written from the requirement, not from
 * src/mcp/tools): session_start gains an optional string `preset`.
 * - payload rule: an empty string → invalid-arguments whose message names the field the way model and
 *   reasoningEffort do ("preset: expected a non-empty string"); another JSON type → "preset: expected
 *   string"; the domain is never reached;
 * - the tool hands the arguments to the session port unchanged (port relayed by the lead:
 *   `domain.sessions.start(args, {onCreated})`): with preset, args.preset is the given id; without,
 *   args carries no preset key; model and reasoningEffort ride along unchanged.
 * Whether the id is a usable preset is the domain's rule (tests/routing/presets-cases.mjs) and DSH's
 * (tests/wire/presets-cases.mjs).
 *
 * Level: integration. The real core tools on C-HTTP's real endpoint, the stock MCP client over real
 * HTTP (subject.mjs toolsWorld), the tripwire domain for refusals and a recording fake port otherwise.
 *
 * Techniques: Equivalence Partitioning (preset absent / empty / valid string / another type),
 * Boundary Value Analysis (the empty string vs one character), Decision Table (preset × model given).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { assertRefusal, assertSuccess } from './cases.mjs'
import { FIXTURE, PRESETS as P, REFUSAL, TOOL } from './constants.mjs'
import { toolsWorld } from './subject.mjs'

const ID = Object.freeze({ ep: 'PRESETS-ARG-EP', bva: 'PRESETS-ARG-BVA', dt: 'PRESETS-ARG-DT' })
const startArgs = (extra = {}) => ({ folder: FIXTURE.folder, title: FIXTURE.title, message: FIXTURE.message, attachments: [], ...extra })
const call = (client, args) => client.callTool({ name: TOOL.sessionStart, arguments: args })

/** P paired and connected over `domain` (default: the tripwire). */
async function world(t, sdk, domain) {
  const w = await toolsWorld(t, sdk, domain === undefined ? {} : { domain })
  const p = await w.full(FIXTURE.idP, FIXTURE.nameP)
  return { w, p, client: await w.connect(p.token) }
}

/** A session port that records each start's arguments and starts FIXTURE.s1 (as the workspace-placement row does). */
function recordingPort() {
  const starts = []
  const domain = { sessions: { async start(args, { onCreated }) {
    starts.push(structuredClone(args))
    await onCreated(FIXTURE.s1)
    return { sessionId: FIXTURE.s1 }
  } } }
  return { starts, domain }
}

export function registerPresetArgumentCases(sdk) {
  // ---------------------------------------------------------------- EP / BVA: the payload rule
  caseTest(sdk, ID.bva, 'empty', `preset '' → ${REFUSAL.invalidArguments} naming "${P.emptyMessage}"; the domain is never reached, nobody manages anything`, async (t) => {
    const { w, client } = await world(t, sdk)
    const s = assertRefusal(await call(client, startArgs({ preset: '' })), REFUSAL.invalidArguments)
    assert.equal(typeof s.message, 'string', JSON.stringify(s))
    assert.ok(s.message.includes(P.emptyMessage), s.message)
    assert.deepEqual(w.domainCalls, [])
    assert.deepEqual(w.managed.managed(), [])
  })
  for (const value of P.wrongTypes) {
    caseTest(sdk, ID.ep, `type ${JSON.stringify(value)}`, `preset of another JSON type (${JSON.stringify(value)}) → ${REFUSAL.invalidArguments} naming "${P.typeMessage}"; the domain is never reached`, async (t) => {
      const { w, client } = await world(t, sdk)
      const s = assertRefusal(await call(client, startArgs({ preset: value })), REFUSAL.invalidArguments)
      assert.ok(s.message?.includes(P.typeMessage), JSON.stringify(s))
      assert.deepEqual(w.domainCalls, [])
    })
  }

  // ---------------------------------------------------------------- DT: preset × model → what the port receives
  // | preset | model + effort | port args                                     |
  // | absent | absent         | no preset key, no model key (DSH default)     |
  // | given  | absent         | preset: <id>                                  |
  // | absent | given          | model, reasoningEffort, no preset key         |
  // | given  | given          | preset, model and reasoningEffort, unchanged  |
  const ROWS = [
    ['none / none', {}],
    ['preset only', { preset: P.id }],
    ['model only', { model: P.model, reasoningEffort: P.effort }],
    ['preset and model', { preset: P.id, model: P.model, reasoningEffort: P.effort }],
    ['a one-character preset (BVA)', { preset: P.shortest }],
  ]
  for (const [label, extra] of ROWS) {
    caseTest(sdk, ID.dt, label, 'session_start hands the session port its arguments unchanged: preset only when given, never added; the start succeeds and P manages the session', async (t) => {
      const port = recordingPort()
      const { w, p, client } = await world(t, sdk, port.domain)
      const s = assertSuccess(await call(client, startArgs(extra)))
      assert.equal(s.sessionId, FIXTURE.s1)
      assert.deepEqual(port.starts, [startArgs(extra)])
      assert.equal(Object.hasOwn(port.starts[0], 'preset'), Object.hasOwn(extra, 'preset'), 'preset key presence')
      assert.equal(w.managed.managerOf(FIXTURE.s1), p.principalKey)
    })
  }
}
