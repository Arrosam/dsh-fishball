/**
 * Required task start, the target runtime half (src/targets/runtime.js): each target epoch's façade gets that
 * epoch's `{targetId, endpointEpoch}` as its `target`, beside a `taskStart` policy passed in its shared bridge
 * options. Requirements (the lead, 2026-12-16):
 *   T1 a fake `taskStart` in the bridge options plus the runtime's own target: creating the runtime does not throw
 *      (createBridge refuses a policy without a target), and the runtime neither looks up nor registers a port;
 *   T2 a start through the runtime's façade is attached with the record's `targetId` and `endpointEpoch`, for each
 *      guarded start tool.
 * Techniques: EP over the guarded start tools (contracts `TASK_START.tools`). Level: unit on `createTargetRuntime`
 * over the wire area's scripted link (../support/link-swap.mjs; no network), with a fake task port.
 * Written by the implementing agent, at the user's request.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { TASK_START } from '../contracts/constants.js'
import { importWithLink } from './support/link-swap.mjs'
import { linkScope } from './wire/running-sessions-link.mjs'

const ID = 'TASKSTART-TARGET'
const SCRIPTED = path.join(import.meta.dirname, 'wire', 'running-sessions-link.mjs')
const RUNTIME = path.join(import.meta.dirname, '..', 'src', 'targets', 'runtime.js')
const START_TOOLS = Object.freeze(Object.values(TASK_START.tools))
const RECORD = Object.freeze({ id: 'fbtest-target-7', endpointEpoch: 'fbtest-epoch-3' })
const SESSION = 'fbtest-session-9'
const URL_REMOTE = 'https://b.example/api/agent/mcp'

const table = () => { const rows = new Map(); return { entries: () => rows.entries(), get: (k) => rows.get(k), put: async (k, v) => rows.set(k, v), delete: async (k) => rows.delete(k) } }
const CTX = Object.freeze({
  credentials: { async resolve() {}, async unset() {}, async readRecord() {}, async deleteRecord() {}, async modifyRecord() {} },
  settings: { describe: () => [] },
  on: () => () => {},
})

/** A fake task port that records its calls; `lookups` counts `taskStart.port()`. */
function fakeTaskStart() {
  const seen = { lookups: 0, check: [], attach: [] }
  const port = {
    async check(args) { seen.check.push(structuredClone(args)); return { ok: true } },
    async attach(args) { seen.attach.push(structuredClone(args)); return { ok: true, bindingId: 'fbtest-binding-1' } },
  }
  return { seen, taskStart: Object.freeze({ port: () => { seen.lookups += 1; return port } }) }
}

/** One runtime for RECORD over a scripted link that lists the start tools and answers a start with SESSION. */
async function world(t, taskStart) {
  const { createTargetRuntime } = await importWithLink(RUNTIME, SCRIPTED)
  const links = []
  const runtime = linkScope.run({ links }, () => createTargetRuntime(CTX, {
    record: RECORD,
    names: () => ({ serverName: null, name: null }),
    url: () => URL_REMOTE,
    isClosing: () => false,
    clientId: () => 'fbtest-client', clientMetadataUrl: () => 'https://a.example/client.json', name: () => 'fbtest',
    identityRecords: table(),
    events: { intake: async () => {} },
    bindings: { admit: () => true },
    recovered: Promise.resolve(),
    bridgeOptions: { taskStart },
    onServerName: () => {},
  }))
  t.after(() => runtime.dispose())
  const [scripted] = links
  assert.ok(scripted, 'the runtime made its link through the scripted module')
  scripted.link.tools = () => START_TOOLS.map((name) => ({ name, inputSchema: { type: 'object', properties: {} } }))
  scripted.link.callTool = async (name) => (START_TOOLS.includes(name) ? { ok: true, sessionId: SESSION } : { ok: true })
  scripted.connect()
  return runtime
}

caseTest(ID, 'T1', 'a fake taskStart with the runtime target does not throw, and no port is looked up at creation', async (t) => {
  const { seen, taskStart } = fakeTaskStart()
  let runtime
  await assert.doesNotReject(async () => { runtime = await world(t, taskStart) })
  assert.equal(runtime.targetId, RECORD.id)
  assert.equal(runtime.endpointEpoch, RECORD.endpointEpoch)
  assert.equal(seen.lookups, 0, 'the runtime looks up no port of its own')
})

caseTest(ID, 'T2 EP', 'a start attaches with the record targetId and endpointEpoch', async (t) => {
  for (const tool of START_TOOLS) {
    await t.test(tool, async (t) => {
      const { seen, taskStart } = fakeTaskStart()
      const runtime = await world(t, taskStart)
      const result = await runtime.bridge.bridge('fbtest-plugin', [tool]).call(tool, { taskId: 't1', stepId: 's1', title: 'T' })
      assert.equal(result?.ok, true, JSON.stringify(result))
      assert.equal(result.sessionId, SESSION)
      assert.deepEqual(seen.attach, [{ taskId: 't1', stepId: 's1', targetId: RECORD.id, endpointEpoch: RECORD.endpointEpoch, sessionId: SESSION }])
    })
  }
})
