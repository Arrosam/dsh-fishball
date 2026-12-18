/**
 * S02 (bound task ids, DESIGN §41.1), the contract unit: core's contracts gain `TASK_TOOL` (constants.js),
 * the `TaskToolRefusalCode` union and the optional `fishballInstance.taskTools` member (index.d.ts).
 * Written from the requirement: every task-role tool call carries `taskId`; a refusal's code is
 * 'task-id-required' (absent, not a string, blank) or 'task-not-owned' (anything but the caller's binding);
 * `taskTools.register(tools, definition)` answers that registration's disposer.
 * Techniques: EP (each frozen value against the requirement), BVA (register takes exactly two arguments).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { assertParams, member, needDeclarations, serviceMembers } from './contracts.mjs'
import { core, coreConstants, literalUnion, membersOf, sameSet, unfrozen } from './surface.mjs'

const TT = Object.freeze({
  exportName: 'TASK_TOOL',
  instance: 'fishballInstance',
  member: 'taskTools',
  register: 'register',
  refusalType: 'TaskToolRefusalCode',
  argument: 'taskId',
  refusal: Object.freeze({ taskIdRequired: 'task-id-required', notOwned: 'task-not-owned' }),
  /** What the guard needs of the definition it is given (the requirement's TypeErrors). */
  definitionMembers: Object.freeze(['parameters', 'execute']),
})

const constants = async () => (await coreConstants())[TT.exportName]
/** `fishballInstance.taskTools` and the members of its declared type. */
const taskTools = () => {
  const found = member(serviceMembers(core(), TT.instance), TT.member, { method: false })
  return { found, members: membersOf(core(), found.type) }
}

export function registerTaskToolContractCases() {
  caseTest('K3a-TASKTOOL-EP-01', 'frozen', `${TT.exportName} is exported and deeply frozen, with no function anywhere`, async () => {
    const c = await coreConstants()
    assert.ok(Object.hasOwn(c, TT.exportName), `constants.js does not export ${TT.exportName}`)
    assert.deepEqual(unfrozen(c[TT.exportName], TT.exportName), [])
  })
  caseTest('K3a-TASKTOOL-EP-02', 'values', 'the argument is taskId; the refusals are task-id-required and task-not-owned, distinct', async () => {
    const { argument, refusal } = await constants()
    assert.equal(argument, TT.argument)
    assert.deepEqual({ ...refusal }, TT.refusal)
    assert.equal(new Set(Object.values(refusal)).size, Object.keys(refusal).length, 'two refusals share a code')
  })
  caseTest('K3a-TASKTOOL-DECL-01', TT.refusalType, `the declared ${TT.refusalType} union equals TASK_TOOL.refusal's values`, async () => {
    needDeclarations(core())
    sameSet(literalUnion(core(), TT.refusalType), Object.values((await constants()).refusal), TT.refusalType)
  })
  caseTest('K3a-TASKTOOL-DECL-02', TT.member, `fishballInstance.${TT.member} is an optional member whose register(tools, definition) returns a dispose`, () => {
    const { found, members } = taskTools()
    assert.ok(found.optional, `${TT.member} is required; a core without it must not fail a caller's load`)
    const register = member(members, TT.register)
    const [, definition] = assertParams(register, { params: 2 })
    assert.match(register.returns, /^\(\)\s*=>\s*void$/)
    const declared = [...membersOf(core(), definition.type).keys()]
    for (const name of TT.definitionMembers) assert.ok(declared.includes(name), `register's definition (${definition.type}) declares ${name}: ${declared}`)
  })
}
