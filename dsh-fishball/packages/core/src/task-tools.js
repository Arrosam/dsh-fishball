/**
 * The task role's guarded tools (DESIGN §41.1, split task S02): every Fishball tool a task session calls must
 * carry the id of the task that session is bound to, and a missing or foreign id is refused before the tool's
 * own work starts.
 *
 * The guard sits inside the registered definition's `execute`, so every way DSH runs it passes it: a model's
 * tool step, `ctx.tools.execute`, or a direct call of the definition. Hiding a tool from a declaration alone
 * would not stop a direct execution, and a policy outside the definition could be left out of one registry
 * path; a wrapped `execute` cannot. The declaration shows the requirement too: `taskId` is a required
 * parameter, so the model is asked for it rather than learning it from refusals.
 *
 * Identity is the calling Agent DSH sets on the execution (`exec.agent.id`, the ordinary task session's id),
 * never an argument. The binding is the task board's persisted pair (T03), read through the one port core
 * holds (`fishballInstance.taskPort`, `taskIdForSession`) on every call, because the board registers and
 * withdraws it at any time. The id is compared exactly: nothing is trimmed and nothing is filled in.
 */
import { TASK_TOOL } from '../contracts/constants.js'
import { ToolRefusal } from './refusal.js'
import { withRequired } from './tool-schema.js'

/** Model-facing texts. */
const TEXT = Object.freeze({
  argument: 'Your own task id: the task this session is bound to. Required on every call; another task\'s id is refused.',
  taskIdRequired: 'taskId is required: pass the id of the task this session is bound to. Nothing was done.',
  notOwned: 'taskId does not name the task this session is bound to, or that binding cannot be read now. Nothing was done.',
  definition: 'fishball-core taskTools: a tool definition with an execute function and a parameters object is required',
})

const ARGUMENT = Object.freeze({ [TASK_TOOL.argument]: Object.freeze({ type: 'string', description: TEXT.argument }) })

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** A refused task call (`code`: one of TASK_TOOL.refusal), thrown before the tool's own work (refusal.js). */
export class TaskToolRefusal extends ToolRefusal {}

/**
 * @param {{port(): {taskIdForSession(sessionId: string): string | null} | undefined}} options
 *   `port`: the task board's port held now (main/index.js `taskPortHolder`), read on every call.
 * @returns {Readonly<{register(tools: {register(definition: object): () => void}, definition: object): () => void, taskOf(sessionId: string): string | null}>}
 *   `register`: `tools.register` of a guarded copy of the DSH ToolDefinition, returning its disposer. The copy has
 *   `taskId` required in its parameters, and its `execute` refuses (TaskToolRefusal) before the original runs, which
 *   is then called once with the same arguments and execution and whose result is returned unchanged. Throws a
 *   TypeError, registering nothing, for a definition without an `execute` function or a `parameters` object.
 *   `taskOf`: the task a session is bound to now, read the same way as the guard reads it (null when unknown), for
 *   owners that must re-check a binding after the guard (question cards, C01).
 */
export function createTaskTools({ port }) {
  /** The task `sessionId` is bound to now, or null: no session id, no port, or a lookup that failed proves nothing. */
  function taskOf(sessionId) {
    if (typeof sessionId !== 'string') return null
    try { return port()?.taskIdForSession(sessionId) ?? null } catch { return null }
  }
  /** The task the calling session (the Agent DSH set on the execution) is bound to, or null. */
  const boundTask = (exec) => taskOf(exec?.agent?.id)

  function verify(args, exec) {
    // Only an own data property counts. DSH hands a model's call a frozen snapshot, but in-process code calling the
    // definition directly could pass a getter (one value for this check, another for the handler) or an inherited id.
    const own = args === null || typeof args !== 'object' ? undefined : Object.getOwnPropertyDescriptor(args, TASK_TOOL.argument)
    const taskId = own?.value
    if (typeof taskId !== 'string' || taskId.trim() === '') throw new TaskToolRefusal(TASK_TOOL.refusal.taskIdRequired, TEXT.taskIdRequired)
    if (boundTask(exec) !== taskId) throw new TaskToolRefusal(TASK_TOOL.refusal.notOwned, TEXT.notOwned)
  }

  function guard(definition) {
    // DSH requires parameters; without an object here the copy would declare a schema with no object type.
    if (typeof definition?.execute !== 'function' || !isObject(definition.parameters)) throw new TypeError(TEXT.definition)
    const { execute } = definition
    return {
      ...definition,
      parameters: withRequired(definition.parameters, ARGUMENT, [TASK_TOOL.argument]),
      // DSH's ToolDefinition.execute takes exactly (args, exec); nothing else is forwarded.
      async execute(args, exec) {
        verify(args, exec)
        return execute.call(definition, args, exec)
      },
    }
  }

  return Object.freeze({ register: (tools, definition) => tools.register(guard(definition)), taskOf })
}
