/** The removed script watch ("poll") as an upgrade finds it, and what it says about it (watch/retirement.js). */
import { STORE } from './persistence.js'

const quoted = (value) => JSON.stringify(value)
const named = ({ id, title }) => id + ' ' + quoted(title)
const STOPPED = 'the board no longer runs saved scripts, so its automatic check has stopped. Nothing shows that its condition was met'

/** Who still waits, for the card's own notice: tasks of its Project by name, another Project's only counted. */
function waiting(card, waiters) {
  const tasks = [...new Set(waiters.map(({ task }) => task))]
  const own = tasks.filter(({ project_id }) => project_id === card.project_id)
  const parts = [...own.map(named), ...(own.length < tasks.length ? [`${tasks.length - own.length} in other Projects`] : [])]
  return parts.length === 0 ? '' : ` Tasks still waiting for it: ${parts.join('; ')}.`
}

export const SCRIPT_WATCH = Object.freeze({
  kind: 'poll',
  /** The telling of the owner's words on reopening such a card (retirement.js tellingOf). */
  reopened: 'reopened',
  notice: (taskId, key) => ['watch-retired', taskId, key].join(':'),
  backup: (at) => `${STORE.domain}.pre-script-watch-${new Date(at).toISOString().replace(/[-:.]/g, '')}.json.bak`,
  activity: (count, backup) => `script watches were removed (${count} saved definition${count === 1 ? '' : 's'}); the board before that is kept in ${backup}, scripts included: delete it by hand once it is not needed`,
  retiredLog: 'Task Board removed %s saved script watch definitions; cards marked: %s. The board before that, scripts included, is kept beside it as %s; delete it by hand once it is not needed',
  text: Object.freeze({
    card: (card, arm, waiters) => `Task board: watching task ${named(card)} needs attention. Its watch ${quoted(arm.title)} was a script: ${STOPPED}.${waiting(card, waiters)} Tell the owner and replan: have an authorized plugin report the change, set up a scheduled watch on a connected source, or, if it is no longer needed, change what waits for it and drop this card. Its trigger cannot be replaced while a task still waits for it.`,
    waiter: (task, unit, card) => `Task board: ${unit === task ? 'task' : `step ${unit.id} ${quoted(unit.name)} of task`} ${named(task)} waits for watching task ${card.project_id === task.project_id ? named(card) : card.id}, which was a script watch: ${STOPPED}. This block stays and will not resolve by itself. Change the plan: give it a new block, or check the fact yourself and go on; ask the owner if that is theirs to decide.`,
  }),
  /** How a manager's live context marks such a card, and what its guide says of the mark. */
  mark: 'retired script watch, needs attention',
  rule: 'A card marked "retired script watch" relied on a saved script, which the board no longer runs; nothing shows its condition was met. Change the tasks that wait for it, then convert or drop it.',
  hint: 'This card was a script watch, which the board no longer runs, and nothing shows its condition was met. Nothing new can wait for it, and its trigger cannot be replaced while a task still waits for it: change those tasks\' blocks first, or drop the card.',
})
