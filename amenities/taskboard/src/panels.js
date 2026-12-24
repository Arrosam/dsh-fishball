/**
 * What core's chat panels show of the board: the waiting deck's review and feedback questions,
 * and the sidebar's status notices (they follow committed task status, not wakes or close follow-up).
 */
import { createNotifyTransport } from 'fishball-shared/notify-transport'
import { NAMESPACE } from './constants/host.js'
import { ARCHIVE_CARD, LOG, REVIEW_CARD } from './constants/presentation.js'
import { PROJECT } from './constants/projects.js'
import { STATUS } from './constants/statuses.js'
import { HOOK, linkedCard, pendingHook } from './blocks.js'
import { ownerLifted } from './board-context.js'
import { answeredBlock } from './exchanges.js'
import { activeBindings, unitsOf } from './tasks.js'
import { refusalValue } from './input.js'
import { CODE } from './constants/transitions.js'
import { projection } from './projects.js'
import { projectSessionArchived } from './project-handoff.js'
import { archiveRequests, parentIdOf } from './project-reclaim.js'
import { REVIEW, reviewOf } from './reviews.js'
import { stepReviews } from './procedures.js'
import { UNSET_LANGUAGE } from './language.js'

const STATUS_NOTICE = Object.freeze({
  label: Object.freeze({ [STATUS.blocked]: 'Blocked', [STATUS.awaitingReview]: 'Awaiting review', [STATUS.done]: 'Done' }),
  heading: (count) => count === 1 ? 'Fishball task board:' : `Fishball task board (${count} changed):`,
  line: ({ status, title }) => `${STATUS_NOTICE.label[status]}: ${title}`,
  stepTitle: (task, step) => `${task.title} · ${step.name}`,
  separator: '\n',
})

function watchStatusNotices({ store, instance, logger, reviewsInPanel = false }) {
  const notify = createNotifyTransport({
    targets: {
      list: () => instance()?.ui?.targets?.list(),
      callTool: (source, name, args) => instance()?.bridge?.(NAMESPACE, [name], source).call(name, args),
    },
    onFailure: (code) => logger?.warn(LOG.statusNoticeFailed, code),
  })
  return store.onChange((after, before, { ownerApprovedTaskId } = {}) => {
    if (after.tasks === before.tasks) return
    // What the owner follows: each task, or each step of a running procedure instead of its derived status.
    const units = (doc) => doc.tasks.flatMap((task) => unitsOf(task).map((unit) => (unit === task ? task : { id: unit.id, status: unit.status, title: STATUS_NOTICE.stepTitle(task, unit) })))
    const prior = new Map(units(before).map((unit) => [unit.id, unit.status]))
    const changed = units(after).filter(({ id, status }) => (
      Object.hasOwn(STATUS_NOTICE.label, status) && prior.has(id) && prior.get(id) !== status
      && !(reviewsInPanel && status === STATUS.awaitingReview)
      && !(id === ownerApprovedTaskId && prior.get(id) === STATUS.awaitingReview && status === STATUS.done)
    ))
    if (changed.length === 0) return
    notify({
      message: [STATUS_NOTICE.heading(changed.length), ...changed.map(STATUS_NOTICE.line)].join(STATUS_NOTICE.separator),
      important: changed.some((task) => task.status === STATUS.awaitingReview),
    })
  })
}

const FEEDBACK_SOURCE = NAMESPACE + ':feedback'
/** Projected questions only: a task's linked one (C04) is already a card of its own Session's, never shown twice. */
const requestOf = (unit) => {
  const hook = pendingHook(unit)
  return hook?.kind === HOOK.feedback && !hook.native && linkedCard(hook) === undefined ? hook.requestId : undefined
}
/** Each pending owner question of a task or of a step of its running procedure (a step is blocked like a task). */
const questionsOf = ({ tasks }) => tasks.flatMap((task) => unitsOf(task).flatMap((unit) => (requestOf(unit) ? [{ task, unit, cardId: requestOf(unit) }] : [])))

const questionOf = ({ task, unit }, id) => ({ id, header: task.title, question: unit.block.reason, ...unit.block.hook.question })
/** Each projected question carries the task's CURRENT Project id (Q10): core's waiting deck filters it per viewer. */
const cardsOf = (doc) => questionsOf(doc).map((found) => ({
  cardId: found.cardId, askedAt: found.unit.block.createdAt ?? found.task.updatedAt, question: questionOf(found, found.cardId),
  projectId: found.task.project_id,
  // A question escalated for a Task's request is that Task's to hear (exchanges.js ownerAnswered): its manager is not woken.
  ...(found.unit.block.escalates === undefined ? {} : { direct: true }),
}))

/**
 * What the deck shows of a board: its cards, and the Project each task is in. Core places a task Session's own
 * card by that Project too, and hears of a move only here.
 */
const deckView = (doc) => JSON.stringify([cardsOf(doc), doc.tasks.map(({ id, project_id }) => [id, project_id])])

function feedbackProvider(store, now) {
  return {
    list: () => [],
    onChange: (fn) => store.onChange((after, before) => {
      if (after.tasks !== before.tasks && deckView(after) !== deckView(before)) fn()
    }),
    questions: {
      list: () => cardsOf(store.read()),
      async onAnswer({ cardId, questionId, selected, custom }) {
        if (cardId !== questionId || typeof cardId !== 'string' || !Array.isArray(selected) || (!selected.length && !custom?.trim())) return
        await store.change((doc) => {
          // A closed, replaced or already resolved block is not a current question; replay is a no-op.
          const found = questionsOf(doc).find((item) => item.cardId === cardId)
          if (!found) return {}
          // Core calls after durable admission, or at once for a `direct` question, whose Task this write tells.
          const answered = answeredBlock(doc, found.task.id, found.unit.id, now(), { selected, custom })
          return { doc: found.unit.block.escalates === undefined ? answered : ownerLifted(answered, found.task.id) }
        })
      },
    },
  }
}

/**
 * The owner's reviews as question cards in core's waiting deck (the owner, 2026-12-11: the Review card
 * behaves exactly like the question card). Each pending review (a task's own, or a procedure step's) is
 * one projected question: its facts and current roster in the detail, and two options, Accept (a task's final
 * review; Approve for a step's) and Send back (the owner, 2026-12-15, review-card-reply v2), worded in the owner's
 * UI language (src/language.js; the review's own text stays as written). The question requires a
 * choice and Send back needs text (core's general flags), so one send from DSH's composer carries the choice and
 * the text: Accept approves with the text as optional feedback, Send back sends the review back with it as the
 * owner's instruction. It is decided only when core's answer reply is admitted (core calls `onAnswer`), from the
 * decision its label names in any language; any other answer is refused. A refusal (a worker running, the review
 * replaced) throws, so core gives the answer back and keeps the card pending.
 */
const REVIEW_SOURCE = NAMESPACE + ':review'
const reviewDetail = ({ review, sessions }, copy) => {
  const D = copy.detail
  return [
    D.whatToReview + D.line + review.whatToReview,
    D.howToVerify + D.line + review.howToVerify,
    ...(sessions.length ? [D.sessions + D.line + sessions.map(D.item).join(D.line)] : []),
  ].join(D.paragraph)
}
/** Each pending review with its current roster: `{task, review, step?, sessions}` (a step's own workers only). */
function pendingReviews(doc, stateOf) {
  return doc.tasks.flatMap((task) => {
    const review = reviewOf(task)
    const bindings = activeBindings(doc, task.id)
    const roster = (list) => list.map((binding) => ({ sessionId: binding.sessionId, title: binding.title, state: stateOf(binding) }))
    return [
      ...(review ? [{ task, review, sessions: roster(bindings) }] : []),
      ...stepReviews(task).map(({ id, name, review_record: { id: reviewId, kind, whatToReview, howToVerify } }) => ({
        task, review: { id: reviewId, kind, whatToReview, howToVerify }, sessions: roster(bindings.filter((binding) => binding.stepId === id)),
        step: { id, name, stage: task.procedure.stage + 1, stages: task.procedure.stages.length },
      })),
    ]
  })
}
/** Which accept label a review's card carries: `step` (Approve) for a procedure step's review, else `final` (Accept). */
const REVIEW_KIND = Object.freeze({ final: 'final', step: 'step' })
const kindOf = ({ step }) => (step ? REVIEW_KIND.step : REVIEW_KIND.final)
const reviewCard = (found, copy) => ({
  cardId: found.review.id,
  askedAt: found.task.updatedAt,
  // Q10: current task Project, never an issue-time snapshot; a move moves the row's viewer scope live.
  projectId: found.task.project_id,
  question: {
    id: found.review.id, header: found.task.title,
    question: found.step ? copy.question.step(found.step) : copy.question.final,
    detail: reviewDetail(found, copy),
    options: [{ label: copy.option[kindOf(found)] }, { label: copy.option.sendBack, [REVIEW_CARD.needsNoteField]: true }],
    [REVIEW_CARD.choiceRequiredField]: true,
  },
})

/** `error` with the owner-facing `reason` core keeps on the given-back answer (REVIEW_CARD.refusedField). */
const withReason = (error, reason) => Object.assign(error, { [REVIEW_CARD.refusedField]: reason })
/** Why the board refused `found`'s decision, from the refusal it threw (code and details), in `words` (a copy's `refused`). */
function refusedReason(error, found, words) {
  const refused = refusalValue(error)
  const session = (id) => found.sessions.find((item) => item.sessionId === id)?.title || id
  if (refused.code === CODE.reviewSessionBusy) return words.busy(session(refused.sessionId), refused.state)
  if (refused.code === CODE.reviewUnavailable) return words.unreachable(session(refused.sessionId))
  if (refused.code === CODE.stale) return words.stale
  // refusalValue files a code the board does not list under board-unavailable; the reason names the code thrown.
  return words.other(typeof error?.code === 'string' ? error.code : refused.code)
}

/** Accept (a step's Approve) approves with the note as optional feedback; Send back sends the review back with it as the reason. */
const approveWith = (service, decision, found, note) => service.approve({ ...decision, expectedVersion: found.task.version, ...(note ? { feedback: note } : {}) })
const sendBackWith = (service, decision, found, note) => service.sendBack({ ...decision, feedback: note })
const DECISION = REVIEW_CARD.decision
const DECIDE = Object.freeze({ [DECISION.accept]: approveWith, [DECISION.sendBack]: sendBackWith })
/**
 * Per review kind, each known label → its stable decision key, from every language's copy: an answer is decided by
 * what the card showed when it was sent, whatever the language is now (a card open before a language change, or
 * one shown with the earlier Chinese-only labels: 接受, 批准, 退回). A kind takes only its own accept label.
 */
const DECISION_OF_LABEL = Object.freeze(Object.fromEntries(Object.values(REVIEW_KIND).map((kind) => [kind, new Map(
  Object.values(REVIEW_CARD.copy).flatMap(({ option }) => [[option[kind], DECISION.accept], [option.sendBack, DECISION.sendBack]]),
)])))
/** The decision key of one review answer's `selected` (exactly one known label of `found`'s kind), or undefined. */
const decisionOf = (found, selected) => (selected?.length === 1 ? DECISION_OF_LABEL[kindOf(found)].get(selected[0]) : undefined)

/** Tells the deck when what `cards()` answers has changed; a language change rewords every card, which is a card change too. */
const cardChanges = (cards, onBoard, language) => (fn) => {
  let last = JSON.stringify(cards())
  const recheck = () => {
    const next = JSON.stringify(cards())
    if (next === last) return
    last = next
    fn()
  }
  const offBoard = onBoard(recheck)
  const offLanguage = language.onChange(recheck)
  return () => { offBoard(); offLanguage() }
}

function reviewQuestionProvider({ store, onBoard, stateOf, owner, language }) {
  const copy = () => REVIEW_CARD.copy[language.read()]
  const cards = () => {
    const words = copy()
    return pendingReviews(store.read(), stateOf).map((found) => reviewCard(found, words))
  }
  return {
    list: () => [],
    onChange: cardChanges(cards, onBoard, language),
    questions: {
      list: cards,
      async onAnswer({ cardId, questionId, selected, custom }) {
        // A review already decided or replaced is no longer listed: a replay is a no-op.
        const found = pendingReviews(store.read(), stateOf).find(({ review }) => review.id === cardId && cardId === questionId)
        if (!found) return
        // An unbound board cannot decide: refused (core gives the answer back with the reason), never a silent no-op.
        const service = owner()
        const { refused } = copy()
        if (!service) throw withReason(Object.assign(new Error(CODE.unavailable), { code: CODE.unavailable }), refused.boardUnavailable)
        const decision = { taskId: found.task.id, reviewId: found.review.id }
        const note = custom?.trim() || undefined
        const key = decisionOf(found, selected)
        try {
          // Core admits only an answer the card's own rules take (a choice; Send back with a reason); anything else is refused.
          if (!key || (key === DECISION.sendBack && !note)) throw Object.assign(new Error(CODE.invalidInput), { code: CODE.invalidInput })
          await DECIDE[key](service, decision, found, note)
        } catch (error) {
          throw withReason(error, refusedReason(error, found, refused))
        }
      },
    },
  }
}

/**
 * The owner's permission for an archive that a parent session asked for (project-service.js reclaimChild): Allow or Decline, with
 * words if they like. The answer is the board's to act on, so it comes here at once (`direct`) and the parent hears the outcome.
 */
const ARCHIVE_SOURCE = NAMESPACE + ':archive'
const ARCHIVE_DECISION_OF = new Map(Object.values(ARCHIVE_CARD.copy).flatMap(({ option }) => Object.entries(option).map(([decision, label]) => [label, decision])))
function archiveCard({ project, unfinished }, doc, copy) {
  const parentId = parentIdOf(project)
  const { id, at } = project.archiveRequest
  const titles = unfinished.slice(0, ARCHIVE_CARD.shown).map(({ title }) => '- ' + title)
  const more = unfinished.length - titles.length
  return {
    cardId: id, askedAt: at, projectId: parentId, direct: true,
    question: {
      id, header: project.name, question: copy.question,
      detail: [copy.detail(parentId === PROJECT.defaultId ? ARCHIVE_CARD.main : projection(doc).path(parentId)), ...titles, ...(more > 0 ? [copy.more(more)] : [])].join('\n'),
      options: [{ label: copy.option.allow }, { label: copy.option.decline }],
      [REVIEW_CARD.choiceRequiredField]: true,
    },
  }
}
function archiveQuestionProvider({ store, onBoard, owner, language }) {
  const copy = () => ARCHIVE_CARD.copy[language.read()]
  const cards = () => {
    const doc = store.read()
    return archiveRequests(doc, projectSessionArchived).map((found) => archiveCard(found, doc, copy()))
  }
  return {
    list: () => [],
    onChange: cardChanges(cards, onBoard, language),
    questions: {
      list: cards,
      async onAnswer({ cardId, questionId, selected, custom }) {
        // One already decided, or gone with its Project, is no longer listed: a replay is a no-op.
        if (cardId !== questionId || !cards().some((card) => card.cardId === cardId)) return
        const decision = selected?.length === 1 ? ARCHIVE_DECISION_OF.get(selected[0]) : undefined
        try {
          const service = owner()
          if (!service) throw Object.assign(new Error(CODE.unavailable), { code: CODE.unavailable })
          if (!decision) throw Object.assign(new Error(CODE.invalidInput), { code: CODE.invalidInput })
          await service.decideArchive({ requestId: cardId, allow: decision === ARCHIVE_CARD.decision.allow, words: custom?.trim() || undefined })
        } catch (error) {
          throw withReason(error, copy().refused(typeof error?.code === 'string' ? error.code : CODE.unavailable))
        }
      },
    },
  }
}

/**
 * The panels on the bound core (`current()`); answers their disposers. Review cards follow binding and session-state
 * changes too (onBoard hears both), and `language` (src/language.js `profileLanguage`) words them.
 */
export function registerPanels({ instance, current, store, onBoard, stateOf, now, logger, owner, language = UNSET_LANGUAGE }) {
  const reviews = instance.waiting?.register(REVIEW_SOURCE, reviewQuestionProvider({ store, onBoard, stateOf, owner, language }))
  const feedback = instance.waiting?.register(FEEDBACK_SOURCE, feedbackProvider(store, now))
  const archives = instance.waiting?.register(ARCHIVE_SOURCE, archiveQuestionProvider({ store, onBoard, owner, language }))
  return [reviews, feedback, archives, watchStatusNotices({ store, instance: current, logger, reviewsInPanel: Boolean(reviews) })].filter(Boolean)
}
