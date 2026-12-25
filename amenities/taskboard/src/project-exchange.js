/**
 * A Project asks a related Project a question, and searches related Projects (docs/design/project-exchange, main path).
 * Related: its ancestors up to Default Project (main) and its descendants. A sibling, another branch and the Project
 * itself are refused here, from the caller's trusted scope and the committed tree, never from what the model says.
 *
 * Question and answer are kept in one board list beside the tasks and go to the other session as ordinary board facts:
 * core's queue wakes it, and its message is never the owner's (its source is the board's). Nothing here reads or
 * changes a task, so the other Project's board stays as it is.
 */
import { EXCHANGE, SEARCH } from './constants/project-exchange.js'
import { HOST } from './constants/host.js'
import { ID } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { FACT_RECIPIENT } from './constants/scheduling.js'
import { CODE } from './constants/transitions.js'
import { newId } from './board-context.js'
import { actionArgs, checkFields, invalid, nonblank, refusal } from './input.js'
import { parentIdOf } from './project-reclaim.js'
import { notStarted } from './project-start.js'
import { isHidden } from './project-handoff.js'
import { projectById, requireSeen } from './projects.js'
import { withNotice } from './tasks.js'

/** A board without a question yet has no list. */
const exchangesOf = (doc) => doc.projectExchanges ?? []

function ancestorIds(doc, id) {
  const ids = []
  for (let at = id; at !== PROJECT.defaultId; ids.push(at)) at = parentIdOf(projectById(doc, at))
  return ids
}

/** What `other` is to `own`, or undefined for a Project it may neither ask nor search. */
function relationOf(doc, own, other) {
  if (ancestorIds(doc, own).includes(other)) return SEARCH.relation.ancestor
  return ancestorIds(doc, other).includes(own) ? SEARCH.relation.descendant : undefined
}

function relatedProject(doc, own, id) {
  const project = projectById(doc, id, 'projectId')
  if (relationOf(doc, own, id) === undefined) throw refusal(CODE.projectNotRelated, 'projectId', undefined, { hint: EXCHANGE.hint })
  return project
}

const folded = (text) => text.toLowerCase()

/** The part of `text` around its first match of `q`, or undefined without one. */
function excerptOf(text, q) {
  const plain = text.normalize(SEARCH.normalForm)
  const wanted = folded(q.normalize(SEARCH.normalForm))
  const index = folded(plain).indexOf(wanted)
  if (index < 0) return undefined
  const before = [...plain.slice(0, index)].length
  const start = Math.max(0, before - Math.max(0, Math.floor((SEARCH.excerptChars - [...wanted].length) / 2)))
  return [...plain].slice(start, start + SEARCH.excerptChars).join('')
}

/** The searchable texts of a Project's own records. The stored owner's words are left out: the conversation has the original. */
function boardRecords(doc, { id, brief }) {
  const { kind } = SEARCH
  const briefOf = (record, source, at) => SEARCH.briefFields.map((field) => ({ text: record?.[field], at, source: { ...source, field } }))
  const tasks = doc.tasks.filter((task) => task.project_id === id).flatMap((task) => {
    const source = { kind: kind.task, taskId: task.id, title: task.title, status: task.status }
    return [
      { text: task.title, at: task.updatedAt, source: { ...source, field: SEARCH.titleField } },
      ...briefOf(task, source, task.createdAt),
      ...(task.additions ?? []).map(({ text, at }) => ({ text, at, source: { ...source, field: SEARCH.additionField } })),
      { text: task.latestReport?.text, at: task.latestReport?.at, source: { ...source, field: SEARCH.reportField } },
    ]
  })
  return [...briefOf(brief, { kind: kind.project }, brief?.createdAt), ...tasks].filter(({ text }) => nonblank(text))
}

/**
 * @param {{board: object, instance: () => object|undefined, archived: (project: object) => boolean}} options
 *   `archived`: a Project's live archive state. An archived one, and all below it, is not there for its relatives.
 */
export function createProjectExchange({ board, instance, archived }) {
  const endOf = ({ id, name }) => ({ id, name })

  /** The related Project `id` as one that can be asked or searched as active. */
  const activeProject = (doc, own, id) => requireSeen(doc, relatedProject(doc, own, id), 'projectId', own, archived)

  const ask = ({ projectId, text }, own) => board.write((doc, at) => {
    const to = activeProject(doc, own, projectId)
    if (notStarted(to)) throw refusal(CODE.projectSessionUnavailable, 'projectId')
    const exchange = { id: newId(ID.projectExchange), from: endOf(projectById(doc, own)), to: endOf(to), question: text, askedAt: at }
    const { id, from } = exchange
    return {
      doc: withNotice({ ...doc, projectExchanges: [...exchangesOf(doc), exchange] }, {
        noticeId: EXCHANGE.notice.question + id, taskIds: [], wake: true, text: EXCHANGE.questionText(exchange),
        // The asked conversation's row; the asking one has its own from the tool call, so the answer names none.
        [EXCHANGE.meta]: { id, from, to: exchange.to }, recipient: FACT_RECIPIENT.project, projectId: to.id,
      }),
      exchangeId: id, from, to: exchange.to, state: EXCHANGE.state.waiting,
    }
  })

  const answer = ({ exchangeId, text }, own) => board.write((doc, at) => {
    const exchanges = exchangesOf(doc)
    const index = exchanges.findIndex(({ id, to, answer: given }) => id === exchangeId && to.id === own && given === undefined)
    if (index < 0) throw refusal(CODE.notFound, 'exchangeId')
    const exchange = { ...exchanges[index], answer: text, answeredAt: at }
    return {
      doc: withNotice({ ...doc, projectExchanges: exchanges.with(index, exchange) }, {
        noticeId: EXCHANGE.notice.answer + exchangeId, taskIds: [], wake: true, text: EXCHANGE.answerText(exchange),
        recipient: FACT_RECIPIENT.project, projectId: exchange.from.id,
      }),
      exchangeId, state: EXCHANGE.state.answered,
    }
  })

  async function conversation({ id }) {
    const messages = await instance()[HOST.projectSessions].conversation(id)
    return messages.map(({ seq, at, speaker, text }) => ({ text, at, source: { kind: SEARCH.kind.conversation, speaker, seq } }))
  }

  return Object.freeze({
    /** taskboard_project_exchange; `scope`: the caller's trusted Project. */
    async projectExchange(args, scope) {
      actionArgs(args, EXCHANGE.args)
      if (!nonblank(args.text)) invalid('text')
      return args.action === EXCHANGE.action.ask ? ask(args, scope.projectId) : answer(args, scope.projectId)
    },
    /** taskboard_project_search. */
    async projectSearch(args, scope) {
      checkFields(args, SEARCH.args)
      const { q, projectId, scope: wanted = SEARCH.scope.active } = args
      if (!Object.values(SEARCH.scope).includes(wanted)) invalid('scope')
      if (q !== undefined && !nonblank(q)) invalid('q')
      const doc = board.read()
      const own = scope.projectId
      const active = wanted === SEARCH.scope.active
      if (projectId !== undefined) (active ? activeProject : relatedProject)(doc, own, projectId)
      const found = doc.projects.filter((project) => {
        const relation = relationOf(doc, own, project.id)
        return (projectId === undefined || project.id === projectId)
          && (active ? relation !== undefined && !isHidden(doc, project, own, archived) : relation === SEARCH.relation.descendant && isHidden(doc, project, own, archived))
      })
      const projects = found.map((project) => ({ ...endOf(project), relation: relationOf(doc, own, project.id) }))
      if (q === undefined) return { ok: true, projects }
      const records = await Promise.all(found.map(async (project) => [...boardRecords(doc, project), ...await conversation(project)]
        .map((record) => ({ ...record, project: endOf(project) }))))
      const hits = records.flat().filter(({ text, source }) => ![text, source.title].some((shown) => SEARCH.secret.test(shown))).flatMap(({ text, at, source, project }) => {
        const excerpt = excerptOf(text, q)
        return excerpt === undefined ? [] : [{ project, source, at, excerpt }]
      }).sort((a, b) => b.at - a.at)
      return {
        ok: true, notice: SEARCH.notice, projects, total: hits.length,
        excerpts: hits.slice(0, SEARCH.excerpts).map((hit) => ({ ...hit, at: new Date(hit.at).toISOString() })),
      }
    },
    /** The owner's page: one question with its answer, for its row in either conversation. */
    readExchange(id) {
      const exchange = exchangesOf(board.read()).find((item) => item.id === id)
      if (exchange === undefined) throw refusal(CODE.notFound)
      return { ok: true, exchange }
    },
  })
}
