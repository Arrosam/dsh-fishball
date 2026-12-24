/**
 * A stand-in of the question cards' `approvals` port (SPEC "Seams of core for unit tests": createQuestionCards({approvals})):
 * what is live is this object's `requests`, and a case ends, changes or moves a request by naming the reason in `states`.
 * The real port runs in ../approval-card-system.test.mjs. The SPEC's words and shared fixtures of the approval card are here.
 */
import assert from 'node:assert/strict'
import { ASSESSED } from '../support/live-requests.mjs'
import { SOURCE } from '../support/targets-oracle.mjs'
import { answerWorld, cardOf } from './composer.mjs'
import { FIXTURE } from './constants.mjs'
import { json } from './world.mjs'

/** The SPEC's words (B1–B13). */
export const CARD = Object.freeze({
  questionId: 'approval', allow: 'Allow once', reject: 'Reject',
  reasonMax: 160, rejectMax: 500,
  accepted: Object.freeze({ ok: true, queued: true, closed: true }),
  notClicked: 'approve-not-clicked',
  refusal: Object.freeze({ expired: 'expired' }),
  gone: Object.freeze({ ended: 'request-ended', changed: 'request-changed', moved: 'request-moved', unreadable: 'request-unreadable' }),
  blocked: Object.freeze({ incomplete: 'request-incomplete', hidden: 'request-hidden' }),
  proof: Object.freeze({
    required: 'user-approval-required', invalid: 'user-approval-invalid', unknown: 'user-approval-unknown', notGiven: 'user-approval-not-given',
    used: 'user-approval-used', otherRequest: 'user-approval-other-request', project: 'user-approval-project-card', outdated: 'user-approval-outdated',
  }),
  grantNeedsLow: 'grant-needs-low-risk',
  /** SPEC-3 C3, C4: a rejection the connector did not get, and the one upgrade notice in either language. */
  undelivered: 'rejection-undelivered',
  upgradeNotice: /旧批准与自动放行规则已停用|Previous approvals and automatic rules are disabled/,
})
/** The upgrade notices among listed `cards`, and the other cards. */
export const upgradeNotices = (cards) => cards.filter(({ questions }) => questions.some(({ question, notice }) => notice === true && CARD.upgradeNotice.test(question)))
export const besidesUpgrade = (cards) => { const notices = upgradeNotices(cards); return cards.filter((card) => !notices.includes(card)) }
/** The options every approval card has, in order (B4). */
export const OPTIONS = Object.freeze([Object.freeze({ label: CARD.allow, approve: true }), Object.freeze({ label: CARD.reject, needsNote: true })])

const APPROVAL_ID = 'apr_' + 'a'.repeat(32)
export const REF = Object.freeze({ offer: APPROVAL_ID + '.r1', other: 'apr_' + 'b'.repeat(32) + '.r1', prompt: 'fbtest-prompt-1', unknown: 'apr_' + 'f'.repeat(32) + '.r1' })
/** One live request as `approvals.find` answers it (B4's object without `reason`). */
export const requestOf = (ref, more = {}) => {
  const prompt = ref === REF.prompt
  return {
    targetId: SOURCE.a.targetId, endpointEpoch: SOURCE.a.endpointEpoch, target: SOURCE.a.name, sessionId: 'fbtest-worker-1', title: 'FBTEST worker title',
    requestId: prompt ? ref : ref.replace(/\.r\d+$/, ''), ...(prompt ? {} : { offerId: ref }), toolName: 'bash', at: 1_700_000_000_000, assessment: structuredClone(ASSESSED.high), ...more,
  }
}

export function approvalPort() {
  const port = {
    requests: new Map([REF.offer, REF.other, REF.prompt].map((ref) => [ref, requestOf(ref)])),
    /** requestId → the reason it can no longer be allowed; `now`: as the live read finds it, `listed`: as the list already knows it. */
    now: new Map(), listed: new Map(),
    finds: [], checks: [], rejects: [], rejecting: async () => undefined, failing: false,
    /** The request of `ref` is over (changed, moved …) both live and in what the list shows. */
    gone(ref, reason) { const { requestId } = port.requests.get(ref); port.now.set(requestId, reason); port.listed.set(requestId, reason) },
  }
  port.approvals = {
    async find(ref, issuer) {
      port.finds.push({ ref, issuer })
      const approval = port.requests.get(ref)
      return approval === undefined ? { ok: false, reason: 'request-not-found' } : { ok: true, approval: structuredClone(approval) }
    },
    async check(approval, issuer) {
      port.checks.push({ approval, issuer })
      if (port.failing) throw new Error('fbtest: the live check failed')
      return port.now.get(approval.requestId)
    },
    stateOf: (approval) => port.listed.get(approval.requestId),
    /**
     * SPEC-3 C3's re-read after a rejection that did not arrive: whether the request is over (unreadable is not). The contract names no
     * such member: core calls it, and its answer here (a Promise of a boolean) is assumed from C3's words.
     */
    async over(approval) { return [CARD.gone.ended, CARD.gone.changed, CARD.gone.moved].includes(port.now.get(approval.requestId)) },
    async reject(approval, text) { port.rejects.push({ approval: structuredClone(approval), text }); return port.rejecting() },
  }
  return port
}

export const GOOD_REASON = 'FBTEST upload the test report'
/** The exact approval form of ask_user (B1). */
export const form = (requestRef = REF.offer, reason = GOOD_REASON) => ({ approval: { requestRef, reason } })
/** One answer of the approval question; `clicked` as given (undefined: left out). */
export const picked = (selected, custom, clicked) => ({ id: CARD.questionId, selected, ...(custom === undefined ? {} : { custom }), ...(clicked === undefined ? {} : { clicked }) })
export const allowed = (custom) => picked([CARD.allow], custom, true)
export const rejected = (custom) => picked([CARD.reject], custom)
/** The connector call of a request, as the gate names it to `useApproval`, and the caller main's bridge adds. */
export const calling = ({ sessionId, requestId, offerId }) => ({ sessionId, requestId, ...(offerId === undefined ? {} : { offerId }) })
export const mainCaller = ({ targetId, endpointEpoch }) => ({ targetId, endpointEpoch })

/** The question cards over a real table (./composer.mjs answerWorld) with the stand-in port; `port: null` leaves the port out. */
export async function approvalWorld(t, { port = approvalPort(), cards = {} } = {}) {
  const store = {}
  const w = await answerWorld(t, { wrapTable: (table) => (store.table = table), cards: { ...(port === null ? {} : { approvals: port.approvals }), ...cards } })
  const cardOfId = (cardId) => w.questions.list().find((card) => card.cardId === cardId)
  return Object.assign(w, {
    port, card: cardOfId,
    table: () => store.table,
    /** Files one approval card; answers its cardId. */
    async approve(ref = REF.offer, reason = GOOD_REASON) {
      const out = await w.file(form(ref, reason))
      assert.equal(typeof out?.cardId, 'string', 'ask_user answers a cardId: ' + json(out))
      return out.cardId
    },
    /** The call is refused: it throws, no card is added, no copy of an image is made. Answers the error. */
    async refusedFile(input, note) {
      const before = json(w.questions.list())
      let error
      try { await w.questions.toolFor(FIXTURE.managerSession).execute(input) } catch (caught) { error = caught }
      assert.ok(error instanceof Error, note + ': the call is refused')
      assert.equal(json(w.questions.list()), before, note + ': no card is stored')
      return error
    },
    /**
     * One send of `answer` to the card, refused as {ok: false, …expected}; nothing is queued and the card stays as it was, but for
     * `unavailable` when the send is what core learns that from (its version may then change too).
     */
    async refusedSend(cardId, answer, expected, note, unavailable) {
      const before = structuredClone(cardOfId(cardId))
      const queued = w.queue.pending().length
      const out = await w.submit([cardOf(cardId, answer)])
      assert.deepEqual({ ok: out.ok, ...Object.fromEntries(Object.keys(expected).map((key) => [key, out[key]])) }, { ok: false, ...expected }, note + ': ' + json(out))
      assert.equal(w.queue.pending().length, queued, note + ': nothing is queued')
      if (unavailable === undefined) return assert.equal(json(cardOfId(cardId)), json(before), note + ': the card is as it was')
      const { version: _now, ...after } = cardOfId(cardId)
      const { version: _then, ...kept } = before
      assert.deepEqual(after, { ...kept, approval: { ...kept.approval, unavailable } }, note + ': the card is ' + unavailable)
    },
    /** Files, answers and has DSH admit one allow; answers {cardId, questionId, request}. */
    async approved(ref = REF.offer, custom) {
      const cardId = await w.approve(ref)
      await w.send([cardOf(cardId, allowed(custom))])
      return { cardId, questionId: CARD.questionId, request: w.port.requests.get(ref) }
    },
    /** The one-shot approval of `proof` for `request` as it is assessed live, by main on that request's own target epoch unless `caller` is given. */
    use: ({ cardId, questionId }, request, { give = false, caller = mainCaller(request), assessment = request.assessment } = {}) => w.questions.useApproval({ cardId, questionId }, calling(request), give, caller, assessment),
  })
}
