/**
 * What to do next once the board has emptied (docs/design/empty-board-suggestions): one record on the board says
 * which emptying this is (`epoch`) and how far its one model request got. Pure rules first (what counts as empty,
 * which records may back a suggestion, what an answer is worth), then the runner that waits, asks and answers the page.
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
import { dataText } from './model.js'
import { isArchivedSession, projectArchiveKnown, projectSessionIdOf } from './project-handoff.js'
import { projection, visibleProjectIds } from './projects.js'

const { phase: PHASE, kind: KIND, sourceType: TYPE } = SUGGESTION
const IN_PROGRESS = Object.freeze([PHASE.pending, PHASE.running])

const hasSession = (project) => projectSessionIdOf(project) !== null

/** Whether some Project may be archived and nobody can tell: nothing is then shown or asked, since its records could not be told apart. */
const archiveUnread = (doc) => !projectArchiveKnown() && doc.projects.some(hasSession)

/**
 * Home's open tasks (archived Projects left out). While the archive is unread only those certain to show count (no session
 * on the way to them, so nothing to archive), and undefined says the rest decide; no open task anywhere is empty either way.
 */
function openCount(doc) {
  const unread = archiveUnread(doc)
  const open = doc.tasks.filter((task) => !isClosed(task))
  const shown = visibleProjectIds(projection(doc), unread ? hasSession : undefined)
  const count = open.filter((task) => shown.has(task.project_id)).length
  return unread && count === 0 && open.length > 0 ? undefined : count
}

const withState = (doc, epoch, phase, picks) => ({ ...doc, suggestions: { epoch, phase, ...(picks === undefined ? {} : { picks }) } })
const isAt = (doc, epoch, phase) => doc.suggestions?.epoch === epoch && doc.suggestions.phase === phase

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

const newestFirst = (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)

/**
 * The records a suggestion may rest on, newest first per kind: finished tasks of visible Projects, main's memos and
 * the visible Projects. `data` is all the model reads of one; `stamp` tells a later change of it; `project`
 * is the name of the Project it is or is in, the label's: never `name`, which beside a task's id reads as its title.
 */
function sourcesOf(doc) {
  const view = projection(doc)
  const shown = visibleProjectIds(view)
  const named = (kind, id, stamp, project, data) => ({ kind, id, stamp, project, data: { id, type: TYPE[kind], ...data } })
  return {
    tasks: doc.tasks.filter((task) => task.status === STATUS.done && shown.has(task.project_id)).toSorted(newestFirst)
      .map((task) => named(KIND.task, task.id, task.version, view.byId.get(task.project_id).name, { title: task.title, project: view.path(task.project_id) })),
    memos: doc.memos.toSorted(newestFirst).map((memo) => named(KIND.memo, memo.id, memo.updatedAt, undefined, { text: memo.text })),
    // Default Project is a place, not a purpose: it is never a source itself, only named as where a task is.
    projects: view.order.filter((project) => shown.has(project.id) && project.id !== PROJECT.defaultId)
      .map((project) => named(KIND.project, project.id, project.name, project.name, { path: view.path(project.id) })),
  }
}

/**
 * One request's input within the byte limit: the most recent work first, then the Projects; an entry that does not fit is
 * left out whole. Undefined without a finished task or a memo: Project names alone say nothing about what is next.
 */
function requestOf(doc, language) {
  const { tasks, memos, projects } = sourcesOf(doc)
  const system = SUGGESTION.system(language)
  const room = SUGGESTION.inputBytes - Buffer.byteLength(system)
  const dataOf = (sources) => ({ sources: sources.map((source) => source.data) })
  const fitted = (kept, candidates) => candidates.reduce((sources, source) => {
    const next = [...sources, source]
    return Buffer.byteLength(dataText(dataOf(next))) <= room ? next : sources
  }, kept)
  const evidence = fitted([], [...tasks.slice(0, SUGGESTION.recent.tasks), ...memos.slice(0, SUGGESTION.recent.memos)])
  if (evidence.length === 0) return undefined
  const sources = fitted(evidence, projects)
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
function standingPicks(doc, picks = []) {
  const { tasks, memos, projects } = sourcesOf(doc)
  const known = new Map([...tasks, ...memos, ...projects].map((source) => [source.id, source]))
  return picks.map((pick, index) => ({ pick, index, source: known.get(pick.sourceId) }))
    .filter(({ pick, source }) => source !== undefined && source.stamp === pick.stamp)
}

/** `doc` with an answered round closed on the picks that still stand. */
function answered(doc, epoch, picks) {
  const standing = standingPicks(doc, picks).map(({ pick }) => pick)
  return standing.length > 0 ? withState(doc, epoch, PHASE.ready, standing) : withState(doc, epoch, PHASE.none)
}

/**
 * The runner of one board binding. `mainModel()`: the provider and model main runs on now; `managerSessionId()`: main's
 * Session; `language`: src/language.js, used until a page has said which language it shows; `changed()`: tells the
 * pages to read again. `on(event, fn)`: DSH's events. Returns the page's `read` and the binding's `dispose`.
 */
export function createSuggestions({ store, model, mainModel, managerSessionId, language, changed, on, logger }) {
  let disposed = false
  /** The round being waited for and its timer; the round being asked about and its abort. */
  let waiting
  let asking
  let shownLanguage
  const checks = new Set()
  const failed = (error) => logger.warn(LOG.suggestionsFailed, error?.code ?? error?.name)

  function stopWaiting() {
    clearTimeout(waiting?.timer)
    waiting = undefined
  }

  /** Keep the timer and the request to the stored round: a task that opened, or a newer round, ends both. */
  function follow() {
    const doc = store.read()
    if (waiting !== undefined && !isAt(doc, waiting.epoch, PHASE.pending)) stopWaiting()
    if (asking !== undefined && !isAt(doc, asking.epoch, PHASE.running)) {
      asking.abort.abort()
      asking = undefined
    }
    // An archive that cannot be read holds the round; becoming readable is a service event, which comes back here.
    if (disposed || waiting !== undefined || doc.suggestions?.phase !== PHASE.pending || archiveUnread(doc)) return
    const { epoch } = doc.suggestions
    const timer = setTimeout(() => void ask(epoch).catch(failed), SUGGESTION.debounceMs)
    timer.unref?.()
    waiting = { epoch, timer }
  }

  /** What a due round asks and whom, with the phase it moves to; anything that throws here fails the round, which nothing else would settle. */
  function prepared(doc) {
    try {
      const request = requestOf(doc, shownLanguage ?? language.read())
      if (request === undefined) return { phase: PHASE.none }
      const route = mainModel()
      if (SUGGESTION.meteredProviders.includes(route?.provider)) return { phase: PHASE.none }
      return { phase: route === undefined ? PHASE.failed : PHASE.running, route, request }
    } catch (error) {
      failed(error)
      return { phase: PHASE.failed }
    }
  }

  async function ask(epoch) {
    let route
    let request
    await store.change((doc) => {
      if (disposed || !isAt(doc, epoch, PHASE.pending)) return {}
      if (archiveUnread(doc)) {
        // The archive went away during the wait: hold the round again, as follow does.
        stopWaiting()
        return {}
      }
      const next = prepared(doc)
      ;({ route, request } = next)
      return { doc: withState(doc, epoch, next.phase) }
    })
    // Only a durable `running` of this round, still standing after the queue, is sent.
    if (disposed || !isAt(store.read(), epoch, PHASE.running)) return
    const abort = new AbortController()
    asking = { epoch, abort }
    let picks
    try { picks = picksOf(await model.complete(route, request, abort.signal), request.sources) } catch (error) {
      if (!abort.signal.aborted) failed(error)
    }
    if (disposed) return
    await store.change((doc) => {
      if (!isAt(doc, epoch, PHASE.running)) return {}
      return { doc: picks === undefined ? withState(doc, epoch, PHASE.failed) : answered(doc, epoch, picks) }
    })
  }

  /** An archive change is no board write: commit what it did to the record, if anything. */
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

  /**
   * The page's read: only main's own page (`sessionId`) gets it, and every answer is checked against the board as it is
   * now, so a click reads again and trusts what stands. `active`: nothing to show (a task is open, or visibility unknown).
   */
  function read({ sessionId, language: shown }) {
    if (!nonblank(sessionId) || sessionId !== managerSessionId()) throw refusal(CODE.notManager)
    if (nonblank(shown)) shownLanguage = languageOf(shown)
    reconcile()
    const doc = store.read()
    const { epoch = SUGGESTION.firstEpoch, phase = PHASE.active, picks } = doc.suggestions ?? {}
    const answer = (word, items = []) => ({ ok: true, epoch, phase: word, items })
    if (archiveUnread(doc) || openCount(doc) !== 0) return answer(PHASE.active)
    // A board that can no longer be written never settles its round.
    if (IN_PROGRESS.includes(phase)) return answer(store.canWrite() ? SUGGESTION.loading : PHASE.failed)
    if (phase !== PHASE.ready) return answer(phase)
    const items = standingPicks(doc, picks).map(({ pick, index, source: { kind, id, project } }) => ({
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
      stopWaiting()
      archiveChanged()
    }),
    on(HOST.sessionArchived, archiveChanged), on(HOST.sessionUnarchiving, ({ sessionId }) => awaitUnarchived(sessionId)),
  ]
  // A request left running by an earlier binding or a crash may have been paid for: failed, never sent again.
  void store.change((doc) => (doc.suggestions?.phase === PHASE.running ? { doc: withState(doc, doc.suggestions.epoch, PHASE.failed) } : {}))
    .then(follow).catch(failed)

  return Object.freeze({
    read,
    dispose() {
      disposed = true
      for (const release of releases) release()
      for (const timer of checks) clearTimeout(timer)
      stopWaiting()
      asking?.abort.abort()
    },
  })
}
