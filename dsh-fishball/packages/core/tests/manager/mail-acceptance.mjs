import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'

export const MAIL_WAKE_WINDOW = Object.freeze({ quietWindowSeconds: 1 })
const TEST = Object.freeze({
  held: { status: 'held' }, queued: { status: 'queued' }, pending: 'pending', admitted: 'admitted', settleMs: 10_000, pollMs: 25,
})

export async function assertMailAcceptance(f, notice, stopped, label) {
  // notify reports acceptance only. A Stop refuses reservation; an accepted key must
  // actually progress from pending to admitted before the idle/turn-count check.
  assert.deepEqual(await f.notify(notice), stopped ? TEST.held : TEST.queued, label + ': mail receipt')
  assert.equal(await f.delivery(notice), stopped ? null : TEST.pending, label + ': initial mail delivery')
  if (!stopped) assert.ok(await until(async () => await f.delivery(notice) === TEST.admitted, TEST.settleMs, TEST.pollMs), label + ': mail never admitted')
}
