/**
 * PROJECT_WORK, the contract unit (owner, 2026-12-21): a non-Default Project session's work-session tools. Written from
 * the requirement only: every Project session is offered, per target, session_start, Watchdog's public
 * dsh-connector-watchdog.watchdog_session_start, session_message, session_redirect, session_read, session_stop,
 * session_release and sessions_list, plus the task-free listings workspaces_list, models_list and presets_list; nothing
 * else of the target (no answer, prompt, grant, workspace_create, inbox or pairing tool). A caller without its own
 * Project is refused project-not-owned; a task outside it task-not-in-project. The port's check, attach and binding read
 * take an optional string projectId.
 * Techniques: EP (each frozen value against the requirement; the withheld connector tools as one class), BVA (the
 * declared argument lists gain exactly one optional member).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { core, coreConstants, sameSet, unfrozen } from './surface.mjs'

const PW = Object.freeze({
  exportName: 'PROJECT_WORK',
  tools: Object.freeze([
    'session_start', 'dsh-connector-watchdog.watchdog_session_start', 'session_message', 'session_redirect',
    'session_read', 'session_stop', 'session_release', 'sessions_list',
  ]),
  discovery: Object.freeze(['workspaces_list', 'models_list', 'presets_list']),
  /** The requirement's "nothing else from the target": answers, prompts, grants, workspace creation, inbox and pairing. */
  withheld: Object.freeze([
    'approval_answer', 'question_answer', 'approvals_list', 'prompts_list', 'prompt_answer', 'grants_list', 'grant_revoke',
    'workspace_create', 'inbox_poll', 'inbox_ack', 'pair', 'attachment_put', 'attachment_read', 'set_name', 'set_access_url',
  ]),
  refusal: Object.freeze({ notProject: 'project-not-owned', notInProject: 'task-not-in-project' }),
  projectArg: 'projectId',
  /** The declared argument types that gain projectId: the start's check/attach and the follow-up's binding read. */
  scoped: Object.freeze(['TaskStartArgs', 'TaskStartAttach', 'TaskWorkTarget']),
})

const constants = async () => (await coreConstants())[PW.exportName]

export function registerProjectWorkContractCases() {
  caseTest('K3a-PROJWORK-EP-01', 'frozen', `${PW.exportName} is exported and deeply frozen, with no function anywhere`, async () => {
    const c = await coreConstants()
    assert.ok(Object.hasOwn(c, PW.exportName), `constants.js does not export ${PW.exportName}`)
    assert.deepEqual(unfrozen(c[PW.exportName], PW.exportName), [])
  })
  caseTest('K3a-PROJWORK-EP-02', 'tools', 'the work tools are both starts, the five follow-ups and sessions_list; the discovery listings are workspaces_list, models_list and presets_list', async () => {
    const { tools, discovery } = await constants()
    sameSet(Object.values(tools), PW.tools, 'PROJECT_WORK.tools')
    sameSet(Object.values(discovery), PW.discovery, 'PROJECT_WORK.discovery')
  })
  caseTest('K3a-PROJWORK-EP-03', 'agree', 'the names agree with TASK_START.tools and MCP.tools (the same connector tools root is offered)', async () => {
    const { MCP, TASK_START, PROJECT_WORK } = await coreConstants()
    for (const start of Object.values(TASK_START.tools)) assert.ok(Object.values(PROJECT_WORK.tools).includes(start), start)
    const mcp = Object.values(MCP.tools)
    for (const name of [...Object.values(PROJECT_WORK.tools), ...Object.values(PROJECT_WORK.discovery)]) {
      if (Object.values(TASK_START.tools).includes(name)) continue
      assert.ok(mcp.includes(name), name + ' is one of MCP.tools')
    }
  })
  caseTest('K3a-PROJWORK-EP-04', 'withheld', 'no answer, prompt, grant, workspace_create, inbox, pairing or attachment tool is a Project work tool', async () => {
    const { tools, discovery } = await constants()
    const offered = [...Object.values(tools), ...Object.values(discovery)]
    for (const name of PW.withheld) assert.equal(offered.includes(name), false, name + ' must not be offered to a Project')
  })
  caseTest('K3a-PROJWORK-EP-05', 'refusal', 'the refusals are project-not-owned (no own Project) and task-not-in-project (a task outside it), as PROJECT_REFUSAL names them', async () => {
    const { PROJECT_REFUSAL, PROJECT_WORK } = await coreConstants()
    assert.deepEqual({ ...PROJECT_WORK.refusal }, PW.refusal)
    assert.equal(PROJECT_WORK.refusal.notProject, PROJECT_REFUSAL.projectNotOwned)
    assert.equal(PROJECT_WORK.refusal.notInProject, PROJECT_REFUSAL.taskNotInProject)
  })
  for (const type of PW.scoped) {
    caseTest('K3a-PROJWORK-DECL-01', type, `${type} declares projectId as an optional string`, () => {
      const member = core().m.members(type).get(PW.projectArg)
      assert.ok(member, `${type} has no ${PW.projectArg}`)
      assert.equal(member.optional, true, 'absent on main\'s and a task\'s calls')
      assert.equal(member.type, 'string')
    })
  }
}
