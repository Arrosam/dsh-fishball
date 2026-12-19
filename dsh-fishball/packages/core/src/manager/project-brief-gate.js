/**
 * The Project brief gate (PS1): the same exact-credential, once-only gate as a task's, keyed by
 * projectId. A Project session's brief is its first ordinary input; nothing may be handed to that
 * session before the credential is admitted, and an existing but non-exact credential fails closed
 * in project-handoff.js rather than being replaced by a second brief.
 */
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { PROJECT_BRIEF } from '../../contracts/constants.js'
import {
  briefAdmittedInRole, briefCredentialInRole, briefEventMatches, briefRoleOf, createRoleBriefGate,
} from './task-brief-gate.js'

export const PROJECT_BRIEF_GATE = Object.freeze({
  text: Object.freeze({
    admittedFailed: 'a project brief admission could not be settled on the board (%s)',
  }),
})

const PROJECT_BRIEF_ROLE = briefRoleOf({
  sourceKind: PROJECT_BRIEF.sourceKind,
  ownerField: 'projectId',
  messageIdPrefix: PROJECT_BRIEF.messageIdPrefix,
})

/** The one Project brief message identity and shape: id by Project, Fishball's project-brief source, exact blocks. */
export function projectBriefMessage({ projectId, messageId, brief }) {
  return freezeMessage({ id: messageId, role: 'user', content: brief, source: { kind: PROJECT_BRIEF.sourceKind, projectId } })
}

/** Whether a persisted Session event is exactly this Project brief's admission credential. */
export function projectBriefEventIs(record, event) {
  return briefEventMatches(PROJECT_BRIEF_ROLE, record, event)
}

/** Whether any event in `events` proves this Project brief has been admitted into the Session's formal history. */
export function projectBriefAdmittedIn(events, record) {
  return briefAdmittedInRole(PROJECT_BRIEF_ROLE, events, record)
}

/** Whether a persisted event carries this Project brief's credential (id, source), without its content snapshot. */
export function projectBriefCredentialIn(events, projectId) {
  return briefCredentialInRole(PROJECT_BRIEF_ROLE, events, projectId)
}

// The unprefixed names mirror task-brief-gate's exports for callers that import one role's module.
export { projectBriefEventIs as briefEventIs, projectBriefAdmittedIn as briefAdmittedIn, projectBriefCredentialIn as briefCredentialIn }

/**
 * @param {object} [options]
 * @param {(record: object, agent: object) => void} [options.onAdmitted]
 * @param {{warn: Function}} [options.logger]
 */
export function createProjectBriefGate({ onAdmitted = () => {}, logger } = {}) {
  return createRoleBriefGate({
    sourceKind: PROJECT_BRIEF.sourceKind,
    ownerField: 'projectId',
    messageIdPrefix: PROJECT_BRIEF.messageIdPrefix,
    messageOf: projectBriefMessage,
    admittedFailed: PROJECT_BRIEF_GATE.text.admittedFailed,
  }, { onAdmitted, logger })
}
