/** The next steps on the scripted Home (SUG "界面"): test suggestions as the route lists them, its answers, and the tab that reads them. */
import { board, boardTab } from '../view/page.mjs'
import { SUG, SUG_VIEW } from './names.mjs'

const { phase: PHASE, kind: KIND } = SUG
/** Test data: one suggestion of each kind of source, as the route lists them. */
const LONG = 'fbtest a long suggestion title that has to wrap on a narrow board 需要换行的很长的建议标题 '.repeat(2).trim().slice(0, 120)
export const ITEM = Object.freeze({
  task: Object.freeze({ index: 0, title: 'fbtest check the result', source: Object.freeze({ kind: KIND.task, id: 't_fbtest_source', project: 'fbtest Alpha' }) }),
  memo: Object.freeze({ index: 1, title: LONG, source: Object.freeze({ kind: KIND.memo, id: 'm_fbtest_source' }) }),
  project: Object.freeze({ index: 1, title: 'fbtest look at Beta', source: Object.freeze({ kind: KIND.project, id: 'p_fbtest_source', project: 'fbtest Beta' }) }),
})
export const reply = (phase, items = [], epoch = 3) => ({ status: 200, json: { ok: true, epoch, phase, items } })
export const READY = reply(PHASE.ready, [ITEM.task, ITEM.memo])

/** The two lines a press quotes: the step, then its source (`name`: a Project's name or the memo word) in the page's language. */
export const quoteLines = (item, name, lang = 'en') => [item.title, '— ' + [SUG_VIEW.title[lang], name, item.source.id].join(' · ')]
export const buttonsOf = (tab) => tab.byAttr(SUG_VIEW.hook)
/** The tab on `frame` (default: main's Home on an empty board); `tab.next` is what the route answers from now on. */
export async function home(c, { next = READY, frame = board([]), open = null, ...options } = {}) {
  const tab = await boardTab(c, { open, ...options })
  tab.next = next
  tab.answer(SUG.route, (call) => (typeof tab.next === 'function' ? tab.next(call) : tab.next))
  await tab.deliver(frame)
  return tab
}
