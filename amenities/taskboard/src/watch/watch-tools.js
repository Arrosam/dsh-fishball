/**
 * Owner-intent manager tools for scheduled Watches: pause, resume and explicit legacy conversion.
 * Mounted for main (Default-pinned) and Project managers through project-entries.js, never for
 * task Sessions. Every execute checks the setup's Agent and filters arguments to declared fields.
 */
import { NO_WATCH_SOURCE } from '../constants/watch-sources.js'
import { CODE } from '../constants/transitions.js'
import { WATCH_TOOL } from './constants.js'
import { extraKey, refusal } from '../input.js'
import { boardTool, fieldsOf } from '../tools.js'

export const WATCH_TOOL_TEXT = Object.freeze({
  pause: 'Pause a scheduled watching task: the Host schedule stops future deliveries (active:false) and the Watch lifecycle becomes paused (owner). Only an owning manager (main for Default Project, the Project session for its own Project) may pause; legacy watches keep Drop/Reopen. Refusals: watch-not-scheduled, task-closed, watch-state-conflict, schedule_not_found, schedule_conflict.',
  resume: 'Resume a paused scheduled watching task: the Host schedule becomes active again at its next future occurrence and the Watch lifecycle becomes active. Refused if a stop condition is already met (reply received, linked task closed, stop date passed) or the task is dropped. A dropped/reopened Watch stays paused until this explicit Resume; legacy watches keep legacy reopen semantics.',
  convert: NO_WATCH_SOURCE.rule + ' With a source: explicitly convert an existing legacy watching task to a scheduled schema:2 Watch. Requires the complete v2 definition {schema:2, schedule, waitFor, lookIn, replyCriteria, stop}; a legacy arm is never reinterpreted or accepted as v2. On success the legacy arm and its old hook/fired notice are withdrawn, the note and task identity are kept, and a new Host schedule is created; a failure leaves the legacy watch untouched.',
  id: 'The watching task id (t_…).',
  expectedVersion: 'Optional: the task version you read; a changed task is refused stale.',
  watch: 'Required for convert: the complete Watch v2 input {schema:2, schedule:{frequency:{everyMinutes}, window:{start,end}, timeZone}, waitFor, lookIn:{sources,guidance?}, replyCriteria, stop:{whenReplyReceived?, whenTaskClosed?, notAfter?:{date}}}.',
})

const WATCH_OPERATIONS = Object.freeze({
  pause: Object.freeze({ tool: WATCH_TOOL.pause, fields: Object.freeze({ id: WATCH_TOOL_TEXT.id, expectedVersion: WATCH_TOOL_TEXT.expectedVersion }), run: (service, args, _exec, scope) => service.watchPause(args, scope) }),
  resume: Object.freeze({ tool: WATCH_TOOL.resume, fields: Object.freeze({ id: WATCH_TOOL_TEXT.id, expectedVersion: WATCH_TOOL_TEXT.expectedVersion }), run: (service, args, _exec, scope) => service.watchResume(args, scope) }),
  convert: Object.freeze({
    tool: WATCH_TOOL.convert,
    fields: Object.freeze({ id: WATCH_TOOL_TEXT.id, watch: WATCH_TOOL_TEXT.watch, expectedVersion: WATCH_TOOL_TEXT.expectedVersion }),
    run: (service, args, _exec, scope) => service.watchConvert(args, scope),
  }),
})

/** Tool definitions for one manager setup; `scope` is the trusted project scope. */
export function watchTools({ service, agent, identity, scope }) {
  if (scope === undefined) return []
  const callerRefusal = identity?.role === 'main' ? CODE.notManager : CODE.projectNotOwned
  return Object.entries(WATCH_OPERATIONS).map(([key, operation]) => {
    const declared = Object.keys(operation.fields)
    return boardTool(operation.tool, WATCH_TOOL_TEXT[key], fieldsOf(operation.fields), async (args, exec) => {
      if (exec?.agent !== agent) throw refusal(callerRefusal)
      const extra = extraKey(args, declared)
      if (extra !== undefined) throw refusal(CODE.invalidInput, extra)
      const passed = Object.fromEntries(declared.filter((name) => Object.hasOwn(args, name)).map((name) => [name, args[name]]))
      return operation.run(service, passed, exec, scope)
    })
  })
}

export const createWatchTools = watchTools
