/**
 * The task role's board entries (DESIGN §41.1, split task B01): what a task Session may do on the board, and the
 * one guard every such entry passes. Main keeps the whole management surface (tools.js, mounted only on the main
 * identity); a task gets only the operations listed in TASK_OPERATIONS, never Project or whole-board writes, any
 * attach or detach, or an owner decision (approve, send back, drop, reopen: the owner's routes alone).
 *
 * The guard runs inside each entry's own `execute`, so a model step, `ctx.tools.execute` and a direct call of the
 * definition all pass it, and it runs before the operation's work starts: a refused call reaches no close, managed
 * session query, board write or wake, so nothing has to be undone afterwards. Core's guarded registration (S02,
 * `taskTools.register`) first proves the call's `taskId` is the calling Session's persisted binding; this guard then
 * re-checks the caller against the setup it was registered for and narrows the arguments the operation receives.
 */
import { HOST } from './constants/host.js'
import { CLOSED_STATUSES } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { extraKey, refusal } from './input.js'
import { boardTool, fieldsOf } from './tools.js'

/**
 * The task role's operations: `{name, description, fields: {[field]: description}, run(service, args)}`. Empty in
 * B01 (the owner, 2026-12-18): each own operation (reading its card, blocking itself, submitting for review, arming
 * its watch, appending to its note) is added by its own split task, with that task's rules and negative checks.
 */
export const TASK_OPERATIONS = Object.freeze([])

const TASK_ENTRY = Object.freeze({
  /**
   * Fields an operation may not declare: the task id is the guard's (core declares it, this guard pins it), and
   * `id` is how the main tools select any card, so an entry taking it could be pointed at another task.
   */
  reserved: Object.freeze([HOST.taskIdArgument, 'id']),
  /** Argument values only the owner (done: approving a review) or main and the owner (dropped) may set. */
  ownerOnly: Object.freeze({ status: CLOSED_STATUSES }),
  reservedField: 'fishball-taskboard taskEntries: an operation may not declare a taskId or id field',
})

/**
 * The task role's tool definitions for one task Session's setup (index.js, `manager.registerTaskSetup`).
 * @param {{service: object, agent: object, identity: {taskId: string}}} setup - the board service, and the Agent and
 *   identity core's task setup received.
 * @param {ReadonlyArray<object>} [operations] - the operations to expose (TASK_OPERATIONS).
 * @returns {object[]} one DSH ToolDefinition per operation. Its `execute` answers, without calling `run`:
 *   `task-not-owned` for another Agent than `agent` or a `taskId` that is not exactly `identity.taskId`;
 *   `invalid-input` naming the first argument that is neither `taskId` nor a declared field; `SELF_CLOSE_NOT_ALLOWED`
 *   for a `status` of done or dropped. Otherwise it calls `run` once with `{taskId: identity.taskId}` and the
 *   declared fields passed, and answers its value (a refusal it throws is answered as the refusal value).
 * @throws {TypeError} for an operation declaring a `taskId` or `id` field, before any definition is made.
 */
export function taskEntries({ service, agent, identity }, operations = TASK_OPERATIONS) {
  if (operations.some(({ fields }) => TASK_ENTRY.reserved.some((name) => Object.hasOwn(fields, name)))) throw new TypeError(TASK_ENTRY.reservedField)
  return operations.map(({ name, description, fields, run }) => {
    const declared = Object.keys(fields)
    /** The arguments the operation may see, or a thrown refusal. */
    function admitted(args, exec) {
      if (exec?.agent !== agent || args[HOST.taskIdArgument] !== identity.taskId) throw refusal(CODE.taskNotOwned)
      const extra = extraKey(args, [HOST.taskIdArgument, ...declared])
      if (extra !== undefined) throw refusal(CODE.invalidInput, extra)
      for (const [field, values] of Object.entries(TASK_ENTRY.ownerOnly)) {
        if (values.includes(args[field])) throw refusal(CODE.selfCloseNotAllowed, field)
      }
      const passed = declared.filter((field) => Object.hasOwn(args, field)).map((field) => [field, args[field]])
      return { [HOST.taskIdArgument]: identity.taskId, ...Object.fromEntries(passed) }
    }
    return boardTool(name, description, fieldsOf(fields), async (args, exec) => run(service, admitted(args, exec)))
  })
}
