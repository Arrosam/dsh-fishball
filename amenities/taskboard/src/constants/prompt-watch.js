/** A watch (prompt-watch.js, docs/design/simple-watch): a prompt and a countdown on one task. */
import { TOOL } from './host.js'

const quoted = (value) => JSON.stringify(value)
const DAY_MINUTES = 1440

/** Whom a check wakes: the task's own Session, or the session of the Project the task is in (main for Default). */
export const WATCH_TARGET = Object.freeze({ task: 'task', project: 'project' })
/** What a manager or the owner does to a watch besides setting it; `found` is only the woken session's. */
export const WATCH_ACTION = Object.freeze({ pause: 'pause', resume: 'resume', found: 'found' })
/** Why the session a watch wakes cannot be woken now; the countdown's end then waits, and the card says so. */
export const WATCH_HOLD = Object.freeze({
  boardPaused: 'board-paused', stopped: 'stopped', startFailed: 'start-failed', notStarted: 'not-started', archived: 'archived', deleted: 'deleted',
})

export const PROMPT_WATCH = Object.freeze({
  fields: Object.freeze(['prompt', 'everyMinutes', 'target']),
  promptChars: Object.freeze({ min: 1, max: 4000 }),
  /** The owner set no lower or upper limit beyond whole minutes (2026-12-24). */
  minMinutes: 1, defaultMinutes: 60, minuteMs: 60_000,
  /** One check's queue key: the arm, then the deadline it stands for. */
  notice: (armId, dueAt) => ['check', armId, dueAt].join(':'),
  /** The most checks of one watch in a day, each one model turn; a fraction for an interval over a day. */
  turnsPerDay: (everyMinutes) => (everyMinutes > DAY_MINUTES ? Number((DAY_MINUTES / everyMinutes).toFixed(2)) : Math.ceil(DAY_MINUTES / everyMinutes)),
  /** The check as the woken session reads it, also its first brief when the check starts that session. */
  check: ({ id, title }, { id: armId, prompt, everyMinutes, target }) => [
    `Watch check for task ${id} ${quoted(title)}, every ${everyMinutes} minute${everyMinutes === 1 ? '' : 's'}. The prompt of this watch:`,
    prompt,
    `Do this check now. When what it waits for has happened, act as the prompt says, then call ${target === WATCH_TARGET.project ? `${TOOL.watch} {id: ${quoted(id)}` : `${TOOL.watchOwn} {taskId: ${quoted(id)}`}, action: "${WATCH_ACTION.found}", armId: ${quoted(armId)}, text: what you found}: it stops the watch and releases what waits for it. When there is nothing new, end the turn at once: no message, no report, no note. The next check comes by itself.`,
  ].join('\n\n'),
  hint: Object.freeze({
    state: 'The watch changed meanwhile, or it is not in a state this fits: only a running watch can be paused or found, only a paused or found one resumed. Read the card again.',
    legacy: 'This is an old watch, which stays as it is. Create a new watch with a prompt and an interval, change what waits for the old one, then drop it.',
    remove: 'A watching task is its watch: pause it, or drop the task.',
    inactive: 'That is an old scheduled watch, which checks nothing any more. Wait for a new watch instead.',
  }),
  /** Prompts and tool descriptions of the managers. */
  rule: `A watch is a prompt and an interval in whole minutes (1 or more, 60 when omitted): each time the countdown ends, the prompt wakes one session, and the countdown starts again. A session that is busy then skips that round. Every check is one model turn, also when nothing is new (every 60 minutes: up to 24 a day; every minute: up to 1,440), so choose the longest interval that still serves the owner. Write into the prompt what to check, how, and what to do and whom to tell when it has happened.`,
})
