/**
 * V3 Projects (docs/design/taskboard-v3/README.md, the lead's contract of 2026-12-04): the reserved Default Project, the
 * taskboard_project actions, codes and fields, the path separator, the name bound (code points after trimming), the old
 * depth boundary and the delete preview / receipt keys.
 */
export const PROJECT = Object.freeze({
  defaultId: 'p_default', defaultName: 'Default Project', idPrefix: 'p_', separator: '/', nameMax: 200,
  /** One level beyond the removed depth cap of five. */
  deepLevels: 7,
  action: Object.freeze({ create: 'create', rename: 'rename', list: 'list', delete: 'delete' }),
  /** C §3 Projects: `deleting` refuses a write to a member of a claimed deletion. */
  code: Object.freeze({ notFound: 'PROJECT_NOT_FOUND', nameTaken: 'PROJECT_NAME_TAKEN', isDefault: 'DEFAULT_PROJECT', deleting: 'PROJECT_DELETING' }),
  field: Object.freeze({
    name: 'name', parent: 'parent_project_id', id: 'id', project: 'project', projectId: 'project_id',
    token: 'confirm_token', action: 'action', title: 'title', status: 'status',
  }),
  entryKeys: Object.freeze(['direct', 'id', 'name', 'parent_project_id', 'project_path', 'subtree']),
  /** Updated, TBP3 §2.6: the preview also names the procedures owned by the subtree (procedure_ids, procedures count). */
  previewKeys: Object.freeze(['confirm_token', 'destination', 'id', 'procedure_ids', 'procedures', 'project_ids', 'project_path', 'projects', 'sessions', 'task_ids', 'tasks']),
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
 * V3 ("Reject the old language at the tool boundary"): the removed keys and values the registered tools refuse with
 * invalid-input naming the key, even when null, zero or empty. [label, where, key, value]; `where` is top (the call's
 * own arguments) or item (taskboard_add's tasks[i]).
 */
export const REMOVED = Object.freeze({
  keys: Object.freeze(['parentId', 'subtasks', 'progress']),
  add: Object.freeze([
    ['parentId null', 'top', 'parentId', null], ['parentId a task id', 'top', 'parentId', 't_00000000-0000-4000-8000-000000000001'],
    ['subtasks []', 'top', 'subtasks', []], ['progress 0', 'top', 'progress', 0], ['progress null', 'top', 'progress', null],
    ['tasks[i].subtasks []', 'item', 'subtasks', []], ['tasks[i].parentId null', 'item', 'parentId', null],
    ['tasks[i].progress 0', 'item', 'progress', 0],
  ]),
  update: Object.freeze([['parentId null', 'parentId', null], ['progress 0', 'progress', 0], ['progress 100', 'progress', 100], ['subtasks []', 'subtasks', []]]),
  read: Object.freeze([['progress 0', 'progress', 0], ['parentId null', 'parentId', null]]),
  itemField: (i, key) => 'tasks[' + i + '].' + key,
})
export const GUIDE_V3 = Object.freeze({
  projects: 'Create a Project for a group of independent tasks. List Projects to find an ID or exact path; omit project to add to Default. Use a dependency hook when work must wait.',
  gone: Object.freeze([/subtask/i, /parentId/, /\bprogress\b/i, /\bchildren\b/i]),
})
