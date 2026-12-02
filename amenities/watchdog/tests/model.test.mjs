import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { AgentModel, modelSelectionProjectionDefinition } from '@deepseek-ai/dsh-agent'
import { createJudge } from '../src/judge.js'
import { JUDGE_FAILURE } from '../src/constants.js'
import { readModelSelection, validateModelSelection } from '../src/model.js'

function fakeLogger() {
  const warnings = []
  return { warnings, warn: (...args) => warnings.push(args) }
}

function fakeCtx(llm) {
  return { get: (name) => (name === 'llm' ? llm : undefined) }
}

function fakeLlm({
  providers = [{ id: 'cheap' }],
  models = { cheap: [{ id: 'mini' }, { id: 'mini-reason' }] },
  infos = { 'cheap/mini-reason': { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } } },
  resolve = async (req) => ({ ...req }),
} = {}) {
  return {
    listProviders: () => providers,
    listModels: async (provider) => models[provider] ?? [],
    resolveModelInfo: async (provider, model) => infos[`${provider}/${model}`],
    resolveCallConfig: resolve,
  }
}

test('EP: readModelSelection normalizes complete choices and treats unset/incomplete/whitespace as undefined', () => {
  assert.equal(readModelSelection(undefined), undefined)
  assert.equal(readModelSelection(null), undefined)
  assert.equal(readModelSelection({}), undefined)
  assert.equal(readModelSelection({ provider: 'cheap' }), undefined)
  assert.equal(readModelSelection({ model: 'mini' }), undefined)
  assert.equal(readModelSelection({ provider: '  ', model: 'mini' }), undefined)
  assert.equal(readModelSelection({ provider: 'cheap', model: '  ' }), undefined)
  assert.deepEqual(readModelSelection({ provider: ' cheap ', model: ' mini ' }), { provider: 'cheap', model: 'mini' })
  assert.deepEqual(readModelSelection({ provider: 'cheap', model: 'mini', reasoningEffort: '   ' }), { provider: 'cheap', model: 'mini' })
  assert.deepEqual(readModelSelection({ provider: 'cheap', model: 'mini-reason', reasoningEffort: ' low ' }), {
    provider: 'cheap', model: 'mini-reason', reasoningEffort: 'low',
  })
})

test('DT: validateModelSelection accepts routable models and rejects any unroutable or silently-substituted model with JUDGE_FAILURE.failed', async () => {
  const logger = fakeLogger()
  await validateModelSelection(fakeCtx(fakeLlm()), { provider: 'cheap', model: 'mini' }, logger)
  await validateModelSelection(fakeCtx(fakeLlm()), { provider: 'cheap', model: 'mini-reason', reasoningEffort: 'low' }, logger)
  assert.equal(logger.warnings.length, 0)

  const failing = [
    ['unset model', fakeCtx(fakeLlm()), undefined],
    ['missing llm service', fakeCtx(undefined), { provider: 'cheap', model: 'mini' }],
    ['removed provider', fakeCtx(fakeLlm({ providers: [] })), { provider: 'cheap', model: 'mini' }],
    ['removed model', fakeCtx(fakeLlm({ models: { cheap: [] } })), { provider: 'cheap', model: 'mini' }],
    ['unsupported reasoning effort', fakeCtx(fakeLlm()), { provider: 'cheap', model: 'mini-reason', reasoningEffort: 'max' }],
    ['effort on non-reasoning model', fakeCtx(fakeLlm()), { provider: 'cheap', model: 'mini', reasoningEffort: 'low' }],
    ['silent provider substitution', fakeCtx(fakeLlm({ resolve: async () => ({ provider: 'expensive', model: 'mini' }) })), { provider: 'cheap', model: 'mini' }],
    ['silent model substitution', fakeCtx(fakeLlm({ resolve: async () => ({ provider: 'cheap', model: 'frontier' }) })), { provider: 'cheap', model: 'mini' }],
    ['silent effort substitution', fakeCtx(fakeLlm({ resolve: async () => ({ provider: 'cheap', model: 'mini-reason', reasoningEffort: 'high' }) })), { provider: 'cheap', model: 'mini-reason', reasoningEffort: 'low' }],
    ['resolveCallConfig throws', fakeCtx(fakeLlm({ resolve: async () => { throw new Error('missing key') } })), { provider: 'cheap', model: 'mini' }],
  ]
  for (const [label, ctx, selection] of failing) {
    const log = fakeLogger()
    await assert.rejects(() => validateModelSelection(ctx, selection, log), (err) => err?.code === JUDGE_FAILURE.failed, label)
    assert.equal(log.warnings.length, 1, label + ': logged warning')
  }
})

const PLAIN = Object.freeze({ provider: 'cheap', model: 'mini' })
const REASONING = Object.freeze({ ...PLAIN, model: 'mini-reason', reasoningEffort: 'low' })
const DEFAULT = Object.freeze({ provider: 'other', model: 'profile-default' })
const BRIEF = Object.freeze({ sessionId: 'supervised', sideSessionId: 'side' })
const VERDICT = Object.freeze({ verdict: 'allow', reason: 'in scope' })

// Use rc.3's real selection API and fold, with an in-memory session and no inference/network.
function judgeWorld(home) {
  const events = []
  const routed = []
  const session = {
    id: BRIEF.sideSessionId,
    append: (type, data) => events.push({ type, data }),
    snapshotEvents: () => [...events],
  }
  const projection = modelSelectionProjectionDefinition
  const profile = { ...DEFAULT }
  let onEvent
  let agent
  function reopen() {
    agent = {
      session,
      model: new AgentModel(() => events.reduce(projection.apply, projection.init()), session, profile),
      steer() {
        const config = this.model.current()
        routed.push(config)
        session.append('request/header', { header: { config } })
        session.append('assistant/message', { message: { content: [{ type: 'text', text: JSON.stringify(VERDICT) }] } })
        onEvent(session, { type: 'turn/end' })
      },
    }
  }
  const ctx = {
    ...fakeCtx(fakeLlm()),
    on: (_name, listener) => { onEvent = listener; return () => { onEvent = undefined } },
    sessionController: {
      async resolveAgent(id) { assert.equal(id, session.id); return { agent } },
      create: () => assert.fail('must reuse the saved side session'),
    },
  }
  reopen()
  return {
    reopen, routed, profile,
    selections: () => events.filter((event) => event.type === 'model/selection').map((event) => event.data),
    judge: (model) => createJudge(ctx, { home, store: { get: () => BRIEF }, model }).judge(BRIEF, 'Judge this request'),
  }
}

test('ST: judge selects its dedicated model, resumes without a duplicate selection, switches live and clears effort', async (t) => {
  const w = judgeWorld(await judgeHome(t))
  assert.deepEqual(await w.judge(PLAIN), VERDICT)
  w.reopen()
  await w.judge(PLAIN)
  await w.judge(REASONING)
  const cleared = { provider: REASONING.provider, model: REASONING.model }
  await w.judge(cleared)
  assert.deepEqual(w.selections(), [PLAIN, REASONING, cleared])
  assert.deepEqual(w.routed, [PLAIN, PLAIN, REASONING, cleared])
  assert.deepEqual(w.profile, DEFAULT)
})

async function judgeHome(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'wd-model-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

test('DT: unroutable watchdog selection refuses before resolving or creating a side agent', async (t) => {
  const home = await judgeHome(t)
  const ctx = {
    ...fakeCtx(fakeLlm({ resolve: async () => DEFAULT })),
    get sessionController() { assert.fail('must not touch the side session on model refusal') },
  }
  const logger = fakeLogger()
  const judge = createJudge(ctx, { home, model: PLAIN, logger, store: { get: () => BRIEF } })
  await assert.rejects(judge.judge(BRIEF, 'Judge this request'), { code: 'judge-failed' })
  assert.equal(logger.warnings.length, 1)
})
