/**
 * Projects (docs/design/taskboard-v3): board folders, never DSH working directories. The Default
 * Project is identified by its reserved ID, never by its display name, and is never deleted.
 * `idSpelling`: names that would read as a Project ID are reserved, so a one-segment path is never
 * ambiguous with an ID.
 */
export const PROJECT = Object.freeze({
  defaultId: 'p_default',
  defaultName: 'Default Project',
  separator: '/',
  dotSegments: Object.freeze(['.', '..']),
  normalForm: 'NFC',
  idSpelling: /^p_(?:default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  action: Object.freeze({ create: 'create', rename: 'rename', list: 'list', delete: 'delete' }),
  /** Who asked for a deletion preview; a confirm token is valid only for the same caller. */
  caller: Object.freeze({ owner: 'owner', manager: 'manager' }),
  token: Object.freeze({ algorithm: 'sha256', encoding: 'hex' }),
  /** Why the connector is told a session is stopped and given back by a Project deletion. */
  reason: 'The project of the task this session worked on was deleted.',
  activity: (path) => 'dropped with project ' + path,
})
