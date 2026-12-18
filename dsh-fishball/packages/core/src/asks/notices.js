/**
 * The Fishball notice for new rows of the "Waiting for you" panel (the user, 2026-11-29: once an
 * item needs the user's answer, push a Fishball notice).
 *
 * One row per pending question, plus rows contributed by amenities. Managed session questions
 * and permissions still go to Fishball, not to this panel.
 *
 * - One notice per feed change (a multi-question card is filed in one write).
 * - No re-notify: rows pending when the notices start, or already announced, are never announced
 *   again while their card stays open, even if a row leaves and comes back.
 *   Exception (the user, 2026-11-30): a Fishball question whose answer DSH did not deliver comes back
 *   with that answer (`returnedAnswers`, stamped `returnedAt`) and is announced again, once per return.
 * - Where (the user, 2026-11-29): the hosted parent's DSH, or every connected target when there is
 *   no parent (standalone). One notice per destination DSH.
 */
import { createNotifyTransport } from 'fishball-shared/notify-transport'
import { ASK_LOG, ASK_NOTICE, CARD_STATE } from './constants.js'

const openCards = (cards) => cards.filter((card) => card.state === CARD_STATE.open)

/** The panel's rows of a feed list: the same row split and title line the panel draws (fishball-ui client.asks.js). */
function rowsOf(cards) {
  return openCards(cards).flatMap((card) => card.questions.map((question) => {
    const returnedAt = card.returnedAnswers?.find(({ id }) => id === question.id)?.returnedAt
    const key = JSON.stringify([card.cardId, question.id, ...(returnedAt === undefined ? [] : [returnedAt])])
    return { group: card.cardId, key, title: question.header?.trim() || question.question }
  }))
}

/**
 * @param {object} options
 * @param {{list(): object[], onChange(fn: Function): Function, openStored?(): object[]}} options.feed the panel's card feed;
 *   `openStored`: its open cards also when not listed now (questions.js), remembered rather than announced again
 * @param {{list(): {targets: object[]}|undefined, callTool(source: object, name: string, args: object): Promise<object>}} options.targets
 *   the target snapshot (`fishballInstance.ui.targets`) and a call through one target epoch's link
 * @param {{warn: Function}} [options.logger]
 * @returns {{close(): void}}
 */
export function createAskNotices({ feed, targets, logger }) {
  let closed = false
  const notify = createNotifyTransport({ targets, onFailure: (code) => logger?.warn(ASK_LOG.noticeFailed, code) })

  // Seed each source from its current snapshot. Loading persisted rows is not an arrival.
  function watchRows(initial, several = ASK_NOTICE.severalItems) {
    let seen = new Map(initial.map(({ key, group }) => [key, group]))
    return (rows, open = new Set(rows.map(({ group }) => group))) => {
      if (closed) return
      const fresh = rows.filter(({ key }) => !seen.has(key))
      seen = new Map([...seen].filter(([, group]) => open.has(group)))
      for (const { key, group } of fresh) seen.set(key, group)
      if (fresh.length > 0) notify({
        message: fresh.length === 1 ? ASK_NOTICE.single(fresh[0].title) : several(fresh.length),
        important: ASK_NOTICE.important,
      })
    }
  }

  // Cards the feed keeps but does not list now (`openStored`, C01: a task's card while the board's port is away) stay
  // known and open: listing them at the port's registration, or again after a board reload, is not an arrival.
  const stored = () => feed.openStored?.() ?? []
  const changed = watchRows([...rowsOf(feed.list()), ...rowsOf(stored())], ASK_NOTICE.several)
  const off = feed.onChange((value) => {
    const cards = Array.isArray(value) ? value : feed.list()
    changed(rowsOf(cards), new Set(openCards([...cards, ...stored()]).map(({ cardId }) => cardId)))
  })
  return Object.freeze({ watchRows, close() { closed = true; off() } })
}
