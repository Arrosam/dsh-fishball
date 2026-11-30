/**
 * The Fishball notice for new rows of the "Waiting for you" panel (the user, 2026-11-29: once an
 * item needs the user's answer, push a Fishball notice).
 *
 * It watches the panel's feed (questions.js `createQuestionCards`): Fishball's own ask_user
 * questions, the only rows there are (the user, 2026-11-30: a managed session's question, plan
 * review or permission request is never a row; Fishball asks the user itself). A row is what the
 * panel draws: one per pending question.
 *
 * - One notice per feed change (a multi-question card is filed in one write).
 * - No re-notify: rows pending when the notices start, or already announced, are never announced
 *   again while their card stays open, even if a row leaves and comes back.
 *   Exception (the user, 2026-11-30): a Fishball question whose answer DSH did not deliver comes back
 *   with that answer (`returnedAnswers`, stamped `returnedAt`) and is announced again, once per return.
 * - Where (the user, 2026-11-29): the hosted parent's DSH, or every connected target when there is
 *   no parent (standalone). One notice per destination DSH.
 */
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { codeOf } from '../events/diagnostics.js'
import { ASK_LOG, ASK_NOTICE, CARD_STATE } from './constants.js'

const openCards = (cards) => cards.filter((card) => card.state === CARD_STATE.open)

/** The panel's rows of a feed list: the same row split and title line the panel draws (fishball-ui client.asks.js). */
function rowsOf(cards) {
  return openCards(cards).flatMap((card) => card.questions.map((question) => {
    const returnedAt = card.returnedAnswers?.find(({ id }) => id === question.id)?.returnedAt
    const key = JSON.stringify([card.cardId, question.id, ...(returnedAt === undefined ? [] : [returnedAt])])
    return { card, key, title: question.header?.trim() || question.question }
  }))
}

/** embed-UI's notify refuses a message over its limit, so a long title is cut. */
function clipped(text) {
  const points = [...text]
  return points.length <= ASK_NOTICE.maxChars ? text : points.slice(0, ASK_NOTICE.maxChars - 1).join('') + ASK_NOTICE.ellipsis
}

const messageOf = (rows) => clipped(rows.length === 1 ? ASK_NOTICE.single(rows[0].title) : ASK_NOTICE.several(rows.length))

/**
 * @param {object} options
 * @param {{list(): object[], onChange(fn: Function): Function}} options.feed the panel's card feed
 * @param {{list(): {targets: object[]}|undefined, callTool(source: object, name: string, args: object): Promise<object>}} options.targets
 *   the target snapshot (`fishballInstance.ui.targets`) and a call through one target epoch's link
 * @param {{warn: Function}} [options.logger]
 * @returns {{close(): void}}
 */
export function createAskNotices({ feed, targets, logger }) {
  // Announced (or already pending) rows by key, with their card, kept while that card is open.
  let seen = new Map(rowsOf(feed.list()).map(({ key, card }) => [key, card.cardId]))
  let closed = false

  /** Where the rows are announced (the header). */
  function destinations() {
    const views = targets.list()?.targets ?? []
    const parent = views.find((view) => view.kind === SEAM_TARGETS.kind.parent)
    return parent !== undefined ? [parent] : views.filter((view) => view.state === SEAM_TARGETS.state.connected)
  }

  // A refusal (`disconnected`, a target without embed-UI) resolves rather than throws; both are only logged.
  async function send({ targetId, endpointEpoch }, rows) {
    try {
      const result = await targets.callTool({ targetId, endpointEpoch }, ASK_NOTICE.tool, { message: messageOf(rows), important: ASK_NOTICE.important })
      if (result?.ok !== true) logger?.warn(ASK_LOG.noticeFailed, result?.code)
    } catch (error) { logger?.warn(ASK_LOG.noticeFailed, codeOf(error)) }
  }

  function changed(cards = feed.list()) {
    if (closed) return
    const open = new Set(openCards(cards).map((card) => card.cardId))
    const fresh = rowsOf(cards).filter(({ key }) => !seen.has(key))
    seen = new Map([...seen].filter(([, cardId]) => open.has(cardId)))
    for (const { key, card } of fresh) seen.set(key, card.cardId)
    if (fresh.length > 0) for (const destination of destinations()) void send(destination, fresh)
  }

  const off = feed.onChange((cards) => changed(Array.isArray(cards) ? cards : undefined))
  return Object.freeze({
    close() {
      closed = true
      off()
    },
  })
}
