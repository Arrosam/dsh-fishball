/**
 * What to do next once the board, or one Project, has emptied (docs/design/empty-board-suggestions): one record each says
 * which emptying this is (`epoch`) and how far its one model request got. Pure rules first (what counts as empty,
 * which records may back a suggestion, what an answer is worth), then the runner that waits, asks and answers the page.
 *
 * A scope is a Project's id. Default Project's is the whole board, as its page is; any other's is that Project with its
 * sub-Projects.
 *
 * At most one request per emptying: `running` is durable before anything is sent, and a `running` record found at
 * start is failed, never sent again. The host has no idempotent dispatch, so a crash may lose a round but not pay twice.
 */
import { Buffer } from 'node:buffer'
import { HOST } from './constants/host.js'
import { LOG } from './constants/presentation.js'
import { PROJECT } from './constants/projects.js'
import { STATUS, isClosed } from './constants/statuses.js'
import { SUGGESTION } from './constants/suggestions.js'
import { CODE } from './constants/transitions.js'
import { codePoints, isRecord, nonblank, refusal } from './input.js'
import { languageOf } from './language.js'
import { dataText, untilAbort } from './model.js'
import { isArchivedSession, projectArchiveKnown, projectSessionIdOf } from './project-handoff.js'
import { shortened } from './project-reclaim.js'
import { projection, visibleProjectIds } from './projects.js'
import { serialQueue } from './store.js'

const { phase: PHASE, kind: KIND, sourceType: TYPE } = SUGGESTION
const { defaultId: BOARD_SCOPE } = PROJECT
const IN_PROGRESS = Object.freeze([PHASE.pending, PHASE.running])

const hasSession = (project) => projectSessionIdOf(project) !== null

/** Whether some Project may be archived and nobody can tell: nothing is then shown or asked, since its records could not be told apart. */
const archiveUnread = (doc) => !projectArchiveKnown() && doc.projects.some(hasSession)

/**
 * Each scope's open tasks (archived Projects left out); an archived Project has no entry. While the archive is unread only
 * those certain to show count (no session on the way to them, so nothing to archive), and a scope without an entry waits
 * for the rest; no open task anywhere is an empty board either way.
 */
function openCounts(doc) {
  const unread = archiveUnread(doc)
  const open = doc.tasks.filter((task) => !isClosed(task))
  const view = projection(doc)
  const shown = visibleProjectIds(view, unread ? hasSession : undefined)
  const counts = new Map([...shown].map((id) => [id, 0]))
  const certain = open.filter((task) => shown.has(task.project_id))
  for (const task of certain) {
    for (let id = task.project_id; id !== null; id = view.byId.get(id).parent_project_id) counts.set(id, counts.get(id) + 1)
  }
  if (unread && certain.length === 0 && open.length > 0) counts.delete(BOARD_SCOPE)
  else counts.set(BOARD_SCOPE, certain.length)
  return counts
}

const stateOf = (doc, scope) => (scope === BOARD_SCOPE ? doc.suggestions : doc.projectSuggestions?.[scope])
function withState(doc, scope, epoch, phase, picks) {
  const state = { epoch, phase, ...(picks === undefined ? {} : { picks }) }
  return scope === BOARD_SCOPE ? { ...doc, suggestions: state } : { ...doc, projectSuggestions: { ...doc.projectSuggestions, [scope]: state } }
}
function isAt(doc, scope, epoch, phase) {
  const state = stateOf(doc, scope)
  return state?.epoch === epoch && state.phase === phase
}
/** The scopes with a record, the board first: its round is asked before those of the Projects that emptied with it. */
const recordedScopes = (doc) => [BOARD_SCOPE, ...Object.keys(doc.projectSuggestions ?? {})].filter((scope) => stateOf(doc, scope) !== undefined)

/**
 * One scope's record following its open tasks. Only a step from open to empty starts a round: a board first seen empty has
 * none to show, since nothing says it just emptied. A Project first seen empty gets no record: its page starts it (`read`).
 */
function tracked(doc, scope, open) {
  const state = stateOf(doc, scope)
  if (state === undefined) {
    if (open > 0) return withState(doc, scope, SUGGESTION.firstEpoch, PHASE.active)
    return scope === BOARD_SCOPE ? withState(doc, scope, SUGGESTION.firstEpoch, PHASE.none) : doc
  }
  if (open > 0) return state.phase === PHASE.active ? doc : withState(doc, scope, state.epoch, PHASE.active)
  return state.phase === PHASE.active ? withState(doc, scope, state.epoch + 1, PHASE.pending) : doc
}

/** `doc` without the records of deleted Projects. */
function withoutDeleted(doc) {
  const records = Object.entries(doc.projectSuggestions ?? {})
  const kept = records.filter(([scope]) => doc.projects.some(({ id }) => id === scope))
  return kept.length === records.length ? doc : { ...doc, projectSuggestions: Object.fromEntries(kept) }
}

/** `doc` with every record following its scope's open tasks (store.js bindClearing, so in the commit that changed them). */
export const trackClearing = (doc) => [...openCounts(doc)].reduce((next, [scope, open]) => tracked(next, scope, open), withoutDeleted(doc))

const newestFirst = (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)

/** What only a Project's own request reads: the fields of a brief, a task's latest report, each shortened. */
const recordOf = (fields) => Object.fromEntries(Object.entries(fields).filter(([, text]) => nonblank(text)).map(([name, text]) => [name, shortened(text, SUGGESTION.recordChars)]))
const briefOf = ({ brief = {} }) => recordOf(Object.fromEntries(PROJECT.brief.fields.map((field) => [field, brief[field]])))

/**
 * The records a suggestion of `scope` may rest on, newest first per kind: finished tasks of its visible Projects, main's
 * memos (the board's alone) and those Projects. `data` is all the model reads of one; `stamp` tells a later change of it; `project`
 * is the name of the Project it is or is in, the label's: never `name`, which beside a task's id reads as its title.
 */
function sourcesOf(doc, scope) {
  const view = projection(doc)
  const whole = scope === BOARD_SCOPE
  const visible = visibleProjectIds(view)
  const shown = whole ? visible : new Set(view.descendants(scope).filter((id) => visible.has(id)))
  const named = (kind, id, stamp, project, data) => ({ kind, id, stamp, project, data: { id, type: TYPE[kind], ...data } })
  return {
    tasks: doc.tasks.filter((task) => task.status === STATUS.done && shown.has(task.project_id)).toSorted(newestFirst)
      .map((task) => named(KIND.task, task.id, task.version, view.byId.get(task.project_id).name, { title: task.title, project: view.path(task.project_id), ...(whole ? {} : recordOf({ report: task.latestReport?.text })) })),
    memos: (whole ? doc.memos : []).toSorted(newestFirst).map((memo) => named(KIND.memo, memo.id, memo.updatedAt, undefined, { text: memo.text })),
    // Default Project is a place, not a purpose: it is never a source itself, only named as where a task is.
    projects: view.order.filter((project) => shown.has(project.id) && project.id !== PROJECT.defaultId)
      .map((project) => named(KIND.project, project.id, project.name, project.name, { path: view.path(project.id), ...(whole ? {} : briefOf(project)) })),
  }
}

/**
 * One request's input within the byte limit: a Project's own brief, the most recent work, then the other Projects; an entry
 * that does not fit is left out whole. Undefined without a finished task or a memo: Project names alone say nothing about what is next.
 */
function requestOf(doc, scope, language) {
  const { tasks, memos, projects } = sourcesOf(doc, scope)
  const own = projects.filter(({ id }) => id === scope)
  const system = SUGGESTION.system(language)
  const room = SUGGESTION.inputBytes - Buffer.byteLength(system)
  const dataOf = (sources) => ({ sources: sources.map((source) => source.data) })
  const fitted = (kept, candidates) => candidates.reduce((sources, source) => {
    const next = [...sources, source]
    return Buffer.byteLength(dataText(dataOf(next))) <= room ? next : sources
  }, kept)
  const evidence = fitted(own, [...tasks.slice(0, SUGGESTION.recent.tasks), ...memos.slice(0, SUGGESTION.recent.memos)])
  if (evidence.length === own.length) return undefined
  const sources = fitted(evidence, projects.filter((project) => !own.includes(project)))
  return { system, data: dataOf(sources), timeoutMs: SUGGESTION.timeoutMs, sources }
}

/** A usable title: one line within the bound that shows something, with no character the owner cannot see but the joiners its emoji or script needs; anything else is undefined. */
function titleOf(value) {
  if (!nonblank(value)) return undefined
  const title = value.trim().replace(SUGGESTION.titleSpaces, ' ')
  const usable = codePoints(title) <= SUGGESTION.titleChars.max && SUGGESTION.titleVisible.test(title)
    && !SUGGESTION.titleUnseen.test(title.replace(SUGGESTION.titleJoins, ''))
  return usable ? title : undefined
}

/**
 * `text` without the one code fence around it, if any. Never a regex: the text is the model's, and a pattern that
 * tries every split of a long run of whitespace holds the whole process (an unclosed fence took cubic time).
 */
function unfenced(text) {
  const { mark, language } = SUGGESTION.fence
  const whole = text.trim()
  if (whole.length < mark.length * 2 || !whole.startsWith(mark) || !whole.endsWith(mark)) return whole
  const body = whole.slice(mark.length, -mark.length)
  return (body.slice(0, language.length).toLowerCase() === language ? body.slice(language.length) : body).trim()
}

/** The answer's usable picks: an unusable one is dropped alone; an answer too long or of another shape throws. */
function picksOf(text, sources) {
  const invalid = () => refusal(SUGGESTION.invalidAnswer)
  if (text.length > SUGGESTION.answerChars) throw invalid()
  let answer
  try { answer = JSON.parse(unfenced(text)) } catch { throw invalid() }
  if (!isRecord(answer) || !Array.isArray(answer.suggestions)) throw invalid()
  const offered = new Map(sources.map((source) => [source.id, source]))
  const picks = new Map()
  for (const item of answer.suggestions) {
    const title = titleOf(item?.title)
    const source = offered.get(item?.sourceId)
    if (title !== undefined && source !== undefined && !picks.has(title)) picks.set(title, { title, sourceId: source.id, stamp: source.stamp })
  }
  return [...picks.values()].slice(0, SUGGESTION.picks)
}

/** The picks whose source is still there, visible and unchanged, each with its place in the record and that source. */
function standingPicks(doc, scope, picks = []) {
  const { tasks, memos, projects } = sourcesOf(doc, scope)
  const known = new Map([...tasks, ...memos, ...projects].map((source) => [source.id, source]))
  return picks.map((pick, index) => ({ pick, index, source: known.get(pick.sourceId) }))
    .filter(({ pick, source }) => source !== undefined && source.stamp === pick.stamp)
}

/** `doc` with an answered round closed on the picks that still stand. */
function answered(doc, scope, epoch, picks) {
  const standing = standingPicks(doc, scope, picks).map(({ pick }) => pick)
  return standing.length > 0 ? withState(doc, scope, epoch, PHASE.ready, standing) : withState(doc, scope, epoch, PHASE.none)
}

/**
 * The runner of one board binding. `mainModel()`: the provider and model main runs on now; `managerSessionId()`: main's
 * Session; `language`: src/language.js, used until a page has said which language it shows; `changed()`: tells the
 * pages to read again. `on(event, fn)`: DSH's events. Returns the page's `read` and the binding's `dispose`.
 */
export function createSuggestions({ store, model, mainModel, managerSessionId, language, changed, on, logger }) {
  let disposed = false
  /** Each scope's round being waited for and its timer; the one round being asked about and its abort. */
  const waiting = new Map()
  let asking
  /** One request at a time: a Project, its parents and the board can all empty with one task. */
  const requests = serialQueue()
  let shownLanguage
  const checks = new Set()
  const failed = (error) => logger.warn(LOG.suggestionsFailed, error?.code ?? error?.name)

  function stopWaiting(scope) {
    clearTimeout(waiting.get(scope)?.timer)
    waiting.delete(scope)
  }
  const stopAllWaiting = () => { for (const scope of [...waiting.keys()]) stopWaiting(scope) }

  /** Keep the timers and the request to the stored rounds: a task that opened, or a newer round, ends both. */
  function follow() {
    const doc = store.read()
    for (const [scope, { epoch }] of [...waiting]) if (!isAt(doc, scope, epoch, PHASE.pending)) stopWaiting(scope)
    if (asking !== undefined && !isAt(doc, asking.scope, asking.epoch, PHASE.running)) {
      asking.abort.abort()
      asking = undefined
    }
    // An archive that cannot be read holds the rounds; becoming readable is a service event, which comes back here.
    if (disposed || archiveUnread(doc)) return
    for (const scope of recordedScopes(doc)) {
      const { epoch, phase } = stateOf(doc, scope)
      if (waiting.has(scope) || phase !== PHASE.pending) continue
      const timer = setTimeout(() => void requests(() => ask(scope, epoch)).catch(failed), SUGGESTION.debounceMs)
      timer.unref?.()
      waiting.set(scope, { epoch, timer })
    }
  }

  /** What a due round asks and whom, with the phase it moves to; anything that throws here fails the round, which nothing else would settle. */
  function prepared(doc, scope) {
    try {
      const request = requestOf(doc, scope, shownLanguage ?? language.read())
      if (request === undefined) return { phase: PHASE.none }
      const route = mainModel()
      if (SUGGESTION.meteredProviders.includes(route?.provider)) return { phase: PHASE.none }
      return { phase: route === undefined ? PHASE.failed : PHASE.running, route, request }
    } catch (error) {
      failed(error)
      return { phase: PHASE.failed }
    }
  }

  async function ask(scope, epoch) {
    let route
    let request
    await store.change((doc) => {
      if (disposed || !isAt(doc, scope, epoch, PHASE.pending)) return {}
      if (archiveUnread(doc)) {
        // The archive went away during the wait: hold the round again, as follow does.
        stopWaiting(scope)
        return {}
      }
      const next = prepared(doc, scope)
      ;({ route, request } = next)
      return { doc: withState(doc, scope, epoch, next.phase) }
    })
    // Only a durable `running` of this round, still standing after the queue, is sent.
    if (disposed || !isAt(store.read(), scope, epoch, PHASE.running)) return
    const abort = new AbortController()
    asking = { scope, epoch, abort }
    let picks
    // Raced with its abort: an ended round must not keep the next one's request waiting (`requests`).
    try { picks = picksOf(await untilAbort(abort.signal, () => model.complete(route, request, abort.signal)), request.sources) } catch (error) {
      if (!abort.signal.aborted) failed(error)
    }
    if (disposed) return
    await store.change((doc) => {
      if (!isAt(doc, scope, epoch, PHASE.running)) return {}
      return { doc: picks === undefined ? withState(doc, scope, epoch, PHASE.failed) : answered(doc, scope, epoch, picks) }
    })
  }

  /** An archive change is no board write: commit what it did to the records, if anything. */
  function reconcile() {
    const doc = store.read()
    if (!disposed && store.canWrite() && trackClearing(doc) !== doc) void store.change(() => ({})).catch(failed)
  }
  function archiveChanged() {
    if (disposed) return
    reconcile()
    follow()
    changed()
  }
  /** DSH only announces that a session is about to leave the archive: look again until it has. */
  function awaitUnarchived(sessionId, left = SUGGESTION.unarchiveCheck.times) {
    const timer = setTimeout(() => {
      checks.delete(timer)
      if (left > 1 && isArchivedSession(sessionId)) awaitUnarchived(sessionId, left - 1)
      else archiveChanged()
    }, SUGGESTION.unarchiveCheck.ms)
    timer.unref?.()
    checks.add(timer)
  }

  /** The scope of the page on `sessionId`: main's is the board, a Project session's its Project; undefined for any other. */
  function scopeOf(sessionId) {
    if (!nonblank(sessionId)) return undefined
    return sessionId === managerSessionId() ? BOARD_SCOPE : store.read().projects.find((project) => projectSessionIdOf(project) === sessionId)?.id
  }

  /** The first round of a Project that was already empty when suggestions came to it. */
  function begin(scope) {
    void store.change((doc) => (stateOf(doc, scope) === undefined ? { doc: withState(doc, scope, SUGGESTION.firstEpoch, PHASE.pending) } : {})).catch(failed)
  }

  /**
   * The page's read: only main's own page or a Project's (`sessionId`) gets it, and every answer is checked against the board
   * as it is now, so a click reads again and trusts what stands. `active`: nothing to show (a task is open, the Project is
   * archived, or visibility unknown). An empty Project with finished tasks and no record gets its round here, from its page
   * alone, so that a board with many such Projects does not ask for all of them at once.
   */
  function read({ sessionId, language: shown }) {
    const scope = scopeOf(sessionId)
    if (scope === undefined) throw refusal(CODE.notManager)
    if (nonblank(shown)) shownLanguage = languageOf(shown)
    reconcile()
    const doc = store.read()
    const state = stateOf(doc, scope)
    const { epoch = SUGGESTION.firstEpoch, phase = scope === BOARD_SCOPE ? PHASE.active : PHASE.none, picks } = state ?? {}
    const answer = (word, items = []) => ({ ok: true, epoch, phase: word, items })
    if (archiveUnread(doc) || openCounts(doc).get(scope) !== 0) return answer(PHASE.active)
    if (state === undefined && scope !== BOARD_SCOPE && store.canWrite() && sourcesOf(doc, scope).tasks.length > 0) {
      begin(scope)
      return answer(SUGGESTION.loading)
    }
    // A board that can no longer be written never settles its round.
    if (IN_PROGRESS.includes(phase)) return answer(store.canWrite() ? SUGGESTION.loading : PHASE.failed)
    if (phase !== PHASE.ready) return answer(phase)
    const items = standingPicks(doc, scope, picks).map(({ pick, index, source: { kind, id, project } }) => ({
      index, title: pick.title, source: { kind, id, ...(project === undefined ? {} : { project }) },
    }))
    return items.length > 0 ? answer(PHASE.ready, items) : answer(PHASE.none)
  }

  const releases = [
    store.bindClearing(trackClearing), store.onChange(follow),
    // The language a page last showed holds until the owner changes DSH's own setting.
    language.onChange(() => { shownLanguage = undefined }),
    // DSH's registry coming up (or going) is what makes the archive readable: no poll is needed. The wait starts again, since
    // the time before it was not known to be empty.
    on(HOST.serviceEvent, (name) => {
      if (name !== HOST.workspaceRegistry) return
      stopAllWaiting()
      archiveChanged()
    }),
    on(HOST.sessionArchived, archiveChanged), on(HOST.sessionUnarchiving, ({ sessionId }) => awaitUnarchived(sessionId)),
  ]
  // A request left running by an earlier binding or a crash may have been paid for: failed, never sent again.
  void store.change((doc) => ({
    doc: recordedScopes(doc).filter((scope) => stateOf(doc, scope).phase === PHASE.running)
      .reduce((next, scope) => withState(next, scope, stateOf(doc, scope).epoch, PHASE.failed), doc),
  }))
    .then(follow).catch(failed)

  return Object.freeze({
    read,
    dispose() {
      disposed = true
      for (const release of releases) release()
      for (const timer of checks) clearTimeout(timer)
      stopAllWaiting()
      asking?.abort.abort()
    },
  })
}
