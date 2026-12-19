/**
 * Amenity rows join the existing owner-only asks feed; their sources own persistence and writes. Rows and provider
 * questions may name their owning Project (`projectId`); the optional viewer reads filter by the Q10 scope: main
 * (undefined viewer or `kind:'all'`) sees everything including main-only (unscoped) rows and `p_default`; a Project
 * subtree sees only rows/questions of its own or descendant Projects; task/none sees nothing. No-argument reads stay
 * the global feed the frame carries (each row/card keeps its `projectId` for the client to scope).
 */
import { viewerScopeIncludes, viewerScopeOf } from './question-shape.js'
import { QUESTION_CARD } from './constants.js'
const MISUSE = Object.freeze({
  provider: 'waiting rows require a source and a list/onChange provider',
  taken: (source) => `waiting rows already registered: ${source}`,
})
const noticeRows = (rows) => rows.map(({ id, title }) => ({ key: id, group: id, title }))

export function createWaitingRows({ watchRows }) {
  const sources = new Map()
  const questionSources = new Map()
  const listeners = new Set()
  const changed = () => { for (const fn of [...listeners]) fn() }

  return Object.freeze({
    list: (viewer) => {
      const scope = viewerScopeOf(viewer)
      if (scope.kind === QUESTION_CARD.viewerScope.none) return []
      return [...sources.values()].flatMap((rows) => rows).filter((row) => viewerScopeIncludes(scope, row.projectId))
    },
    questions: (viewer) => {
      const scope = viewerScopeOf(viewer)
      if (scope.kind === QUESTION_CARD.viewerScope.none) return []
      return [...questionSources].flatMap(([source, provider]) => provider.list().map((card) => ({ ...card, source })))
        .filter((card) => viewerScopeIncludes(scope, card.projectId))
    },
    questionSource: (source) => questionSources.get(source),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    register(source, provider) {
      if (!source || typeof source !== 'string' || typeof provider?.list !== 'function' || typeof provider?.onChange !== 'function'
          || (provider.questions !== undefined && (typeof provider.questions?.list !== 'function' || typeof provider.questions?.onAnswer !== 'function'))) {
        throw new TypeError(MISUSE.provider)
      }
      if (sources.has(source)) throw new Error(MISUSE.taken(source))
      const list = () => provider.list().map((row) => ({ ...row, source }))
      const initial = list()
      const notice = watchRows(noticeRows(initial))
      sources.set(source, initial)
      if (provider.questions) questionSources.set(source, provider.questions)
      const off = provider.onChange(() => {
        const rows = list()
        sources.set(source, rows)
        notice(noticeRows(rows))
        changed()
      })
      changed()
      let active = true
      return () => {
        if (!active) return
        active = false
        sources.delete(source)
        questionSources.delete(source)
        off()
        changed()
      }
    },
  })
}
