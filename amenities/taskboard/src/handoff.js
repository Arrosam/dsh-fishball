/**
 * The handoff of each new card to its own task Session (DESIGN §41.1, split task S04). After an add batch
 * committed, every created card is read back from the store by its id and handed to core's
 * `fishballInstance.taskSessions.create`, which creates the task's ordinary Session, binds the card to it
 * through this board's port and gives it the card's brief as its first ordinary user message. Cards are
 * handed off independently and concurrently: one failure never holds back another, and a failed handoff
 * leaves its card created (recovering it is S04a's). Nothing here waits for a task's model turn.
 */
import { isWatching } from './constants/statuses.js'
import { nonblank } from './input.js'
import { NO_OWNER_WORDS } from './owner-words.js'

export const HANDOFF = Object.freeze({
  /** core's instance member; a core without it hands nothing off. */
  member: 'taskSessions',
  textBlock: 'text',
  /** The brief's own words. Goal, criteria, background and the owner's words are the card's, unchanged. */
  brief: Object.freeze({
    head: (task) => `Fishball task ${task.id}: ${task.title}`,
    section: (heading, text) => `${heading}:\n${text}`,
    separator: '\n\n',
    sections: Object.freeze([['Goal', 'goal'], ['Acceptance criteria', 'criteria'], ['Background', 'background']]),
    /** A watching card's reaction (its note, split task A01), after Background and only when the note is not blank. */
    reaction: Object.freeze(['Reaction each time its watch fires', 'note']),
    ownerWords: "Owner's words:",
  }),
  code: Object.freeze({
    /** Restated from core's contracts TASK_BRIEF.refusal.unavailable (a separate package): no core member to call. */
    unavailable: 'task-session-unavailable',
    /** A rejection that carries no code of its own. */
    failed: 'handoff-failed',
  }),
})

const text = (value) => ({ type: HANDOFF.textBlock, text: value })

/** The card's brief sections: the shared three, then a watching card's reaction when it has one. */
function sectionsOf(task) {
  const { sections, reaction } = HANDOFF.brief
  const [, field] = reaction
  return isWatching(task) && nonblank(task[field]) ? [...sections, reaction] : sections
}

/**
 * A card's brief as content blocks: its id, title, goal, acceptance criteria and background (and a watching card's
 * reaction) in one text block, then, only when the host stored owner words for it (T05), a heading and those blocks
 * exactly as admitted.
 * @param {object} task - a stored card.
 * @returns {object[]}
 */
export function briefOf(task) {
  const { brief: B } = HANDOFF
  const body = [B.head(task), ...sectionsOf(task).map(([heading, field]) => B.section(heading, task[field]))].join(B.separator)
  const ownerWords = task.ownerWords ?? NO_OWNER_WORDS
  return ownerWords.length === 0 ? [text(body)] : [text(body), text(B.ownerWords), ...structuredClone(ownerWords)]
}

const codeOf = (error) => (typeof error?.code === 'string' && error.code !== '' ? error.code : HANDOFF.code.failed)

/**
 * Hand each created card off to its own Session.
 * @param {{read(): object}} store - the board store, read after the batch committed.
 * @param {object|undefined} instance - core's instance now (its traced proxy, so core authenticates this board).
 * @param {{id: string}[]} created - the batch's created cards, in batch order.
 * @returns {Promise<object[]>} one `handoff` per card, in the same order: `{ok: true, taskSessionId}` or
 *   `{ok: false, code}` (core's code, `task-session-unavailable` without core's member, else `handoff-failed`).
 */
export async function handOff(store, instance, created) {
  const sessions = instance?.[HANDOFF.member]
  const tasks = new Map(store.read().tasks.map((task) => [task.id, task]))
  return Promise.all(created.map(async ({ id }) => {
    if (typeof sessions?.create !== 'function') return { ok: false, code: HANDOFF.code.unavailable }
    try {
      const { sessionId } = await sessions.create({ taskId: id, brief: briefOf(tasks.get(id)) })
      return { ok: true, taskSessionId: sessionId }
    } catch (error) { return { ok: false, code: codeOf(error) } }
  }))
}
