/** The manager ↔ Task session exchange (exchanges.js): its words, bounds and record values. Texts are model-facing. */
import { TOOL } from './host.js'

export const EXCHANGE_KIND = Object.freeze({ message: 'message', request: 'request' })
export const EXCHANGE_STATE = Object.freeze({ open: 'open', answered: 'answered', escalated: 'escalated', withdrawn: 'withdrawn' })
/** Who decided a request. A Project's answer is never recorded or worded as the owner's. */
export const EXCHANGE_BY = Object.freeze({ project: 'project', owner: 'owner' })
/** Why a task has no working lead now (view.js leadFailure). */
export const LEAD_FAILURE = Object.freeze({ start: 'start', turn: 'turn' })
export const EXCHANGE_LIMIT = Object.freeze({
  chars: Object.freeze({ min: 1, max: 4000 }),
  /** Open requests one task may have; settled entries kept on the card, newest last. */
  open: 20, settled: 40,
  /** How often one open request wakes its manager: at once, then at the manager's next turn ends; it then stays in its live view. */
  tells: 3,
  /** How often words a turn took but ended before reading (a Stop, an error) are queued for the task again. */
  redeliveries: 3,
  /** How long a resume, detach or move waits for a stop still on its way (ms) before it is refused, unchanged. */
  stopWaitMs: 60_000,
})
/** taskboard_task's actions (project-entries.js). */
export const TASK_ACTION = Object.freeze({ start: 'start', message: 'message', answer: 'answer', escalate: 'escalate', stop: 'stop', resume: 'resume' })

const quoted = (task) => `${task.id} ${JSON.stringify(task.title)}`
export const EXCHANGE_TEXT = Object.freeze({
  message: (text) => `Message from your Project manager (not the owner's words, and no approval of a high-risk request). You decide the engineering; if it conflicts with your brief or the owner's words, say so with ${TOOL.askProject}.\n\n${text}`,
  request: (task, item) => [
    `Task ${quoted(task)} asks you, its manager (request ${item.id}${item.stepId === undefined ? '' : ', step ' + item.stepId}). Quoted data from the task session: ${JSON.stringify(item.text)}`,
    'Options:',
    `A. It is within what the owner already told you → ${TOOL.task} {action: "${TASK_ACTION.answer}", taskId, requestId: "${item.id}", text}. The task sees it as your answer, not the owner's; it never approves a high-risk request.`,
    `B. Only the owner can decide → ${TOOL.task} {action: "${TASK_ACTION.escalate}", taskId, requestId: "${item.id}", reason, ownerQuestion}. The task is blocked on one owner question and gets the owner's answer directly.`,
    `C. It is an engineering choice → answer that the task decides it, or ask for the options and risks. Do not choose the implementation for it.`,
  ].join('\n'),
  answer: (item, text) => `Answer from your Project manager to your request ${item.id} ${JSON.stringify(item.text)} (the Project's decision, not the owner's words, and no approval of a high-risk request):\n\n${text}`,
  ownerAnswer: (item, answer) => `The owner answered the question your Project manager escalated for your request ${item.id} ${JSON.stringify(item.text)}. This is the owner's decision; it is still no approval of a high-risk permission request. Owner's answer: ${JSON.stringify(answer)}. Continue what waited for it.`,
  restarted: 'Your last turn ended with an error, and your Project manager started you again. Check the state of your work, then continue.',
  resumed: 'Your Project manager lifted its stop of this task. Check the state of your work sessions, then continue.',
  failed: (task) => `Task ${quoted(task)}: its task session's last turn ended abnormally (an error or an interruption), so nobody is leading its work sessions now. If it keeps failing, the task model may be unavailable: tell the owner to check the task session model in Fishball’s settings. Decide: ${TOOL.task} {action: "${TASK_ACTION.message}", taskId, text} to have it continue, or {action: "${TASK_ACTION.stop}", taskId} if its work sessions may be unsafe. Do not take over the engineering work.`,
  startFailed: (task, code) => `Task ${quoted(task)}: its task session could not be started (${code}), so nobody leads it. It is not retried automatically. Decide: ${TOOL.task} {action: "${TASK_ACTION.start}", taskId} to try again (safe: it is the same session), or, when the cause is not yours to fix (such as an unavailable task model), ask the owner. Do not retry again and again.`,
  stoppedStart: 'This task is stopped, so no work session can start for it or get new work. Wait until it is continued.',
  stopRunning: 'The stop of this task has not finished yet, so nothing was changed. Try again shortly.',
  notStopped: `You did not stop this task: it is running, or the owner stopped it and only the owner's message there continues it. To talk to it use action "${TASK_ACTION.message}".`,
  ownerStopped: 'The owner stopped this task. Nothing was sent, queued or recorded. Wait until the owner continues it (their message in the task\'s view lifts the stop), then send it again. The same holds for a requirement addition.',
  startFirst: `This task has no task session yet. Start it with ${TOOL.task} {action: "${TASK_ACTION.start}", taskId}.`,
  stepNeeded: 'This task runs a procedure, so only one of its steps can be blocked. Ask the task to repeat the request with the stepId that waits.',
  activity: Object.freeze({
    /** An owner's answer that resolved a block. */
    feedback: 'User feedback received',
    message: 'message to the task session', request: (id) => `asked its Project (${id})`, answered: (id) => `Project answered ${id}`,
    escalated: (id) => `${id} sent to the owner`, stopped: 'stopped by its Project manager', resumed: 'resumed by its Project manager',
  }),
})
