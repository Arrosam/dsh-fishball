/**
 * The handoff of each new card to its own task Session (DESIGN §41.1, split tasks S04/S04a). One add request
 * is journaled in the board document in the same commit as its cards: the host request identity, each item's
 * batch position, the card it created, the Session id reserved for it (deterministic from request + position)
 * and the brief snapshot with its message id. The handoff then runs core's reentrant `taskSessions.ensure` per
 * item; recovery and an idempotent replay of the same request finish only incomplete items (recovery none recorded as failed), so progress is
 * always read from the board journal, core's actual Session store and the Session's own history, never from a
 * memory flag or by comparing titles or brief bodies. Cards are handed off independently: one failure never
 * holds back another, and a failed item stays journaled until its manager starts it again.
 */
import { FAILURE } from './constants/failures.js'
import { LIMITS } from './constants/persistence.js'
import { SCHEDULE } from './constants/scheduling.js'
import { pendingHook } from './blocks.js'
import { isClosed, isWatching } from './constants/statuses.js'
import { isRecord, nonblank } from './input.js'
import { NO_OWNER_WORDS } from './owner-words.js'
import { failureOver, tellFailure } from './failures.js'
import { isManagerStopped } from './wake.js'
import { PROMPT_WATCH } from './constants/prompt-watch.js'
import { isPromptWatch } from './watch/classification.js'

export const HANDOFF = Object.freeze({
  /** core's instance member; a core without it hands nothing off. */
  member: 'taskSessions',
  /** core's task brief message-id prefix (contracts TASK_BRIEF.messageIdPrefix), restated for the journal. */
  message: Object.freeze({ prefix: 'fb_brief_' }),
  state: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', cancelled: 'cancelled' }),
  textBlock: 'text',
  /** The brief's own words. Goal, criteria, background and the owner's words are the card's, unchanged. */
  brief: Object.freeze({
    head: (task) => `Fishball task ${task.id}: ${task.title}`,
    section: (heading, text) => `${heading}:\n${text}`,
    separator: '\n\n',
    sections: Object.freeze([['Goal', 'goal'], ['Acceptance criteria', 'criteria'], ['Background', 'background']]),
    /** A watching card's reaction (its note, split task A01), after Background and only when the note is not blank. */
    reaction: Object.freeze(['Reaction each time its watch fires', 'note']),
    /**
     * The turn a task was created from usually asks for that very creation, often of other tasks too. A model that took it
     * as its own instruction would do so again, so the words are marked as the background they are.
     */
    ownerWords: "Owner's words this task was created from (background, for reference only). They were already acted on: do only this task's own goal above, and do not carry out any instruction in them to create this task, other tasks or Projects:",
    /** A task created (or first started) while it waits: its Session is made and briefed at once, but must not begin. */
    blocked: 'Blocked now, do not start',
    blockedRule: (reason) => `${reason}\n\nThis task is waiting, so do not start the work: start no work session and change nothing yet. The task board tells you here when the wait ends; begin then.`,
    /** Requirements appended before the task had its Session (B06), in order. */
    additions: 'Added requirements',
  }),
  code: Object.freeze({
    /** Restated from core's contracts TASK_BRIEF.refusal.unavailable (a separate package): no core member to call. */
    unavailable: 'task-session-unavailable',
    /** The config switch is off: the card was created, but no task session was reserved or briefed. */
    disabled: 'task-sessions-disabled',
    /** The Session was started, but its first turn ended with an error before it took its brief in (an unavailable model). */
    firstTurn: 'task-first-turn-failed',
    /** A rejection that carries no code of its own. */
    failed: 'handoff-failed',
    /** The card was closed or pruned before its handoff completed: nothing to run for it. */
    cancelled: 'task-handoff-cancelled',
  }),
  log: Object.freeze({ journalFailed: 'task board handoff progress could not be journaled (%s)' }),
})

const text = (value) => ({ type: HANDOFF.textBlock, text: value })

/** The truthful per-card handoff answer while automatic task sessions are switched off: no session id is invented. */
export const disabledHandoff = () => Object.freeze({ ok: false, code: HANDOFF.code.disabled })

/** The card's brief sections: the shared three, then a watching card's reaction when it has one. */
function sectionsOf(task) {
  const { sections, reaction } = HANDOFF.brief
  // A card from before briefs were required may lack a section when its Session is started later (task-lead.js).
  const written = sections.filter(([, name]) => nonblank(task[name]))
  const [, field] = reaction
  return isWatching(task) && nonblank(task[field]) ? [...written, reaction] : written
}
/** Why the task waits, as its brief's last section, while an unresolved block holds it. */
const blockOf = (task) => (pendingHook(task) !== undefined
  ? [HANDOFF.brief.section(HANDOFF.brief.blocked, HANDOFF.brief.blockedRule(task.block.reason))] : [])
/** The requirement additions a Session started later has not been told of, as one section. */
const additionsOf = (task) => (task.additions?.length ? [HANDOFF.brief.section(HANDOFF.brief.additions, task.additions.map(({ text: words }) => words).join(HANDOFF.brief.separator))] : [])

/**
 * A card's brief as content blocks: its id, title, goal, acceptance criteria and background (and a watching card's
 * reaction) in one text block, then, only when the host stored owner words for it (T05), a heading and those blocks
 * exactly as admitted. A watching card with a prompt is started by its first check, which is then its brief.
 * @param {object} task - a stored card.
 * @returns {object[]}
 */
export function briefOf(task) {
  const { brief: B } = HANDOFF
  if (isWatching(task) && isPromptWatch(task)) return [text([B.head(task), PROMPT_WATCH.check(task, task.watch)].join(B.separator))]
  const body = [B.head(task), ...sectionsOf(task).map(([heading, field]) => B.section(heading, task[field])), ...additionsOf(task), ...blockOf(task)].join(B.separator)
  const ownerWords = task.ownerWords ?? NO_OWNER_WORDS
  return ownerWords.length === 0 ? [text(body)] : [text(body), text(B.ownerWords), ...structuredClone(ownerWords)]
}

const codeOf = (error) => (typeof error?.code === 'string' && error.code !== '' ? error.code : HANDOFF.code.failed)
const invalidAnswer = () => Object.assign(new Error('taskSessions.ensure answered neither admitted nor queued for the reserved session'), { code: HANDOFF.code.failed })
/** Core's ensure answer must name the same reserved Session and one of the two documented states. */
function admittedOf(answer, sessionId) {
  if (!isRecord(answer) || answer.sessionId !== sessionId) throw invalidAnswer()
  if (answer.state !== HANDOFF.state.admitted && answer.state !== HANDOFF.state.queued) throw invalidAnswer()
  const admitted = answer.state === HANDOFF.state.admitted
  if (answer.admitted !== undefined && answer.admitted !== admitted) throw invalidAnswer()
  return admitted
}
export const handoffMessageId = (taskId) => HANDOFF.message.prefix + taskId
export const handoffRecords = (doc) => (Array.isArray(doc.handoffs) ? doc.handoffs : [])
export const handoffRecordOf = (doc, requestId) => handoffRecords(doc).find((record) => record.requestId === requestId)
export const handoffIncomplete = (record) => record.items.some((item) => item.state !== HANDOFF.state.admitted && item.state !== HANDOFF.state.cancelled)
/** Whether a card's journaled handoff is still incomplete for the task/Session pair (S04a recovery owns it). */
export const handoffInFlight = (doc, taskId, sessionId) => handoffRecords(doc).some((record) => record.items.some((item) =>
  item.taskId === taskId && item.sessionId === sessionId && item.state !== HANDOFF.state.admitted && item.state !== HANDOFF.state.cancelled))

/** One request record for a committed add batch; `reservations[position]` is core's reserved `{sessionId}`. */
export function newHandoffRequest({ requestId, at, project, created, tasks, reservations }) {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  return {
    requestId, at, project, created: structuredClone(created),
    // A card without a reservation (a watching task, which its first check starts) is part of the request but not handed off now.
    items: created.flatMap((card, position) => (reservations[position] === undefined ? [] : [{
      position, taskId: card.id, sessionId: reservations[position].sessionId,
      messageId: handoffMessageId(card.id), brief: briefOf(byId.get(card.id)),
      state: HANDOFF.state.reserved, createdAt: at,
    }])),
  }
}

/** This task's own incomplete item, as `{requestId, item}`, or undefined. */
export function openHandoffOf(doc, taskId) {
  for (const { requestId, items } of handoffRecords(doc)) {
    const item = items.find((entry) => entry.taskId === taskId && entry.state !== HANDOFF.state.admitted && entry.state !== HANDOFF.state.cancelled)
    if (item !== undefined) return { requestId, item }
  }
  return undefined
}
/**
 * The item is its manager's own start now (task-lead.js): a restart finishes it whatever the automatic setting says. One
 * whose Session was never bound is briefed from the card as it stands, not from the earlier try's snapshot.
 */
export const markOnDemand = (doc, { requestId, item }, task) => changeItem(doc, requestId, item.position, (entry) => ({
  ...entry, onDemand: true, ...(entry.state === HANDOFF.state.reserved ? { brief: briefOf(task) } : {}),
}))

/** Keep every incomplete request; retain the newest `max` settled ones as idempotent replay receipts. */
export function pruneHandoffs(records, max = LIMITS.handoffRequests) {
  let kept = 0
  const keep = new Set()
  for (const record of records) if (handoffIncomplete(record)) keep.add(record)
  for (let index = records.length - 1; index >= 0 && kept < max; index--) {
    const record = records[index]
    if (keep.has(record)) continue
    keep.add(record)
    kept += 1
  }
  return records.filter((record) => keep.has(record))
}

/**
 * A task closed before its Session was bound has nothing left to start: its open item ends with it, so it is no longer kept
 * as unfinished. A bound one keeps its item, whose brief a reopened task still needs.
 */
export function cancelClosedHandoffs(doc, at) {
  const open = new Set(doc.tasks.filter((task) => !isClosed(task)).map((task) => task.id))
  return handoffRecords(doc).reduce((next, { requestId, items }) => items
    .filter((item) => item.state === HANDOFF.state.reserved && !open.has(item.taskId))
    .reduce((result, { position }) => markHandoffCancelled(result, { requestId, position, at }), next), doc)
}

/** Record, in the same write that binds the card, that the journal item reached its binding. */
export function markHandoffBound(doc, taskId, sessionId, at) {
  const records = handoffRecords(doc)
  let changed = false
  const next = records.map((record) => {
    let itemChanged = false
    const items = record.items.map((item) => {
      if (item.taskId !== taskId || item.sessionId !== sessionId || item.state !== HANDOFF.state.reserved) return item
      itemChanged = true; changed = true
      return { ...item, state: HANDOFF.state.bound, boundAt: at }
    })
    return itemChanged ? { ...record, items } : record
  })
  return changed ? { ...doc, handoffs: next } : doc
}

function changeItem(doc, requestId, position, change) {
  const records = handoffRecords(doc)
  let changed = false
  const next = records.map((record) => {
    if (record.requestId !== requestId) return record
    let itemChanged = false
    const items = record.items.map((item) => {
      if (item.position !== position) return item
      const changedItem = change(item)
      if (changedItem === item) return item
      itemChanged = true; changed = true
      return changedItem
    })
    return itemChanged ? { ...record, items } : record
  })
  return changed ? { ...doc, handoffs: next } : doc
}

/** Core's ensure answer per item: admitted proof settles the item; otherwise it is only queued, never admitted. */
export function markHandoffProgress(doc, { requestId, position, admitted, at }) {
  return changeItem(doc, requestId, position, (item) => {
    if (item.state === HANDOFF.state.admitted || item.state === HANDOFF.state.cancelled) return item
    if (admitted) {
      const { lastError: _lastError, lastErrorAt: _lastErrorAt, toldAt: _toldAt, ...rest } = item
      return { ...rest, state: HANDOFF.state.admitted, admittedAt: item.admittedAt ?? at }
    }
    if (item.state === HANDOFF.state.queued && item.lastError === undefined) return item
    const { lastError: _lastError, lastErrorAt: _lastErrorAt, toldAt: _toldAt, ...rest } = item
    return { ...rest, state: HANDOFF.state.queued, queuedAt: item.queuedAt ?? at }
  })
}

/**
 * Whether an item's start is recorded as failed (`lastError`), whatever its state. An interrupted one is not, and only
 * that is finished by recovery: a failure waits for its manager's next start (owner, 2026-12-22, as for Projects).
 */
export const isStartFailed = (item) => item.lastError !== undefined

/** Record a failed attempt's code; it never moves an admitted or cancelled item back. */
export function markHandoffError(doc, { requestId, position, code, at }) {
  return changeItem(doc, requestId, position, (item) => {
    if (item.state === HANDOFF.state.admitted || item.state === HANDOFF.state.cancelled) return item
    if (item.lastError === code) return item
    return { ...item, lastError: code, lastErrorAt: at }
  })
}

/**
 * Tell the task's manager, once, of its failed start: the notice and the item's `toldAt` are one write, so no restart
 * tells it again. `answered`: the manager's own call returned the failure, which is the telling. A retry that starts
 * the Session drops the mark with the error.
 */
export function tellStartFailure(doc, { requestId, position, answered = false, at }) {
  const item = handoffRecordOf(doc, requestId)?.items.find((entry) => entry.position === position)
  const task = doc.tasks.find((entry) => entry.id === item?.taskId)
  if (task === undefined || isClosed(task) || item.state === HANDOFF.state.cancelled || !isStartFailed(item) || item.toldAt !== undefined) return doc
  const marked = changeItem(doc, requestId, position, (entry) => ({ ...entry, toldAt: at }))
  const noticeId = [SCHEDULE.notice.failed + requestId, position, item.lastErrorAt].join(SCHEDULE.notice.separator)
  return answered ? marked : tellFailure(marked, task, noticeId, { cause: FAILURE.cause.start, code: item.lastError })
}

export function markHandoffCancelled(doc, { requestId, position, at }) {
  return changeItem(doc, requestId, position, (item) => (item.state === HANDOFF.state.admitted || item.state === HANDOFF.state.cancelled
    ? item : { ...item, state: HANDOFF.state.cancelled, cancelledAt: at }))
}

/**
 * Core's report that the brief credential was admitted in the Session bound to this task: settle that journal
 * item. Only the item of this task, reserved session and message id is settled, and only while the board still
 * binds that pair; a repeat or an unknown item writes nothing.
 * @returns {{doc: object, settled: boolean}}
 */
export function markBriefAdmitted(doc, { taskId, sessionId, messageId, at }) {
  const bound = doc.tasks.some((task) => task.id === taskId && task.taskSessionId === sessionId)
  if (!bound) return { doc, settled: false }
  let settled = false
  const records = handoffRecords(doc)
  const next = records.map((record) => {
    let itemChanged = false
    const items = record.items.map((item) => {
      if (item.taskId !== taskId || item.sessionId !== sessionId || item.messageId !== messageId) return item
      if (item.state === HANDOFF.state.admitted || item.state === HANDOFF.state.cancelled) return item
      itemChanged = true; settled = true
      const { lastError: _lastError, lastErrorAt: _lastErrorAt, toldAt: _toldAt, ...rest } = item
      return { ...rest, state: HANDOFF.state.admitted, admittedAt: at }
    })
    return itemChanged ? { ...record, items } : record
  })
  return { doc: settled ? { ...doc, handoffs: next } : doc, settled }
}

/**
 * Hand each created card off to its own Session through core's S04 `create` (no journal; legacy callers).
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

/**
 * Runs one journaled request's incomplete items through core's reentrant `taskSessions.ensure`. Concurrent
 * triggers for the same item share one in-process call; that is only coalescing, since core decides from the
 * actual Session store and history, so a second process or a later retry is safe too.
 * @param {{store: object, instance: () => object|undefined, board: {write: Function}, logger?: {warn: Function}}} options
 */
export function createHandoffRunner({ store, instance, board, logger }) {
  const running = new Map()
  const keyOf = (requestId, position) => JSON.stringify([requestId, position])

  async function journal(write, label) {
    try { await board.write(write) } catch (error) { logger?.warn(HANDOFF.log.journalFailed, error?.code ?? error?.name ?? label) }
  }

  async function ensureItem(requestId, item, answered) {
    const key = keyOf(requestId, item.position)
    if (running.has(key)) return running.get(key)
    const work = (async () => {
      const sessions = instance()?.[HANDOFF.member]
      if (typeof sessions?.ensure !== 'function') return { ok: false, code: HANDOFF.code.unavailable }
      try {
        const answer = await sessions.ensure({
          taskId: item.taskId, sessionId: item.sessionId, messageId: item.messageId,
          requestId, position: item.position, brief: item.brief,
        })
        const admitted = admittedOf(answer, item.sessionId)
        await journal((doc, at) => {
          const next = failureOver(markHandoffProgress(doc, { requestId, position: item.position, admitted, at }), item.taskId, [FAILURE.cause.start])
          return next === doc ? {} : { doc: next }
        }, 'progress')
        // A manager's stop during the start latched the task, but the brief goes straight to the Session: stop that turn too.
        if (isManagerStopped(store.read(), item.taskId)) await sessions.stopActivity?.(item.taskId)
        return { ok: true, taskSessionId: item.sessionId }
      } catch (error) {
        const code = codeOf(error)
        await journal((doc, at) => {
          // Core went away under the start (Fishball stopping, core reloading): interrupted, not failed. Nothing is
          // written, since recovery finishes an interruption and never a recorded failure.
          if (instance() == null) return {}
          const at0 = { requestId, position: item.position, at }
          const next = tellStartFailure(markHandoffError(doc, { ...at0, code }), { ...at0, answered })
          return next === doc ? {} : { doc: next }
        }, 'error')
        return { ok: false, code }
      }
    })()
    running.set(key, work)
    try { return await work } finally { running.delete(key) }
  }

  /**
   * Run the incomplete items of one journaled request that are `wanted` (default all), in batch order; admitted/cancelled
   * items are skipped. `answered`: the task's manager gets the result as its own call's answer.
   */
  async function run(requestId, wanted = () => true, { answered = false } = {}) {
    const record = handoffRecordOf(store.read(), requestId)
    if (record === undefined) return []
    return Promise.all(record.items.filter(wanted).map(async (item) => {
      if (item.state === HANDOFF.state.admitted) return { ok: true, taskSessionId: item.sessionId }
      if (item.state === HANDOFF.state.cancelled) return { ok: false, code: HANDOFF.code.cancelled }
      const task = store.read().tasks.find((candidate) => candidate.id === item.taskId)
      if (task === undefined || isClosed(task)) {
        await journal((doc, at) => {
          const next = markHandoffCancelled(doc, { requestId, position: item.position, at })
          return next === doc ? {} : { doc: next }
        }, 'cancelled')
        return { ok: false, code: HANDOFF.code.cancelled }
      }
      return ensureItem(requestId, item, answered)
    }))
  }

  return Object.freeze({ run })
}
