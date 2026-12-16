/**
 * Controller sessions on the Fishball preset (PLAT-UC-04 main and A1; R-FB-13): created by the DSH controller,
 * not by Fishball, so they keep DSH's native question tool; read-only; a resumed session follows the owner's
 * toolset. EP: new / resumed / resumed after the owner's preset change.
 */
import assert from 'node:assert/strict'
import { show, timedCase } from '../support/cases.mjs'
import { DIRECTORY_CONTEXT, NATIVE_MANAGER_TOOLS } from '../support/names.mjs'
import { G, GUARDS, OWNER } from './constants.mjs'

// These sessions are created by the DSH controller, not by Fishball, even on the same preset.
const CONTROLLER_TOOLS = Object.freeze([...NATIVE_MANAGER_TOOLS, GUARDS.controllerAskTool].sort())

/** A controller session that answered with exactly the native tools, read-only under the default permission preset. */
function assertNativeReadOnly(session) {
  assert.ok(session.answered, 'the model was not called: ' + show(session))
  assert.deepEqual([...session.tools].sort(), CONTROLLER_TOOLS)
  for (const prompt of session.prompts) assert.match(prompt, DIRECTORY_CONTEXT.any, 'every request states the directory as DSH runtime context')
  assert.equal(session.sandbox, GUARDS.policy.sandbox)
  assert.equal(session.permission, GUARDS.policy.defaultPermissionPreset)
}

export function registerSessionCases({ native, last }) {
  const t = timedCase(G.caseMs)
  t('PLAT-UC-04', 'main', 'a new controller session on the Fishball preset retains the native question tool, read-only', async () => {
    assertNativeReadOnly((await native()).manager)
  })
  t('PLAT-UC-04', 'main', 'the controller session resumes in a new process with the same native tools, read-only', async () => {
    const { resumed } = await native()
    assert.ok(resumed.resumed, show(resumed))
    assertNativeReadOnly(resumed)
  })
  t('PLAT-UC-04', 'A1', "R-FB-13: a resumed controller session on the Fishball preset uses the owner's changed toolset", async () => {
    const { resumed3 } = await last()
    assert.ok(resumed3.resumed && resumed3.answered, show(resumed3))
    for (const tool of OWNER.writableToolNames) assert.ok(resumed3.tools.includes(tool), show(resumed3))
    assert.equal(resumed3.sandbox, GUARDS.policy.sandbox)
  })
}
