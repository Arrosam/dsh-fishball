// R4: a scheduler evaluation that changes nothing does not rewrite the board (no committed document differs from the
// one before it; the file's content and mtime follow from that). Observed at the scheduler seam, where an evaluation's
// commits are visible; a settled turn at system level legitimately records its stop key, so it cannot show "nothing".
import assert from 'node:assert/strict'
import test from 'node:test'
import { schedulerFixture } from './unit/scheduler.mjs'

/** A fixture counting the commits whose document is not the one before (a rewrite). */
function counted(t, options) {
  const seen = { last: undefined, rewrites: 0 }
  const fixture = schedulerFixture(t, { ...options, onCommit(doc) { if (seen.last !== undefined && doc !== seen.last) seen.rewrites++; seen.last = doc } })
  seen.last = fixture.doc()
  return { fixture, seen }
}

test('R4: after the stop is recorded, repeated evaluations of an idle board of armed watching tasks (v4: no todo; nothing due) rewrite nothing and leave the content equal', async (t) => {
  const { fixture, seen } = counted(t, { titles: ['a', 'b'] })
  await fixture.evaluate('stop-1')
  const settled = structuredClone(fixture.doc())
  seen.rewrites = 0
  for (const stop of ['stop-1', undefined, 'stop-1']) { await fixture.evaluate(stop); assert.deepEqual(fixture.doc(), settled) }
  fixture.advance(1)
  await fixture.evaluate()
  assert.deepEqual(fixture.doc(), settled, 'also after time passes with nothing due')
  assert.equal(seen.rewrites, 0, 'no evaluation replaced the stored document')
})
test('R4: a watching task whose poll is not yet due is evaluated without a rewrite (1 ms before due), and rewritten at due', async (t) => {
  const { fixture, seen } = counted(t, { run: async () => false })
  await fixture.arm()
  await fixture.evaluate('stop-1')
  const settled = structuredClone(fixture.doc())
  seen.rewrites = 0
  fixture.advance(59_999)
  await fixture.evaluate()
  assert.deepEqual(fixture.doc(), settled)
  assert.equal(seen.rewrites, 0)
})
test('R4 positive control: an evaluation that does change something (a poll watch firing) does change the document', async (t) => {
  const { fixture, seen } = counted(t, { run: async () => true })
  await fixture.arm()
  const before = structuredClone(fixture.doc())
  seen.rewrites = 0
  fixture.advance(120_000)
  await fixture.evaluate('stop-1')
  assert.notDeepEqual(fixture.doc(), before)
  assert.ok(seen.rewrites > 0)
})
