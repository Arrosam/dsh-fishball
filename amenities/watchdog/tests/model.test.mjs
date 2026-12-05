/**
 * Watchdog's dedicated judge model (src/model.js; src/judge.js bound to the installed DSH, with
 * that DSH's real AgentModel and model-selection fold over tests/world.mjs's side session): the
 * setting's normal form, its routability (never a silent fallback to DSH's default model), and the
 * side session's selection across a resume and a live switch. Techniques: EP, DT, ST.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { importSdk, versions } from 'dsh-connector-test-helpers/sdk'
import { JUDGE_FAILURE } from '../src/constants.js'
import { readModelSelection, validateModelSelection } from '../src/model.js'
import { fakeLlm, fakeLogger, JUDGE_MODEL, judgeWorld, llmContext } from './world.mjs'

const { AgentModel, modelSelectionProjectionDefinition: fold } = await importSdk(versions()[0], '@deepseek-ai/dsh-agent')
const PLAIN = JUDGE_MODEL
const REASONING = Object.freeze({ ...PLAIN, model: 'mini-reason', reasoningEffort: 'low' })
const DEFAULT = Object.freeze({ provider: 'other', model: 'profile-default' })
const VERDICT_TEXT = '{"verdict":"allow","reason":"in scope"}'

// EP over the configured value → its normal form (undefined: unset or incomplete, Watchdog disabled).
const SELECTIONS = Object.freeze([
  [undefined, undefined], [null, undefined], [{}, undefined],
  [{ provider: 'cheap' }, undefined], [{ model: 'mini' }, undefined],
  [{ provider: '  ', model: 'mini' }, undefined], [{ provider: 'cheap', model: '  ' }, undefined],
  [{ provider: ' cheap ', model: ' mini ' }, PLAIN],
  [{ provider: 'cheap', model: 'mini', reasoningEffort: '   ' }, PLAIN],
  [{ provider: 'cheap', model: 'mini-reason', reasoningEffort: ' low ' }, REASONING],
])
test('EP: readModelSelection trims a complete choice and treats unset, incomplete or whitespace fields as undefined', () => {
  for (const [value, expected] of SELECTIONS) assert.deepEqual(readModelSelection(value), expected, JSON.stringify(value))
})

const substitutes = (route) => fakeLlm({ resolve: async () => route })
// DT over (llm service, selection) → refused with JUDGE_FAILURE.failed and one warning.
const UNROUTABLE = Object.freeze([
  ['unset model', fakeLlm(), undefined],
  ['missing llm service', undefined, PLAIN],
  ['removed provider', fakeLlm({ providers: [] }), PLAIN],
  ['removed model', fakeLlm({ models: { cheap: [] } }), PLAIN],
  ['unsupported reasoning effort', fakeLlm(), { ...REASONING, reasoningEffort: 'max' }],
  ['effort on a non-reasoning model', fakeLlm(), { ...PLAIN, reasoningEffort: 'low' }],
  ['silent provider substitution', substitutes({ provider: 'expensive', model: 'mini' }), PLAIN],
  ['silent model substitution', substitutes({ provider: 'cheap', model: 'frontier' }), PLAIN],
  ['silent effort substitution', substitutes({ ...REASONING, reasoningEffort: 'high' }), REASONING],
  ['resolveCallConfig throws', fakeLlm({ resolve: async () => { throw new Error('missing key') } }), PLAIN],
])
test('DT: validateModelSelection accepts routable models and refuses any unroutable or silently substituted one with JUDGE_FAILURE.failed (logged once)', async () => {
  for (const selection of [PLAIN, REASONING]) {
    const logger = fakeLogger()
    await validateModelSelection(llmContext(fakeLlm()), selection, logger)
    assert.equal(logger.warnings.length, 0, JSON.stringify(selection))
  }
  for (const [label, llm, selection] of UNROUTABLE) {
    const logger = fakeLogger()
    await assert.rejects(() => validateModelSelection(llmContext(llm), selection, logger), (err) => err?.code === JUDGE_FAILURE.failed, label)
    assert.equal(logger.warnings.length, 1, label + ': logged warning')
  }
})

test('ST: the judge selects its dedicated model, resumes without a duplicate selection, switches live and clears the effort; DSH\'s default stays', async () => {
  const profile = { ...DEFAULT }
  const w = await judgeWorld({ answer: VERDICT_TEXT, agentModel: (session) => new AgentModel(() => session.snapshotEvents().reduce(fold.apply, fold.init()), session, profile) })
  assert.deepEqual(await w.judgeWith(PLAIN), JSON.parse(VERDICT_TEXT))
  w.reopen()
  await w.judgeWith(PLAIN)
  await w.judgeWith(REASONING)
  const cleared = { provider: REASONING.provider, model: REASONING.model }
  await w.judgeWith(cleared)
  assert.deepEqual(w.selections(), [PLAIN, REASONING, cleared])
  assert.deepEqual(w.state.routed, [PLAIN, PLAIN, REASONING, cleared])
  assert.deepEqual(profile, DEFAULT)
  assert.equal(w.state.creates, 0, 'the saved side session was not reused')
})

test('DT: an unroutable model refuses (judge-failed, logged) before the side session is resolved or created', async () => {
  const w = await judgeWorld({ llm: substitutes(DEFAULT) })
  await assert.rejects(w.judgeWith(PLAIN), { code: JUDGE_FAILURE.failed })
  assert.equal(w.logger.warnings.length, 1)
  assert.deepEqual({ resolves: w.state.resolves, creates: w.state.creates, steers: w.state.steers }, { resolves: 0, creates: 0, steers: 0 })
})
