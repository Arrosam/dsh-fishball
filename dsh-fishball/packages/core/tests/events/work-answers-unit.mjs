/**
 * EVT-WORK-ANSWERS: who may still answer a worker's request, and whether the owner gave the worker to Fishball, as the ledger alone
 * tells it (from the final review of 2026-12-24, section 9: nothing else guarded these four conditions).
 * - A request lost with a turn that failed is still open, so its owner (main, or the task whose worker raised it) may answer it,
 *   main also when a task holds that worker by now; one the owner's Stop discarded, or withdrawn from its lane, stays unanswerable.
 * - A handover makes a session main's under any address of that DSH, only while no later task work explains it, and never through a
 *   handover on another DSH.
 *
 * Level: unit (core's real createWorkAnswers over ledger records written here). Techniques: DT (why the request left its lane x whose
 * it is; where and when the handover came), BVA (the handover just before, at and after the end of the worker's last task).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { STATE } from '../../contracts/constants.js'
import { EVENT_TYPE } from './constants.mjs'
import { eventsModule } from './unit-fakes.mjs'

const { createWorkAnswers } = await eventsModule('answers.js')
const { WORK_ROUTE } = await eventsModule('constants.js')

const ID = 'EVT-WORK-ANSWERS'
const TARGET = Object.freeze({ own: 'fbtest-dsh', other: 'fbtest-other-dsh' })
const EPOCH = Object.freeze({ before: 'fbtest-address-1', now: 'fbtest-address-2' })
const WORKER = 'fbtest-worker'
const REQUEST = 'fbtest-request'
const OFFER = REQUEST + '.r1'
const TASK = Object.freeze({ taskId: 'fbtest-task', bindingId: 'fbtest-binding' })
/** Main's records name no task. */
const MAIN = null
const AT = Object.freeze({ raised: 1_000, taskEnded: 2_000, now: 5_000 })
/** Why a request is not on its lane any more: its ledger standing, and whether it may still be answered. */
const LEFT = Object.freeze([
  ['lost with a turn that failed', { state: STATE.discarded, reason: 'claim-turn-ended' }, true],
  ['discarded by the owner\'s Stop', { state: STATE.discarded, reason: 'user-stopped' }, false],
  ['withdrawn from its lane', { state: STATE.discarded, reason: 'delivery-retired' }, false],
])

const answersOver = (...records) => createWorkAnswers({ ledger: { records: () => records }, now: () => AT.now })
const raised = (route, standing) => ({
  key: 'fbtest-key-request', eventId: 'fbtest-event-request', sequence: 1, receivedAt: AT.raised, ...standing, [WORK_ROUTE.field]: route,
  event: {
    type: EVENT_TYPE.permission, at: AT.raised, sourceSessionId: WORKER, source: { targetId: TARGET.own, endpointEpoch: EPOCH.now },
    offer: { offerId: OFFER, revision: 1 }, payload: { approvalId: REQUEST },
  },
})
const handedOver = ({ targetId = TARGET.own, endpointEpoch = EPOCH.now, at }) => ({
  key: 'fbtest-key-handover', eventId: 'fbtest-event-handover', sequence: 2, receivedAt: at, state: STATE.admitted, [WORK_ROUTE.field]: MAIN,
  event: { type: EVENT_TYPE.handover, at, sourceSessionId: WORKER, source: { targetId, endpointEpoch } },
})
const worker = Object.freeze({ targetId: TARGET.own, endpointEpoch: EPOCH.now, sessionId: WORKER })

export function registerWorkAnswersUnitCases() {
  for (const [why, standing, answerable] of LEFT) {
    caseTest(ID, 'DT main, ' + why, 'a request main was handed, ' + why + ' → main may ' + (answerable ? 'still answer it, also when a task holds that worker by now' : 'not answer it'), () => {
      assert.equal(answersOver(raised(MAIN, standing)).heldByMain({ ...worker, requestId: REQUEST }), answerable)
    })
    caseTest(ID, 'DT task, ' + why, 'a request of the task\'s worker, ' + why + ' → the task may ' + (answerable ? 'still' : 'not') + ' answer it', () => {
      assert.equal(answersOver(raised(TASK, standing)).check({ ...TASK, ...worker, requestId: REQUEST, offerId: OFFER }).ok, answerable)
    })
  }
  for (const [name, handover, counts] of [
    ['after the task, same address', { at: AT.taskEnded + 1 }, true],
    ['after the task, an earlier address of that DSH', { at: AT.taskEnded + 1, endpointEpoch: EPOCH.before }, true],
    ['as the task ended', { at: AT.taskEnded }, false],
    ['before the task ended', { at: AT.taskEnded - 1 }, false],
    ['after the task, another DSH', { at: AT.taskEnded + 1, targetId: TARGET.other }, false],
  ]) {
    caseTest(ID, 'BVA handover ' + name, 'the worker was handed over ' + name + ' → ' + (counts ? 'it is main\'s' : 'that handover does not make it main\'s'), () => {
      assert.equal(answersOver(handedOver(handover)).handedOverSince({ ...worker, since: AT.taskEnded }), counts)
    })
  }
}
