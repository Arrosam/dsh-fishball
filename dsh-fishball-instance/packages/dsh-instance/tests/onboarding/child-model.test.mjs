/**
 * Part 2 tests: `child-model` Wire Channel & helpers (`constants.js`, `child-model.js`, `wire.js`).
 * FOLLOWMODEL: the channel reads/writes the child DSH's default model through the
 * `agent-default-model` settings descriptor (explicit user-layer selection; null for a fresh child
 * still on its base default) and `agentDefaultModel.saveSelection`, never `fishball-core.model`.
 * Designed strictly from requirements using EP, BVA, DT, and ST.
 */
import assert from 'node:assert/strict'
import { describe } from 'node:test'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { CHILD_MODEL_CONTRACT, FIXTURE, ONBOARDING_CONTRACT } from './constants.mjs'
import { memoryWire } from '../support/fakes.mjs'
import { childModelModule, fakeChildSettings, fakeDefaultModel, nativeConstantsModule, onboardingModule, tempDir, wirePair } from './subject.mjs'

eachSdk((sdk) => {
  describe(`dsh-instance child-model channel (SDK ${sdk})`, () => {
    caseTest(sdk, 'ONBOARD-MODEL-EP-01', 'main', 'EP: constants.js exports CHILD_MODEL and ONBOARDING with exact contract values (child-model targets the child DSH default, not fishball-core.model)', async () => {
      const { CHILD_MODEL, ONBOARDING } = await nativeConstantsModule(sdk)
      assert.equal(CHILD_MODEL.channel, CHILD_MODEL_CONTRACT.channel)
      assert.equal(CHILD_MODEL.settingsNamespace, CHILD_MODEL_CONTRACT.settingsNamespace)
      assert.notEqual(CHILD_MODEL.settingsNamespace, 'fishball-core')
      assert.equal(CHILD_MODEL.defaultModelService, CHILD_MODEL_CONTRACT.defaultModelService)
      assert.equal(CHILD_MODEL.catalogService, CHILD_MODEL_CONTRACT.catalogService)
      assert.equal('path' in CHILD_MODEL, false, 'no fishball-core.model path remains')
      assert.deepEqual(CHILD_MODEL.op, CHILD_MODEL_CONTRACT.op)
      assert.deepEqual(CHILD_MODEL.code, CHILD_MODEL_CONTRACT.code)

      assert.equal(ONBOARDING.file, ONBOARDING_CONTRACT.file)
      assert.equal(ONBOARDING.format, ONBOARDING_CONTRACT.format)
      assert.deepEqual(ONBOARDING.outcome, ONBOARDING_CONTRACT.outcome)
      assert.equal(ONBOARDING.outcome.inProgress, ONBOARDING_CONTRACT.outcome.inProgress)
      assert.equal(typeof ONBOARDING.markerState, 'object')
      assert.ok(ONBOARDING.markerState && Object.keys(ONBOARDING.markerState).length > 0, 'ONBOARDING.markerState must export marker states')
      assert.equal(typeof ONBOARDING.timestamp, 'object')
      assert.ok(ONBOARDING.timestamp && Object.keys(ONBOARDING.timestamp).length > 0, 'ONBOARDING.timestamp must export timestamp field names')
    })

    describe('normalizeModelSelection (EP + BVA)', () => {
      const invalidCases = [
        ['null', null],
        ['undefined', undefined],
        ['boolean true', true],
        ['boolean false', false],
        ['number 0', 0],
        ['number 42', 42],
        ['string', 'openai/gpt-5'],
        ['empty array', []],
        ['non-empty array', ['openai', 'gpt-5']],
        ['empty object', {}],
        ['missing provider', { model: 'gpt-5' }],
        ['missing model', { provider: 'openai' }],
        ['blank provider', { provider: '', model: 'gpt-5' }],
        ['whitespace-only provider', { provider: '  \t\n ', model: 'gpt-5' }],
        ['blank model', { provider: 'openai', model: '' }],
        ['whitespace-only model', { provider: 'openai', model: ' \r\n\t ' }],
        ['non-string provider (number)', { provider: 123, model: 'gpt-5' }],
        ['non-string provider (null)', { provider: null, model: 'gpt-5' }],
        ['non-string model (object)', { provider: 'openai', model: {} }],
        ['non-string model (array)', { provider: 'openai', model: ['gpt-5'] }],
      ]

      for (const [label, input] of invalidCases) {
        caseTest(sdk, 'ONBOARD-MODEL-EP-02', label, `EP invalid: ${label} -> null`, async () => {
          const { normalizeModelSelection } = await childModelModule(sdk)
          assert.equal(normalizeModelSelection(input), null)
        })
      }

      caseTest(sdk, 'ONBOARD-MODEL-BVA-03', 'main', 'EP/BVA valid: trims whitespace, handles single-char boundaries, strips unknown keys', async () => {
        const { normalizeModelSelection } = await childModelModule(sdk)

        // Single-char minimum valid boundary
        assert.deepEqual(normalizeModelSelection({ provider: 'a', model: 'b' }), { provider: 'a', model: 'b' })

        // Trimming + unknown keys stripped
        const trimmed = normalizeModelSelection({
          provider: '  openai \t',
          model: '\n gpt-5  ',
          reasoningEffort: '  high ',
          extra: 'drop-me',
          nested: { bad: true },
        })
        assert.deepEqual(trimmed, { provider: 'openai', model: 'gpt-5', reasoningEffort: 'high' })
        assert.deepEqual(Object.keys(trimmed).sort(), ['model', 'provider', 'reasoningEffort'])
      })

      caseTest(sdk, 'ONBOARD-MODEL-BVA-04', 'main', 'BVA reasoningEffort: omitted when absent, undefined, null, empty, whitespace-only, or non-string', async () => {
        const { normalizeModelSelection } = await childModelModule(sdk)
        for (const effort of [undefined, null, '', '   \t\n ', 123, {}, []]) {
          const input = effort === undefined ? { provider: 'p', model: 'm' } : { provider: 'p', model: 'm', reasoningEffort: effort }
          const out = normalizeModelSelection(input)
          assert.deepEqual(out, { provider: 'p', model: 'm' })
          assert.equal('reasoningEffort' in out, false, `reasoningEffort must be omitted for ${JSON.stringify(effort)}`)
        }
      })
    })

    describe('sanitizeCatalog (EP + BVA)', () => {
      const invalidCatalogs = [
        ['null', null],
        ['undefined', undefined],
        ['string', 'catalog'],
        ['number', 42],
        ['array', []],
        ['missing groups', {}],
        ['groups is null', { groups: null }],
        ['groups is object', { groups: {} }],
        ['groups is string', { groups: 'bad' }],
      ]

      for (const [label, input] of invalidCatalogs) {
        caseTest(sdk, 'ONBOARD-MODEL-EP-05', label, `EP invalid catalog: ${label} -> null`, async () => {
          const { sanitizeCatalog } = await childModelModule(sdk)
          assert.equal(sanitizeCatalog(input), null)
        })
      }

      caseTest(sdk, 'ONBOARD-MODEL-BVA-06', 'main', 'BVA empty & degenerate groups are dropped, leaving { groups: [] }', async () => {
        const { sanitizeCatalog } = await childModelModule(sdk)
        assert.deepEqual(sanitizeCatalog({ groups: [] }), { groups: [] })
        const filtered = sanitizeCatalog({
          groups: [
            null,
            'str',
            { id: '', name: 'Blank Id', models: [{ id: 'm1' }] },
            { id: '   ', models: [{ id: 'm1' }] },
            { id: 'no-models-field' },
            { id: 'empty-models', models: [] },
            { id: 'only-bad-models', models: [null, {}, { id: '' }, { id: '   ' }, { id: 42 }] },
          ],
          extraRoot: 'strip',
        })
        assert.deepEqual(filtered, { groups: [] })
        assert.deepEqual(Object.keys(filtered), ['groups'])
      })

      caseTest(sdk, 'ONBOARD-MODEL-EP-07', 'main', 'EP valid catalog: trims, defaults name -> id, sanitizes reasoning efforts, strips unknown fields', async () => {
        const { sanitizeCatalog } = await childModelModule(sdk)
        const raw = {
          default: { provider: 'openai', model: 'gpt-5' },
          failures: [{ id: 'f', message: 'fail' }],
          groups: [
            {
              id: '  deepseek  ',
              name: '',
              unknownGroupKey: 1,
              models: [
                {
                  id: ' deepseek-chat ',
                  description: 'extra description stripped',
                  reasoning: { efforts: [] },
                },
                {
                  id: 'deepseek-r1',
                  name: '  DeepSeek R1 ',
                  badge: { label: 'new' },
                  reasoning: {
                    defaultEffort: 'high',
                    efforts: [
                      null,
                      { id: '' },
                      { id: ' low ', name: ' Low ', extra: 'x' },
                      { id: 'high', name: '   ' },
                    ],
                  },
                },
                { id: '   ', name: 'invalid' },
              ],
            },
            {
              id: 'empty-after-filter',
              models: [{ id: '' }],
            },
          ],
        }

        const out = sanitizeCatalog(raw)
        assert.deepEqual(out, {
          groups: [
            {
              id: 'deepseek',
              name: 'deepseek',
              models: [
                { id: 'deepseek-chat', name: 'deepseek-chat' },
                {
                  id: 'deepseek-r1',
                  name: 'DeepSeek R1',
                  reasoning: {
                    efforts: [
                      { id: 'low', name: 'Low' },
                      { id: 'high', name: 'high' },
                    ],
                  },
                },
              ],
            },
          ],
        })
        // Verify reasoning key omitted when efforts empty
        assert.equal('reasoning' in out.groups[0].models[0], false)
      })
    })

    describe('createChildModelClient & createChildModelReceiver (DT + ST + BVA)', () => {
      /** One receiver/client over memoryWire with the fake child services; returns the handles. */
      function channel(t, { settings = fakeChildSettings(), defaultModel, catalog = FIXTURE.catalog } = {}) {
        const { createChildModelClient, createChildModelReceiver } = clientMod
        const wire = memoryWire()
        const service = defaultModel === undefined ? fakeDefaultModel(settings) : defaultModel
        const receiver = createChildModelReceiver({ settings, getCatalog: () => catalog, getDefaultModel: () => service })
        receiver.attach(wire.child)
        const client = createChildModelClient(wire.host, { timeoutMs: FIXTURE.replyBoundMs })
        t.after(() => { client.close(); receiver.close(); wire.lose() })
        return { settings, service, receiver, client, wire }
      }
      let clientMod
      const loadMod = async (sdk2) => (clientMod = await childModelModule(sdk2))

      caseTest(sdk, 'ONBOARD-MODEL-DT-08', 'main', 'DT-1: read returns namespacePresent=true, the normalized explicitly saved user-layer model, sanitized catalog, and passes redactSecrets: true', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: { provider: ' deepseek ', model: ' deepseek-chat ', extra: 'ignored' } })
        const { client } = channel(t, { settings })
        const res = await client.read()
        assert.equal(res.namespacePresent, true)
        assert.deepEqual(res.model, FIXTURE.modelA)
        assert.deepEqual(res.catalog, FIXTURE.catalog)
        assert.deepEqual(settings.calls.describe, [{ redactSecrets: true }])
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-09', 'fresh child', 'DT-2: a fresh child on its base default (empty user layer) reads model: null, so onboarding still shows', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null, base: { provider: 'fbtest-base-provider', model: 'fbtest-base-model' } })
        const { client } = channel(t, { settings })
        const res = await client.read()
        assert.equal(res.namespacePresent, true)
        assert.equal(res.model, null, 'a base composition default is not an explicitly chosen default')
        assert.deepEqual(res.catalog, FIXTURE.catalog)
      })

      for (const [label, user] of [
        ['provider only', { provider: 'openai' }],
        ['model only', { model: 'gpt-5' }],
        ['blank fields', { provider: ' ', model: '\t' }],
        ['reasoningEffort only', { reasoningEffort: 'high' }],
      ]) {
        caseTest(sdk, 'ONBOARD-MODEL-DT-09', 'incomplete user ' + label, 'DT-2b: an incomplete user-layer default reads model: null', async (t) => {
          await loadMod(sdk)
          const settings = fakeChildSettings({ user })
          const { client } = channel(t, { settings })
          const res = await client.read()
          assert.equal(res.namespacePresent, true)
          assert.equal(res.model, null)
        })
      }

      caseTest(sdk, 'ONBOARD-MODEL-DT-10', 'main', 'DT-3: read when the agent-default-model namespace is absent returns namespacePresent=false, model=null', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ namespacePresent: false, user: FIXTURE.modelA })
        const { client } = channel(t, { settings })
        const res = await client.read()
        assert.equal(res.namespacePresent, false)
        assert.equal(res.model, null)
        assert.deepEqual(res.catalog, FIXTURE.catalog)
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-11', 'main', 'DT-4: set with a valid selection saves DSH\'s default through agentDefaultModel.saveSelection (not a fishball-core mutate) and returns the normalized model', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null })
        const service = fakeDefaultModel(settings)
        const { client } = channel(t, { settings, defaultModel: service })
        const res = await client.set({ provider: ' openai ', model: ' gpt-5 ', reasoningEffort: ' high ', extra: 1 })
        assert.deepEqual(res, { ok: true, model: FIXTURE.modelB })
        assert.deepEqual(service.calls.saveSelection, [FIXTURE.modelB], 'saveSelection must receive the complete normalized selection')
        assert.equal(settings.calls.mutate.length, 0, 'must not write fishball-core or another settings namespace directly')

        // Subsequent read reflects the persisted explicit user-layer default.
        const after = await client.read()
        assert.deepEqual(after.model, FIXTURE.modelB)
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-11b', 'main', 'DT-4b: set without an effort saves the complete selection with no reasoningEffort', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null })
        const service = fakeDefaultModel(settings)
        const { client } = channel(t, { settings, defaultModel: service })
        const res = await client.set(FIXTURE.modelA)
        assert.deepEqual(res, { ok: true, model: FIXTURE.modelA })
        assert.deepEqual(service.calls.saveSelection, [FIXTURE.modelA])
        assert.equal('reasoningEffort' in service.calls.saveSelection[0], false)
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-12', 'main', 'DT-5: set with invalid selection refuses cleanly with invalid-model without calling saveSelection', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null })
        const service = fakeDefaultModel(settings)
        const { client } = channel(t, { settings, defaultModel: service })
        for (const bad of [null, {}, { provider: '', model: 'gpt-5' }, { provider: 'openai', model: '  ' }]) {
          const res = await client.set(bad)
          assert.deepEqual(res, { ok: false, code: CHILD_MODEL_CONTRACT.code.invalidModel })
        }
        assert.equal(service.calls.saveSelection.length, 0)
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-13', 'main', 'DT-6: set when the agent-default-model namespace is missing returns { ok: false, code: "namespace-missing" } without saving', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ namespacePresent: false })
        const service = fakeDefaultModel(settings)
        const { client } = channel(t, { settings, defaultModel: service })
        const res = await client.set(FIXTURE.modelA)
        assert.deepEqual(res, { ok: false, code: CHILD_MODEL_CONTRACT.code.namespaceMissing })
        assert.equal(service.calls.saveSelection.length, 0)
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-14', 'main', 'DT-7: set when agentDefaultModel.saveSelection rejects returns { ok: false, code: "write-failed" }', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null })
        const service = fakeDefaultModel(settings, { failSave: true })
        const { client } = channel(t, { settings, defaultModel: service })
        const res = await client.set(FIXTURE.modelA)
        assert.deepEqual(res, { ok: false, code: CHILD_MODEL_CONTRACT.code.writeFailed })
        assert.equal(service.calls.saveSelection.length, 1)
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-14b', 'main', 'DT-7b: set verifies agentDefaultModel.currentSelection() after saving; a mismatch returns write-failed', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null })
        const service = fakeDefaultModel(settings, { verifyMismatch: { provider: 'openai', model: 'other-model' } })
        const { client } = channel(t, { settings, defaultModel: service })
        const res = await client.set(FIXTURE.modelA)
        assert.deepEqual(res, { ok: false, code: CHILD_MODEL_CONTRACT.code.writeFailed })
        assert.equal(service.calls.saveSelection.length, 1)
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-14c', 'main', 'DT-7c: set when the agentDefaultModel service is unavailable returns write-failed without mutating settings', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null })
        const wire = memoryWire()
        const { createChildModelClient, createChildModelReceiver } = clientMod
        const receiver = createChildModelReceiver({ settings, getCatalog: () => FIXTURE.catalog, getDefaultModel: () => undefined })
        receiver.attach(wire.child)
        const client = createChildModelClient(wire.host, { timeoutMs: FIXTURE.replyBoundMs })
        t.after(() => { client.close(); receiver.close(); wire.lose() })
        const res = await client.set(FIXTURE.modelA)
        assert.deepEqual(res, { ok: false, code: CHILD_MODEL_CONTRACT.code.writeFailed })
        assert.equal(settings.calls.mutate.length, 0)
      })

      caseTest(sdk, 'ONBOARD-MODEL-ST-15', 'main', 'ST-1: client rejects read() with CHILD_MODEL_CHANNEL_UNAVAILABLE on timeout', async (t) => {
        const { createChildModelClient } = await childModelModule(sdk)
        const wire = memoryWire()
        const client = createChildModelClient(wire.host, { timeoutMs: FIXTURE.replyBoundMs })
        t.after(() => { client.close(); wire.lose() })

        t.mock.timers.enable({ apis: ['setTimeout'] })
        const rejected = assert.rejects(
          client.read(),
          (err) => err?.name === 'NativeRuntimeError' && err?.code === CHILD_MODEL_CONTRACT.errorCode,
        )
        t.mock.timers.tick(FIXTURE.replyBoundMs)
        await rejected
      })

      caseTest(sdk, 'ONBOARD-MODEL-ST-16', 'main', 'ST-2: client rejects pending and subsequent calls with CHILD_MODEL_CHANNEL_UNAVAILABLE on transport close', async (t) => {
        const { createChildModelClient } = await childModelModule(sdk)
        const wire = memoryWire()
        const client = createChildModelClient(wire.host, { timeoutMs: FIXTURE.replyBoundMs })
        t.after(() => client.close())

        const pending = client.read()
        wire.lose()

        await assert.rejects(
          () => pending,
          (err) => err?.name === 'NativeRuntimeError' && err?.code === CHILD_MODEL_CONTRACT.errorCode,
        )
        await assert.rejects(
          () => client.read(),
          (err) => err?.name === 'NativeRuntimeError' && err?.code === CHILD_MODEL_CONTRACT.errorCode,
        )
      })

      caseTest(sdk, 'ONBOARD-MODEL-ST-17', 'main', 'ST-3: client rejects pending and subsequent calls with CHILD_MODEL_CHANNEL_UNAVAILABLE on client.close()', async (t) => {
        const { createChildModelClient } = await childModelModule(sdk)
        const wire = memoryWire()
        const client = createChildModelClient(wire.host, { timeoutMs: FIXTURE.replyBoundMs })
        t.after(() => wire.lose())

        const pending = client.read()
        client.close()

        await assert.rejects(
          () => pending,
          (err) => err?.name === 'NativeRuntimeError' && err?.code === CHILD_MODEL_CONTRACT.errorCode,
        )
        await assert.rejects(
          () => client.read(),
          (err) => err?.name === 'NativeRuntimeError' && err?.code === CHILD_MODEL_CONTRACT.errorCode,
        )
      })

      caseTest(sdk, 'ONBOARD-MODEL-ST-18', 'main', 'ST-4: concurrent read/set calls correlate replies independently', async (t) => {
        await loadMod(sdk)
        const settings = fakeChildSettings({ user: null })
        const { client } = channel(t, { settings })
        const [r1, r2, r3] = await Promise.all([client.read(), client.set(FIXTURE.modelB), client.read()])
        assert.equal(r1.namespacePresent, true)
        assert.equal(r1.model, null)
        assert.equal(r2.ok, true)
        assert.deepEqual(r2.model, FIXTURE.modelB)
        assert.equal(r3.namespacePresent, true)
        assert.ok(r3.model === null || JSON.stringify(r3.model) === JSON.stringify(FIXTURE.modelB), 'a concurrent read sees before or after the save: ' + JSON.stringify(r3.model))
      })

      caseTest(sdk, 'ONBOARD-MODEL-UC-19', 'main', 'Integration: real Wire.childModelTransport carries read/set alongside sibling payload channels', async (t) => {
        const { createChildModelClient, createChildModelReceiver } = await childModelModule(sdk)
        const { hostWire, childWire } = await wirePair(t, sdk)
        const settings = fakeChildSettings({ user: null })
        const service = fakeDefaultModel(settings)

        assert.equal(typeof hostWire.childModelTransport, 'function')
        assert.equal(typeof childWire.childModelTransport, 'function')

        // Observe sibling channels to verify strict channel isolation
        const siblingReceived = []
        const hostSync = hostWire.providerSyncTransport?.()
        const childSync = childWire.providerSyncTransport?.()
        const hostCred = hostWire.credentialTransport?.()
        const childCred = childWire.credentialTransport?.()
        childSync?.onMessage((msg) => siblingReceived.push({ ch: 'sync', msg }))
        childCred?.onMessage((msg) => siblingReceived.push({ ch: 'cred', msg }))

        const receiver = createChildModelReceiver({ settings, getCatalog: () => FIXTURE.catalog, getDefaultModel: () => service })
        receiver.attach(childWire.childModelTransport())
        const client = createChildModelClient(hostWire.childModelTransport(), { timeoutMs: FIXTURE.replyBoundMs })
        t.after(() => { client.close(); receiver.close() })

        // Send traffic on sibling channel while child-model operates
        hostSync?.send(JSON.stringify({ ping: 'sync-only' }))
        hostCred?.send(JSON.stringify({ ping: 'cred-only' }))

        const before = await client.read()
        assert.equal(before.namespacePresent, true)
        assert.equal(before.model, null)

        const written = await client.set(FIXTURE.modelA)
        assert.deepEqual(written, { ok: true, model: FIXTURE.modelA })
        assert.deepEqual(service.calls.saveSelection, [FIXTURE.modelA])

        const after = await client.read()
        assert.deepEqual(after.model, FIXTURE.modelA)

        // Sibling messages arrived on their own channels and never contaminated child-model
        if (childSync) {
          assert.ok(siblingReceived.some((e) => e.ch === 'sync' && e.msg.includes('sync-only')))
          assert.equal(siblingReceived.some((e) => e.msg.includes('deepseek-chat')), false, 'child-model payloads must not leak to sibling channels')
        }
      })
    })

    describe('onboarding preconfigured/needed semantics over the real child-model channel', () => {
      const open = async (t2, { settings, root }) => {
        const { createChildModelClient, createChildModelReceiver } = await childModelModule(sdk)
        const { createOnboarding } = await onboardingModule(sdk)
        const wire = memoryWire()
        const service = fakeDefaultModel(settings)
        const receiver = createChildModelReceiver({ settings, getCatalog: () => FIXTURE.catalog, getDefaultModel: () => service })
        receiver.attach(wire.child)
        const client = createChildModelClient(wire.host, { timeoutMs: FIXTURE.replyBoundMs })
        t2.after(() => { client.close(); receiver.close(); wire.lose() })
        const onboarding = createOnboarding({ childModel: () => client, root: () => root, warn: () => {} })
        return { onboarding, client }
      }

      caseTest(sdk, 'ONBOARD-MODEL-ST-20', 'main', 'ST-5: a fresh child (base default, no user-layer default) still shows onboarding; choosing a model saves DSH\'s default; completing onboarding does not re-show it', async (t) => {
        const root = tempDir(t)
        const settings = fakeChildSettings({ user: null })
        const { onboarding } = await open(t, { settings, root })
        const fresh = await onboarding.state()
        assert.equal(fresh.ok, true)
        assert.equal(fresh.needed, true, 'a fresh child must show onboarding')
        assert.equal(fresh.completed, false)
        assert.equal(fresh.model, null)

        const saved = await onboarding.selectModel(FIXTURE.modelB)
        assert.deepEqual(saved, { ok: true, model: FIXTURE.modelB })
        assert.deepEqual(settings.user, FIXTURE.modelB, 'the choice is the explicit child DSH default')

        const inProgress = await onboarding.state()
        assert.equal(inProgress.needed, true)
        assert.deepEqual(inProgress.model, FIXTURE.modelB)

        assert.deepEqual(await onboarding.complete(ONBOARDING_CONTRACT.outcome.completed), { ok: true, completed: true, outcome: ONBOARDING_CONTRACT.outcome.completed })
        const again = await open(t, { settings, root })
        const done = await again.onboarding.state()
        assert.equal(done.completed, true)
        assert.equal(done.needed, false, 'a completed onboarding does not re-show')
      })

      caseTest(sdk, 'ONBOARD-MODEL-DT-21', 'main', 'DT-8: once the child DSH default has been explicitly saved (user layer set) and no marker exists yet, onboarding reports preconfigured and does not show the step', async (t) => {
        const root = tempDir(t)
        const settings = fakeChildSettings({ user: FIXTURE.modelA })
        const { onboarding } = await open(t, { settings, root })
        const state = await onboarding.state()
        assert.equal(state.ok, true)
        assert.equal(state.completed, true)
        assert.equal(state.needed, false)
        assert.deepEqual(state.model, FIXTURE.modelA)
      })
    })
  })
})
