/**
 * The dedicated judge model: src/model.js, and src/judge.js with the installed DSH's real AgentModel
 * and selection fold over tests/world.mjs's side session — the setting's normal form, routability
 * (never a silent fallback to DSH's default), the selection across a resume and a live switch.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { importSdk, versions } from 'dsh-connector-test-helpers/sdk'
import { JUDGE_FAILURE } from '../src/constants.js'
import { readModelSelection, validateModelSelection } from '../src/model.js'
import { fakeLlm, fakeLogger, JUDGE_MODEL as PLAIN, judgeWorld, llmContext } from './world.mjs'

const { AgentModel, modelSelectionProjectionDefinition: fold } = await importSdk(versions()[0], '@deepseek-ai/dsh-agent')
const REASONING = Object.freeze({ ...PLAIN, model: 'mini-reason', reasoningEffort: 'low' })
const DEFAULT = Object.freeze({ provider: 'other', model: 'profile-default' })

// EP: the configured value → its normal form (undefined: unset or incomplete, Watchdog disabled).
const SELECTIONS = Object.freeze([
  ...[undefined, null, {}, { provider: 'cheap' }, { model: 'mini' }, { provider: '  ', model: 'mini' }, { provider: 'cheap', model: '  ' }].map((value) => [value, undefined]),
  [{ provider: ' cheap ', model: ' mini ' }, PLAIN],
  [{ provider: 'cheap', model: 'mini', reasoningEffort: '   ' }, PLAIN],
  [{ provider: 'cheap', model: 'mini-reason', reasoningEffort: ' low ' }, REASONING],
])
test('EP: readModelSelection trims a complete choice; unset, incomplete or whitespace fields → undefined', () => {
  for (const [value, expected] of SELECTIONS) assert.deepEqual(readModelSelection(value), expected, JSON.stringify(value))
})

const substitutes = (route) => fakeLlm({ resolve: async () => route })
// DT: (llm service, selection) → accepted with no warning, or JUDGE_FAILURE.failed with one.
const ROUTES = Object.freeze([
  ['a routable model', fakeLlm(), PLAIN, true],
  ['a routable reasoning effort', fakeLlm(), REASONING, true],
  ['unset model', fakeLlm(), undefined],
  ['missing llm service', undefined, PLAIN],
  ['removed provider', fakeLlm({ providers: [] }), PLAIN],
  ['removed model', fakeLlm({ models: [] }), PLAIN],
  ['unsupported reasoning effort', fakeLlm(), { ...REASONING, reasoningEffort: 'max' }],
  ['effort on a non-reasoning model', fakeLlm(), { ...PLAIN, reasoningEffort: 'low' }],
  ['silent provider substitution', substitutes({ ...PLAIN, provider: 'expensive' }), PLAIN],
  ['silent model substitution', substitutes({ ...PLAIN, model: 'frontier' }), PLAIN],
  ['silent effort substitution', substitutes({ ...REASONING, reasoningEffort: 'high' }), REASONING],
  ['resolveCallConfig throws', fakeLlm({ resolve: async () => { throw new Error('missing key') } }), PLAIN],
])
test('DT: validateModelSelection accepts routable models and refuses an unroutable or silently substituted one with JUDGE_FAILURE.failed (logged once)', async () => {
  for (const [label, llm, selection, routable = false] of ROUTES) {
    const logger = fakeLogger()
    const outcome = await validateModelSelection(llmContext(llm), selection, logger).then(() => 'accepted', (err) => err?.code)
    assert.deepEqual([outcome, logger.warnings.length], routable ? ['accepted', 0] : [JUDGE_FAILURE.failed, 1], label)
  }
})

test('ST: the judge selects its dedicated model, resumes without a duplicate selection, switches live and clears the effort; DSH\'s default stays', async () => {
  const profile = { ...DEFAULT }
  const answer = '{"verdict":"allow","reason":"in scope"}'
  const w = await judgeWorld({ answer, agentModel: (session) => new AgentModel(() => session.snapshotEvents().reduce(fold.apply, fold.init()), session, profile) })
  assert.deepEqual(await w.judgeWith(PLAIN), JSON.parse(answer))
  w.reopen()
  const cleared = { provider: REASONING.provider, model: REASONING.model }
  for (const model of [PLAIN, REASONING, cleared]) await w.judgeWith(model)
  assert.deepEqual(w.selections(), [PLAIN, REASONING, cleared])
  assert.deepEqual(w.state.routed, [PLAIN, PLAIN, REASONING, cleared])
  assert.deepEqual([profile, w.state.creates], [DEFAULT, 0])
})

test('DT: an unroutable model refuses (judge-failed, logged) before the side session is resolved or created', async () => {
  const w = await judgeWorld({ llm: substitutes(DEFAULT) })
  await assert.rejects(w.judgeWith(PLAIN), { code: JUDGE_FAILURE.failed })
  assert.deepEqual([w.logger.warnings.length, w.state.resolves, w.state.creates, w.state.steers], [1, 0, 0, 0])
})
