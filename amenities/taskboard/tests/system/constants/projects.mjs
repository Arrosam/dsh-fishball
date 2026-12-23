/**
 * V3 Projects (docs/design/taskboard-v3/README.md, the lead's contract of 2026-12-04): the reserved Default Project, the
 * taskboard_project actions, codes and fields, the path separator, the name bound (code points after trimming), the old
 * deepest chain and the delete preview / receipt keys.
 */
export const PROJECT = Object.freeze({
  defaultId: 'p_default', defaultName: 'Default Project', idPrefix: 'p_', separator: '/', nameMax: 200,
  /** The most Projects in one chain from Home: the Default Project is level 1 of 4 (2026-12-24). */
  deepLevels: 3,
  action: Object.freeze({ create: 'create', start: 'start', rename: 'rename', list: 'list', delete: 'delete' }),
  /** C §3 Projects (PS1: canonical lowercase refusal codes; legacy uppercase spellings map to these). */
  code: Object.freeze({
    notFound: 'project-not-found', nameTaken: 'project-name-taken', isDefault: 'default-project', deleting: 'project-deleting',
    sessionUnavailable: 'project-session-unavailable', archived: 'project-archived', notOwned: 'project-not-owned',
    taskNotInProject: 'task-not-in-project', notAllowed: 'project-not-allowed', createMainOnly: 'project-create-main-only', invalidInput: 'invalid-input',
  }),
  field: Object.freeze({
    name: 'name', parent: 'parent_project_id', id: 'id', project: 'project', projectId: 'project_id',
    token: 'confirm_token', action: 'action', title: 'title', status: 'status',
    routeProjectId: 'projectId', icon: 'icon', goal: 'goal', criteria: 'criteria', background: 'background', instruction: 'instruction',
  }),
  entryKeys: Object.freeze(['archived', 'direct', 'drawnIcon', 'icon', 'iconColor', 'iconRevision', 'id', 'name', 'parent_project_id', 'projectSessionId', 'projectSessionStatus', 'project_path', 'running', 'subtree']),
  /** PS1 Project record/session contract values (design §2.1; core contracts constants). */
  icons: Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  iconDefault: 'folder',
  sessionPrefix: 'session-fishball-project-',
  briefPrefix: 'fb_project_brief_',
  briefKeys: Object.freeze(['background', 'createdAt', 'criteria', 'goal', 'messageId', 'ownerWords']),
  status: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed' }),
  handoff: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', failed: 'failed' }),
  /** PS1 owner routes and the project-session lookup. */
  routes: Object.freeze({
    icon: '/api/fishball-taskboard/project-icon', rename: '/api/fishball-taskboard/project/rename',
    archive: '/api/fishball-taskboard/project/archive', unarchive: '/api/fishball-taskboard/project/unarchive',
    session: '/api/fishball-taskboard/project-session', start: '/api/fishball-taskboard/project/start',
  }),
  /** Updated, TBP3 §2.6: the preview also names the procedures owned by the subtree (procedure_ids, procedures count). */
  previewKeys: Object.freeze(['confirm_token', 'destination', 'id', 'procedure_ids', 'procedures', 'project_ids', 'project_path', 'project_session_ids', 'project_sessions', 'projects', 'sessions', 'task_ids', 'tasks']),
  deletedKeys: Object.freeze(['destination', 'id', 'operation_id', 'project_path', 'removed_project_ids', 'sessions', 'task_ids']),
  route: '/api/fishball-taskboard/project/delete',
  /** Test data: a Project-ID spelling of the uuid kind, and a well-formed id no board holds. */
  uuidId: 'p_00000000-0000-4000-8000-000000000001',
  missingId: 'p_00000000-0000-4000-8000-0000000000ff',
  /** Test data: one name in NFD and the same name in NFC (equal after normalization). */
  nfd: 'Cafe\u0301', nfc: 'Caf\u00e9',
})
/** V3: the default destination every delete names. */
export const DEFAULT_DESTINATION = Object.freeze({ id: PROJECT.defaultId, project_path: PROJECT.defaultName })
/**
 * V3 ("Reject the old language at the tool boundary"): the removed keys the registered tools refuse with invalid-input
 * naming the key, even when null, zero or empty (test values here).
 */
export const REMOVED = Object.freeze({
  keys: Object.freeze(['parentId', 'subtasks', 'progress']),
  values: Object.freeze({ parentId: null, subtasks: Object.freeze([]), progress: 0 }),
  itemField: (i, key) => 'tasks[' + i + '].' + key,
})
/**
 * V3's Projects sentence of the guide. Updated, v4: its last sentence ("Use a dependency hook when work must wait.") left
 * with the v4 creation line, which teaches blocked with a dependency hook (BOARD NTW.guide.names).
 */
export const GUIDE_V3 = Object.freeze({
  // TB2a: main is the overall coordinator and root Project session for Default Project; main's guide says so.
  projects: 'As main you are the overall coordinator and the root Project session for Default Project.',
  /** The removed task-tree words; "in progress" (the status in plain English, v4's watching sentence) is not the removed progress,
   * nor is the "progress report" a manager asks a task for (PS1-WORKER, 2026-12-22). */
  gone: Object.freeze([/subtask/i, /parentId/, /(?<!\bin )\bprogress\b(?! report)/i, /\bchildren\b/i]),
})
