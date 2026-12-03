/** Amenity rows join the existing owner-only asks feed; their sources own persistence and writes. */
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
    list: () => [...sources.values()].flatMap((rows) => rows),
    questions: () => [...questionSources].flatMap(([source, provider]) => provider.list().map((card) => ({ ...card, source }))),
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
