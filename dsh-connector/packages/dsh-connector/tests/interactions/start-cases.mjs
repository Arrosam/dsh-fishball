/**
 * session_start over MCP on a real DSH: its answer's shape and its closed arguments. (The plugin-facing start these
 * rows used to compare it with, dshConnectorSessions.start, was removed on 2026-12-22.) Techniques: EP.
 */
import assert from 'node:assert/strict'
import { REFUSAL, TOOL } from 'dsh-connector-test-helpers/connector-world/interactions-constants'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { call, okCall, principal, tok, world } from 'dsh-connector-test-helpers/connector-world/interactions'

const startArgs = (folder, extra = {}) => ({ folder, title: 'IX start ' + tok('t'), message: tok('first'), attachments: [], ...extra })
const SUCCESS_KEYS = Object.freeze(['managed', 'ok', 'running', 'sessionId'])
const OPTIONAL_KEYS = Object.freeze(['titleError', 'workspaceError'])
const keysOf = (r) => Object.keys(r).filter((k) => !OPTIONAL_KEYS.includes(k)).sort()

export function registerStartCases(sdk) {
  row(sdk, 'SRV-START-06', 'EP (the core session_start)', 'session_start over MCP answers {ok, sessionId, managed: true, running: boolean} (+ optional titleError / workspaceError); an unknown field is invalid-arguments', async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    const core = await okCall(p.client, TOOL.sessionStart, startArgs(await w.call('folder', { name: tok('srvstart') })))
    assert.deepEqual(keysOf(core), SUCCESS_KEYS, JSON.stringify(core))
    for (const k of Object.keys(core).filter((x) => OPTIONAL_KEYS.includes(x))) assert.equal(typeof core[k], 'string', k)
    assert.equal(core.managed, true)
    assert.equal(typeof core.running, 'boolean')
    const refused = await call(p.client, TOOL.sessionStart, startArgs(await w.call('folder', { name: tok('srvstart') }), { fbixExtra: true }))
    assert.deepEqual([refused.ok, refused.code], [false, REFUSAL.invalidArguments])
    await w.call('waitIdle', { sessionId: core.sessionId })
  })
}
