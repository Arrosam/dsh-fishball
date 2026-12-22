// TBUI Project UI requirements data (docs/design/project-session §2.1, §6, §7, §9; the lead's TBUI requirements).
// Test data and contract labels/routes only; no client implementation is read.
export const TBUI = Object.freeze({
  defaultId: 'p_default',
  defaultName: 'Default Project',
  icons: Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  defaultIcon: 'folder',
  state: Object.freeze({
    starting: 'Starting', active: 'Active', startFailed: 'Start failed', running: 'Running', idle: 'Idle',
    archived: 'Archived', unavailable: 'Unavailable',
  }),
  stateWords: Object.freeze(['Starting', 'Active', 'Start failed', 'Running', 'Idle', 'Archived', 'Unavailable']),
  label: Object.freeze({
    openSession: 'Open Project session', removedChangeIcon: 'Change icon', archive: 'Archive project',
    unarchive: 'Unarchive project', retryStart: 'Retry start', startWithBrief: 'Start with brief',
    retry: 'Retry', cancel: 'Cancel',
  }),
  brief: Object.freeze({ goal: 'goal', criteria: 'criteria', background: 'background' }),
  archivedDisclosure: (n) => 'Archived (' + n + ')',
  route: Object.freeze({
    session: '/api/fishball-taskboard/project-session', icon: '/api/fishball-taskboard/project-icon',
    rename: '/api/fishball-taskboard/project/rename', archive: '/api/fishball-taskboard/project/archive',
    unarchive: '/api/fishball-taskboard/project/unarchive', start: '/api/fishball-taskboard/project/start',
    delete: '/api/fishball-taskboard/project/delete',
  }),
  code: Object.freeze({
    deleting: 'project-deleting', nameTaken: 'project-name-taken', invalidInput: 'invalid-input',
    sessionUnavailable: 'project-session-unavailable', archived: 'project-archived', notFound: 'project-not-found',
  }),
  http: Object.freeze({ ok: 200, badRequest: 400, conflict: 409, unavailable: 503 }),
  pageService: 'fishballPageView',
  /** The conversation-header checklist entry the task board registers (mounted per session with {sessionId}). */
  header: Object.freeze({ slot: 'conversation.session.header.actions', id: 'fishball-taskboard' }),
  key: Object.freeze({ enter: 'Enter', escape: 'Escape' }),
})
