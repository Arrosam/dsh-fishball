/**
 * fishball-taskboard's values (docs/plugins/fishball-taskboard.md), one module per business area under
 * constants/. Modules import the area they need; this file is the package's one public view of them
 * (the unit tests import it, tests/unit/subject.mjs), so it only re-exports.
 */
export * from './constants/host.js'
export * from './constants/statuses.js'
export * from './constants/transitions.js'
export * from './constants/persistence.js'
export * from './constants/closes.js'
export * from './constants/projects.js'
export * from './constants/procedures.js'
export * from './constants/presentation.js'
export * from './constants/scheduling.js'
export * from './constants/suggestions.js'
