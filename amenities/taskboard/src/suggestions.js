/**
 * What to do next once the board has emptied (docs/design/empty-board-suggestions): one record on the board says
 * which emptying this is (`epoch`) and how far its one model request got. Pure rules: what counts as empty and
 * how the record follows it.
 */
import { isClosed } from './constants/statuses.js'
import { SUGGESTION } from './constants/suggestions.js'
import { projectArchiveKnown, projectSessionIdOf } from './project-handoff.js'
import { projection, visibleProjectIds } from './projects.js'

const { phase: PHASE } = SUGGESTION

/** Home's open tasks (archived Projects left out), or undefined while the archive that decides it cannot be read. */
function openCount(doc) {
  const open = doc.tasks.filter((task) => !isClosed(task))
  if (open.length === 0) return 0
  if (!projectArchiveKnown() && doc.projects.some(projectSessionIdOf)) return undefined
  const shown = visibleProjectIds(projection(doc))
  return open.filter((task) => shown.has(task.project_id)).length
}

const withState = (doc, epoch, phase, picks) => ({ ...doc, suggestions: { epoch, phase, ...(picks === undefined ? {} : { picks }) } })

/**
 * `doc` with its record following its open tasks (store.js bindClearing, so in the commit that changed them). Only a
 * step from open to empty starts a round: a board first seen empty has none to show, since nothing says it just emptied.
 */
export function trackClearing(doc) {
  const open = openCount(doc)
  if (open === undefined) return doc
  const state = doc.suggestions
  if (state === undefined) return withState(doc, SUGGESTION.firstEpoch, open > 0 ? PHASE.active : PHASE.none)
  if (open > 0) return state.phase === PHASE.active ? doc : withState(doc, state.epoch, PHASE.active)
  return state.phase === PHASE.active ? withState(doc, state.epoch + 1, PHASE.pending) : doc
}
