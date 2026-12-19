/**
 * Projects (docs/design/taskboard-v3, docs/design/project-session): board folders. The Default Project is
 * known by its reserved ID and never deleted; it has no separate Project session because main is its root
 * Project session. `idSpelling` names are reserved, so a one-segment path is never ambiguous with an ID.
 * The Project icon IDs are the built-in SVG set: legacy records without one resolve to `defaultIcon` on
 * read without a migration write.
 */
export const PROJECT_ICONS = Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask'])
export const PROJECT = Object.freeze({
  defaultId: 'p_default',
  defaultName: 'Default Project',
  icons: PROJECT_ICONS,
  defaultIcon: 'folder',
  separator: '/',
  dotSegments: Object.freeze(['.', '..']),
  normalForm: 'NFC',
  idSpelling: /^p_(?:default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  action: Object.freeze({ create: 'create', start: 'start', rename: 'rename', list: 'list', delete: 'delete' }),
  /** Who asked for a deletion preview; a confirm token is valid only for the same caller. */
  caller: Object.freeze({ owner: 'owner', manager: 'manager' }),
  token: Object.freeze({ algorithm: 'sha256', encoding: 'hex' }),
  /** Why the connector is told a session is stopped and given back by a Project deletion. */
  reason: 'The project of the task this session worked on was deleted.',
  activity: (path) => 'dropped with project ' + path,
  /** PS1 Project session binding, brief and single handoff record (contracts PROJECT_SESSION/PROJECT_BRIEF). */
  session: Object.freeze({
    prefix: 'session-fishball-project-',
    briefPrefix: 'fb_project_brief_',
    /** One Project per create request, so its reserved Session position is always zero. */
    position: 0,
    status: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed' }),
    handoff: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', failed: 'failed' }),
  }),
  /** The immutable first brief's stored shape and the ordinary text blocks handed to core's ensure. */
  brief: Object.freeze({
    fields: Object.freeze(['goal', 'criteria', 'background']),
    head: (projectId) => `Fishball project ${projectId}`,
    section: (heading, text) => `${heading}:\n${text}`,
    separator: '\n\n',
    sections: Object.freeze([['Goal', 'goal'], ['Acceptance criteria', 'criteria'], ['Background', 'background']]),
    ownerWords: "Owner's words:",
    textBlock: 'text',
  }),
  run: Object.freeze({
    /** A Project session start failure without a core typed code. */
    failedCode: 'handoff-failed',
    running: 'running',
    archived: 'archived',
  }),
})
