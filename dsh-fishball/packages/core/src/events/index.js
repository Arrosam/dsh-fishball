/**
 * fishball-core's events module (task F-INTERCEPT; wake queue card D): the interception service K3
 * freezes as `fishballInstance.events` (`packages/core/contracts/events.d.ts`), core's acceptance
 * ledger and the connector's producer of Fishball's one wake queue (design §6.4;
 * docs/design/wake-queue).
 *
 * Composition only; the wiring mounts it in core's rows. The ports are injected so the module stays
 * independent of the link (F-LINK), of how an event is framed for the model (the X9 pipeline,
 * F-FACADE) and of the queue and its driver, which alone decide when Fishball is woken:
 * - `table`: the ledger's KvTable, from `openLedger(ctx, storageDomain)`;
 * - `link.ack(receipts, source)`: `inbox_ack` (K1) through the link of `source`'s target epoch,
 *   and `link.live(source)`, whether that epoch is current (MULTI-1: the target collection);
 * - `fishball.enqueueWake(input)`: core's wake-queue port (`CoreWakeInput`, contracts/index.d.ts);
 *   it resolves once the occurrence is durably recorded; `fishball.enqueueForTask(taskId, input)` the same on a
 *   task's own lane, `fishball.enqueueForProject(projectId, input, taskId)` on a Project's lane (PS1-WORKER: a task
 *   without its own Session), and `fishball.ownerOf(event)` the task owning the event's worker (W03, delivery.js header);
 * - `fishball.present(event)`: the model-facing content blocks of one event;
 * - `logger`: the background log (R-INT-09);
 * - `now`: the clock in epoch milliseconds (default `Date.now`), for ledger retention.
 *
 * Order of use (confirmed by Fishball 2026-11-14): the wiring calls `recover()` once after app
 * ready, when the Fishball DSH's plugins have registered, because an open record is offered again
 * only to a plugin that is registered (R-INT-04); then `intake(event, source)` for every polled
 * event of the target epoch `source` (MULTI-1). The queue's driver reads connector items through
 * `wakeSource` only once `recover()` resolved. `close()` before the ledger's owner closes it.
 */
import { createWorkAnswers } from './answers.js'
import { createDelivery } from './delivery.js'
import { createInterception } from './interception.js'
import { createLedger } from './ledger.js'
import { createRegistry } from './registry.js'

export { openLedger, messageIdOf, recordKeyOf } from './ledger.js'
export { INTERCEPT, LEDGER, REASON, STATE, TEXT } from '../../contracts/constants.js'
export { DISPATCH } from './constants.js'
export { CONNECTOR_WAKE } from './wake.js'

/**
 * @returns {{service: object, intake: Function, recover: Function, retire: Function, sweepSoon: Function,
 *   close: Function, wakeSource: object, republish: Function, answers: object}} `service` is the K3
 *   `FishballInstanceEvents` value (`fishballInstance.events`); `wakeSource` the queue driver's view of connector
 *   items; `republish()` queues records whose owner could not be read before (delivery.js); `answers` a task's
 *   answer check (answers.js).
 */
export function createEvents({ table, link, fishball, logger, now = Date.now }) {
  const ledger = createLedger(table, now)
  const registry = createRegistry({ logger })
  const delivery = createDelivery({
    ledger, logger, live: (source) => link.live(source), retiredEpoch: (source) => link.retired?.(source) === true,
    enqueueWake: (input) => fishball.enqueueWake(input),
    enqueueForTask: (taskId, input) => fishball.enqueueForTask(taskId, input),
    enqueueForProject: (projectId, input, taskId) => fishball.enqueueForProject(projectId, input, taskId),
    ownerOf: (event) => fishball.ownerOf?.(event) ?? null,
    uncertain: (event) => fishball.uncertain?.(event) === true,
    present: (event, answerable) => fishball.present(event, answerable),
    recheck: () => fishball.recheck?.(),
    now,
  })
  return Object.freeze({
    ...createInterception({ ledger, registry, delivery, link, logger }),
    republish: delivery.republish,
    answers: createWorkAnswers({ ledger, now, sameDsh: link.sameDsh }),
  })
}
