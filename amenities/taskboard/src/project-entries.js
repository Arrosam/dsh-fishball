/**
 * The own-Project manager entries (PS1 design §3.2, Q5): what a Project session may do on the board, and main's
 * Default-Project-pinned manager surface (main is Default Project's root Project session). One guard checks the
 * setup's agent and trusted identity role; the exact Project scope is then passed apart from model arguments to
 * the board writers, which re-check membership against the committed doc inside each write before side effects.
 */
import { HOST, TOOL } from './constants/host.js'
import { PROJECT } from './constants/projects.js'
import { CODE } from './constants/transitions.js'
import { extraKey, refusal } from './input.js'
import { boardTool, fieldsOf, hostRequestId } from './tools.js'
import { OWN_PROJECT_TEXT, PROJECT_CREATE_TOOL, PROJECT_REFUSED_TOOLS, SET_ICON_TEXT, ownProjectText } from './project-tools.js'
import { watchTools } from './watch/watch-tools.js'

const FIELD_TEXT = Object.freeze({
  read: Object.freeze({ taskIds: OWN_PROJECT_TEXT.taskIds, project: OWN_PROJECT_TEXT.project }),
  add: Object.freeze({ project: OWN_PROJECT_TEXT.addProject, tasks: OWN_PROJECT_TEXT.tasks }),
  update: Object.freeze({
    id: OWN_PROJECT_TEXT.id, title: OWN_PROJECT_TEXT.title, note: OWN_PROJECT_TEXT.note, status: OWN_PROJECT_TEXT.status,
    expectedVersion: OWN_PROJECT_TEXT.expectedVersion, block: OWN_PROJECT_TEXT.block, review: OWN_PROJECT_TEXT.review,
    watch: OWN_PROJECT_TEXT.watch, project_id: OWN_PROJECT_TEXT.project_id, procedure: OWN_PROJECT_TEXT.procedure,
  }),
  append: Object.freeze({ id: OWN_PROJECT_TEXT.id, text: OWN_PROJECT_TEXT.text, expectedVersion: OWN_PROJECT_TEXT.expectedVersion }),
  attach: Object.freeze({
    taskId: OWN_PROJECT_TEXT.taskId, sessionId: OWN_PROJECT_TEXT.sessionId, target: OWN_PROJECT_TEXT.target,
    expectedVersion: OWN_PROJECT_TEXT.expectedVersion, stepId: OWN_PROJECT_TEXT.stepId,
  }),
  detach: Object.freeze({ taskId: OWN_PROJECT_TEXT.taskId, bindingId: OWN_PROJECT_TEXT.bindingId }),
  task: Object.freeze({
    action: OWN_PROJECT_TEXT.taskAction, taskId: OWN_PROJECT_TEXT.taskId, text: OWN_PROJECT_TEXT.taskText,
    requestId: OWN_PROJECT_TEXT.requestId, reason: OWN_PROJECT_TEXT.escalateReason, ownerQuestion: OWN_PROJECT_TEXT.ownerQuestion,
  }),
  procedure: Object.freeze({
    action: OWN_PROJECT_TEXT.procedureAction, name: OWN_PROJECT_TEXT.procedureName, project_id: OWN_PROJECT_TEXT.procedureScope,
    project: OWN_PROJECT_TEXT.procedureProject, id: OWN_PROJECT_TEXT.procedureId, expectedVersion: OWN_PROJECT_TEXT.expectedVersion,
    stages: OWN_PROJECT_TEXT.stages,
  }),
  step: Object.freeze({
    taskId: OWN_PROJECT_TEXT.taskId, stepId: OWN_PROJECT_TEXT.stepId, action: OWN_PROJECT_TEXT.stepAction,
    expectedVersion: OWN_PROJECT_TEXT.expectedVersion, review: OWN_PROJECT_TEXT.stepReview, stages: OWN_PROJECT_TEXT.stages,
    block: OWN_PROJECT_TEXT.block, note: OWN_PROJECT_TEXT.stepNote,
  }),
})

const OPERATION = Object.freeze({
  read: Object.freeze({ tool: TOOL.read, run: (service, args, _exec, scope) => service.read(args, scope) }),
  add: Object.freeze({
    tool: TOOL.add,
    run: async (service, args, exec, scope, ownerWords) => service.add(args, await ownerWords(exec), { scope, requestId: hostRequestId(exec) }),
  }),
  update: Object.freeze({ tool: TOOL.update, run: (service, args, exec, scope) => service.update(args, exec, scope) }),
  append: Object.freeze({ tool: TOOL.append, run: (service, args, _exec, scope) => service.append(args, scope) }),
  attach: Object.freeze({ tool: TOOL.attach, run: (service, args, _exec, scope) => service.attach(args, scope) }),
  detach: Object.freeze({ tool: TOOL.detach, run: (service, args, _exec, scope) => service.detach(args, scope) }),
  task: Object.freeze({ tool: TOOL.task, run: (service, args, _exec, scope) => service.manageTask(args, scope) }),
  procedure: Object.freeze({ tool: TOOL.procedure, run: (service, args, _exec, scope) => service.procedure(args, scope) }),
  step: Object.freeze({ tool: TOOL.step, run: (service, args, _exec, scope) => service.step(args, undefined, undefined, scope) }),
})

/**
 * The trusted scope of one role setup: main is pinned to Default Project (never a stored session id), and a
 * Project session uses the projectId core initialised it with. Anything else mounts nothing (fail closed).
 */
export function projectScopeOf(identity) {
  if (identity?.role === HOST.role.main) return Object.freeze({ role: HOST.role.main, projectId: PROJECT.defaultId })
  if (identity?.role === HOST.role.project && typeof identity.projectId === 'string' && identity.projectId.trim() !== ''
    && identity.projectId !== PROJECT.defaultId) return Object.freeze({ role: HOST.role.project, projectId: identity.projectId })
  return undefined
}

/**
 * Tool definitions for one setup. `ownerWords(exec)` is fishball-core's host snapshot for main/Project adds.
 * Every execute first proves the calling Agent and filters arguments to declared fields; the service then
 * enforces project/task membership inside the write with the trusted `scope`.
 */
export function projectEntries({ service, agent, identity, ownerWords = () => [], taskSessions = false }) {
  const scope = projectScopeOf(identity)
  if (scope === undefined) return []
  const text = ownProjectText(taskSessions)
  const DESCRIPTION = Object.freeze({
    read: text.read, add: text.add, update: text.update, append: text.append,
    attach: text.attach, detach: text.detach, task: text.taskTool, procedure: text.procedureTool, step: text.stepTool,
  })
  const callerRefusal = scope.role === HOST.role.main ? CODE.notManager : CODE.projectNotOwned
  const keys = scope.role === HOST.role.main
    ? ['add', 'update', 'append', 'task', 'attach', 'detach', 'procedure', 'step']
    : ['read', 'add', 'update', 'append', 'task', 'attach', 'detach', 'procedure', 'step']
  const tools = keys.map((key) => {
    const operation = OPERATION[key]
    const fields = FIELD_TEXT[key]
    const declared = Object.keys(fields)
    return boardTool(operation.tool, DESCRIPTION[key], fieldsOf(fields), async (args, exec) => {
      if (exec?.agent !== agent) throw refusal(callerRefusal)
      const extra = extraKey(args, declared)
      if (extra !== undefined) throw refusal(CODE.invalidInput, extra)
      const passed = Object.fromEntries(declared.filter((name) => Object.hasOwn(args, name)).map((name) => [name, args[name]]))
      return operation.run(service, passed, exec, scope, ownerWords)
    })
  })
  // The self-drawn icon (docs/project-icon.md): any other caller is forbidden, the tool's own code, before any check.
  tools.push(boardTool(TOOL.setProjectIcon, SET_ICON_TEXT.description, fieldsOf(SET_ICON_TEXT.fields), async (args, exec) => {
    if (exec?.agent !== agent) throw refusal(CODE.iconForbidden)
    return service.setDrawnProjectIcon(args, scope, agent.session?.id)
  }))
  const watchManagerTools = watchTools({ service, agent, identity, scope })
  if (scope.role !== HOST.role.project) return [...tools, ...watchManagerTools]
  // A Project session creates child Projects only (PROJECT_CREATE_TOOL), under its own Project or Default, through main's
  // create path with the host call id, so a repeated call replays the committed Project instead of minting a second one.
  const createDeclared = Object.keys(PROJECT_CREATE_TOOL.fields)
  tools.push(boardTool(TOOL.project, PROJECT_CREATE_TOOL.description, fieldsOf(PROJECT_CREATE_TOOL.fields), async (args, exec) => {
    if (exec?.agent !== agent) throw refusal(callerRefusal)
    if (args.action !== PROJECT.action.create) throw refusal(CODE.projectNotAllowed, 'action')
    const extra = extraKey(args, createDeclared)
    if (extra !== undefined) throw refusal(CODE.invalidInput, extra)
    return service.project(args, {
      ownerWords: await ownerWords(exec), requestId: hostRequestId(exec), parents: [scope.projectId, PROJECT.defaultId],
    })
  }))
  // Forbidden tools stay visible only as explicit refusals: the Project role has no other Project lifecycle or watch-hook authority.
  return [...tools, ...watchManagerTools, ...PROJECT_REFUSED_TOOLS.map((tool) => boardTool(tool.name, tool.description, fieldsOf(tool.fields), async (_args, exec) => {
    if (exec?.agent !== agent) throw refusal(callerRefusal)
    throw refusal(CODE.projectNotAllowed)
  }))]
}