/**
 * Formats a verified new Watch reply as one durable manager report and enqueues it through the
 * board's manager-lane semantics: Default Project resolves to main at call time; a non-Default
 * Project goes to that Project's session via core's enqueueForProject, never falling back to main.
 */
import { FACT_RECIPIENT } from '../constants/scheduling.js'
import { PROJECT } from '../constants/projects.js'
import { CODE } from '../constants/transitions.js'
import { refusal } from '../input.js'
import { boardEvent } from '../board-context.js'

export const WATCH_NOTIFICATION = Object.freeze({
  kind: 'watchReport',
  heading: (task) => `Task board: Watch reply found for task ${task.id} ${JSON.stringify(task.title)}.`,
  field: (label, value) => `${label}: ${value}`,
  stopped: (reason) => `Watch status: stopped (${reason}).`,
  active: 'Watch status: active (the stop conditions are not met yet; the Watch continues).',
  instruction: 'Post this report to the owner with message_user as your single action. Do not rerun the search or edit the Watch.',
  fallbackProject: 'Project',
})

/** Build the human-readable manager report for one found reply. */
export function buildReplyReport({ task, watch, reply, projectPath, stopReason } = {}) {
  const lines = [
    WATCH_NOTIFICATION.heading(task),
    WATCH_NOTIFICATION.field(WATCH_NOTIFICATION.fallbackProject, projectPath ?? task.project_id ?? PROJECT.defaultId),
    WATCH_NOTIFICATION.field('Reply source', reply.source),
    WATCH_NOTIFICATION.field('Conversation', reply.conversation),
    WATCH_NOTIFICATION.field('Sender', reply.sender),
    ...(reply.receivedAt ? [WATCH_NOTIFICATION.field('Received', reply.receivedAt)] : []),
    WATCH_NOTIFICATION.field('Excerpt', JSON.stringify(reply.excerpt)),
    WATCH_NOTIFICATION.field('Evidence', reply.evidence),
    stopReason ? WATCH_NOTIFICATION.stopped(stopReason) : WATCH_NOTIFICATION.active,
    WATCH_NOTIFICATION.instruction,
  ]
  void watch
  return lines.join('\n')
}

/** Build the board-fact notice for a report; noticeId is the stable reportId. */
export function buildReportNotice({ task, reportId, text }) {
  return {
    noticeId: reportId,
    taskIds: [task.id],
    text,
    wake: true,
    recipient: FACT_RECIPIENT.project,
    projectId: task.project_id,
    reportId,
  }
}

/** Build the board event shape (same as existing board facts) that carries the report. */
export function buildReportEvent({ task, reportId, text }) {
  return boardEvent(buildReportNotice({ task, reportId, text }))
}

/**
 * Deliver one report event on its owning manager lane. A rejected promise is a retryable failure
 * kept in watch.pending.notification; core dedupes on the event key (the reportId) when retried.
 */
export async function enqueueManagerReport({ task, event, enqueueForProject, manager }) {
  let result
  if (typeof enqueueForProject === 'function') {
    result = await enqueueForProject(task.project_id, [event], task.id)
  } else if (task.project_id === PROJECT.defaultId) {
    const enqueueWake = manager?.enqueueWake
    if (typeof enqueueWake !== 'function') throw refusal(CODE.unavailable)
    result = await enqueueWake(event)
  } else {
    throw refusal(CODE.unavailable)
  }
  if (result !== null && typeof result === 'object' && result.ok === false) {
    throw refusal(typeof result.code === 'string' && result.code !== '' ? result.code : CODE.unavailable)
  }
  return result
}
