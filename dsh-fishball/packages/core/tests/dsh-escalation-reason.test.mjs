/**
 * SR-SDK: the full-access floor (PS1-WORKER, the owner, 2026-12-22) reads DSH's own approval reason. This pins, on the
 * installed DSH, that every escalation to danger-full-access states "escalate sandbox to danger-full-access" first,
 * locally and on a remote host, whatever its justification, and that the tools which can escalate ask through that one
 * function. A DSH that rewords it fails here instead of silently dropping the floor.
 * Techniques: EP (target mode, host), and a source check of the callers, which have no other public seam.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { importRuntime, runtimeFile } from 'fishball-test-helpers/runtime'

const FLOOR = 'escalate sandbox to danger-full-access'
const CALLERS = Object.freeze([['dsh-tool-bash'], ['dsh-tool-fs'], ['dsh-plugin-manager', 'lib/types/tools.js']])

async function reasonOf(requestedMode, more = {}) {
  const { approveEscalation } = await importRuntime('dsh-sandbox')
  let asked
  const approver = { async request(request) { asked = request; return 'allowed-once' } }
  const granted = await approveEscalation({ requestedMode, effectiveMode: 'read-only', justification: 'fbtest why', subject: 'command', ...more }, { approver, agent: {}, toolName: 'bash', callId: 'fbtest-1' })
  assert.equal(granted, requestedMode)
  return asked.reason
}

test('SR-SDK-EP the reason of an escalation to danger-full-access starts with that very phrase, local or remote; a workspace-write one does not', async () => {
  for (const host of [undefined, { name: 'fbtest-host', directory: '/fbtest' }]) {
    assert.ok((await reasonOf('danger-full-access', { host })).startsWith(FLOOR), host ? 'remote' : 'local')
    const write = await reasonOf('workspace-write', { host, justification: 'not ' + FLOOR })
    assert.equal(write.startsWith(FLOOR), false, write)
  }
})

for (const [name, file] of CALLERS) test('SR-SDK-callers ' + name + ' asks for its escalations through dsh-sandbox\'s approveEscalation and states no reason of its own', () => {
  const source = fs.readFileSync(runtimeFile(name, file), 'utf8')
  assert.match(source, /import \{[^}]*\bapproveEscalation\b[^}]*\} from ["']@deepseek-ai\/dsh-sandbox["']/)
  assert.match(source, /\bapproveEscalation\(\{/)
  assert.doesNotMatch(source, /["'`]escalate sandbox to/)
})
