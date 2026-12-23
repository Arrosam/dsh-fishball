/**
 * Settles each answer of `workerData` on a unit board (./unit.mjs) in a thread of its own, so that a parser which holds the
 * event loop can be stopped by the test. Posts per answer {phase, titles, blockedMs}: the longest time, from the moment the
 * model answered, in which the thread ran nothing else.
 */
import { performance } from 'node:perf_hooks'
import { mock } from 'node:test'
import { parentPort, workerData } from 'node:worker_threads'
import { spin } from 'fishball-test-helpers/wait'
import { SUG } from './names.mjs'
import { openUnit } from './unit.mjs'

const u = await openUnit(mock.timers)
for (const text of workerData) {
  let answer
  u.answer = () => new Promise((resolve) => { answer = resolve })
  await u.empty()
  await u.pass(SUG.emptyMs)
  let blockedMs = 0
  let last = performance.now()
  answer(text)
  while (u.record().phase === SUG.stored.running) {
    await spin()
    const now = performance.now()
    blockedMs = Math.max(blockedMs, now - last)
    last = now
  }
  const { phase, items } = await u.read()
  parentPort.postMessage({ phase, titles: items.map((item) => item.title), blockedMs })
}
await u.stop()
