/**
 * CORE `fishballInstance.taskTools.register` (S02, contracts/index.d.ts `taskTools`; constants.js `TASK_TOOL`), restated
 * from its published contract so the fake core and the B01 rows guard a task tool as real core does, without sharing
 * core's code: the registered copy declares `taskId` as a required string, and its execute throws a `TaskToolRefusal`
 * (code `task-id-required` or `task-not-owned`) before the original execute runs unless `args.taskId`, an own data
 * property, is exactly the task the calling Agent's session is bound to (the board port's taskIdForSession).
 */
export const TASK_TOOL = Object.freeze({
  argument: 'taskId', type: 'string', errorName: 'TaskToolRefusal',
  refusal: Object.freeze({ required: 'task-id-required', notOwned: 'task-not-owned' }),
})

const refuse = (code) => { throw Object.assign(new Error(code), { name: TASK_TOOL.errorName, code }) }
/** The own data property `taskId` (a getter or an inherited one reads as absent). */
function ownTaskId(args) {
  const own = args !== null && typeof args === 'object' ? Object.getOwnPropertyDescriptor(args, TASK_TOOL.argument) : undefined
  return own && Object.hasOwn(own, 'value') ? own.value : undefined
}

/**
 * The guarded copy of `definition`; `boundTaskOf(sessionId)` answers the board's binding of a session (null: none).
 * A definition without an execute function or a parameters object is a TypeError, as core's register.
 */
export function guardTaskTool(definition, boundTaskOf) {
  if (typeof definition?.execute !== 'function' || definition.parameters === null || typeof definition.parameters !== 'object') throw new TypeError('fbtest task tool: execute and parameters are required')
  const { properties = {}, required = [] } = definition.parameters
  return {
    ...definition,
    parameters: { ...definition.parameters, properties: { ...properties, [TASK_TOOL.argument]: { type: TASK_TOOL.type } }, required: [...new Set([...required, TASK_TOOL.argument])] },
    async execute(args, exec) {
      const taskId = ownTaskId(args)
      if (typeof taskId !== 'string' || taskId.trim() === '') refuse(TASK_TOOL.refusal.required)
      const agentId = exec?.agent?.id
      if (typeof agentId !== 'string' || boundTaskOf(agentId) !== taskId) refuse(TASK_TOOL.refusal.notOwned)
      return definition.execute(args, exec)
    },
  }
}
