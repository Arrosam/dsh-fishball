import { randomBytes } from 'node:crypto'
import { canonicalBoardHost, connectorOrigin } from './embed.js'
import { HOST } from './constants.js'

const PROTOCOL = Object.freeze({ offer: 'board_embed_offer', redeem: 'board_embed_redeem', valid: 'board_embed_valid', heartbeatMs: 15_000, hosted: 'parent' })
const originOf = (url) => connectorOrigin(URL.parse(url)?.origin)
const identify = ({ targetId, endpointEpoch }) => JSON.stringify([targetId, endpointEpoch])
const resultOk = (reply) => reply?.ok === true

/** Only the already paired connector can exchange an offer-bound ticket. No host fetch or browser owner cookie. */
export function createEmbedAdmission({ instance, settings, base: effectiveBase }) {
  const offers = new Map()
  let tail = Promise.resolve()
  let disposed = false
  let queued = false
  const base = () => disposed ? null : effectiveBase()
  const allowed = (target) => {
    const origin = originOf(target.url)
    const grants = settings()
    return origin && (grants?.includes(origin) || (target.kind === PROTOCOL.hosted && grants == null)) ? origin : undefined
  }
  const targets = () => instance()?.ui?.targets?.list()?.targets ?? []
  const liveTarget = (offer) => targets().some((target) => identify(target) === identify(offer.target) && target.state === HOST.targetConnected && allowed(target) === offer.parentOrigin)
  const call = async (offer, method, args) => {
    try { return await instance()?.boardEmbed?.call(offer.target, method, args) } catch { return undefined }
  }
  const current = (offer) => !disposed && offers.get(identify(offer.target)) === offer && base() === offer.base && liveTarget(offer)
  function sync() {
    if (queued || disposed) return tail
    queued = true
    const run = tail.then(async () => {
      queued = false
      if (disposed) return
      const boardBase = base()
      for (const [key, offer] of offers) if (!current(offer)) {
        offers.delete(key)
        void call(offer, PROTOCOL.offer, { offerId: offer.id, parentOrigin: offer.parentOrigin, base: null })
      }
      if (!boardBase) return
      await Promise.all(targets().filter((target) => target.state === HOST.targetConnected).map(async (target) => {
        const parentOrigin = allowed(target)
        if (!parentOrigin || canonicalBoardHost(boardBase, { connectorOrigin: parentOrigin }) !== boardBase) return
        const key = identify(target)
        const offer = offers.get(key) ?? { id: randomBytes(16).toString('base64url'), target, parentOrigin, base: boardBase }
        const reply = await call(offer, PROTOCOL.offer, { offerId: offer.id, parentOrigin, base: boardBase })
        if (!disposed && resultOk(reply) && base() === boardBase && liveTarget(offer)) offers.set(key, offer)
      }))
    })
    tail = run.catch(() => {})
    return tail
  }
  const timer = setInterval(() => { void sync() }, PROTOCOL.heartbeatMs)
  timer.unref?.()
  return Object.freeze({ base, sync,
    allowParent: (parent) => [...offers.values()].some((offer) => offer.parentOrigin === parent && current(offer)),
    async redeem({ ticket, nonce, parentOrigin, base: requestedBase }) {
      const id = ticket.split('.')[0]
      const offer = [...offers.values()].find((item) => item.id === id && item.base === requestedBase && item.parentOrigin === parentOrigin && current(item))
      if (!offer) return undefined
      const reply = await call(offer, PROTOCOL.redeem, { ticket, nonce, parentOrigin, base: requestedBase, offerId: id })
      return resultOk(reply) && typeof reply.grantId === 'string' && current(offer) ? { offer, grantId: reply.grantId } : undefined
    },
    async valid(grant) {
      if (!current(grant.offer)) return false
      return resultOk(await call(grant.offer, PROTOCOL.valid, { grantId: grant.grantId, offerId: grant.offer.id })) && current(grant.offer)
    },
    close() {
      disposed = true
      clearInterval(timer)
      for (const offer of offers.values()) void call(offer, PROTOCOL.offer, { offerId: offer.id, parentOrigin: offer.parentOrigin, base: null })
      offers.clear()
    },
  })
}
