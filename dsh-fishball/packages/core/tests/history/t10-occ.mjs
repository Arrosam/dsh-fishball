/**
 * HT-V2-OCC: ARCHITECTURE.md §2.10 I6, re-review of 8ca8ea3e item 10. "A nested tool dispatch travels with its
 * root by occurrence (the root call's own event), never by a log-wide tool-call id." DSH lets a model reuse a
 * tool-call id in a later turn, so two program steps can share one id: one whose root call the compaction covered
 * (archived) and one in a retained turn (carried). Oracle, from the requirements only:
 * - the archive (coverage → projection) holds the compacted send once and never the retained send;
 * - the successor (successorEvents) carries exactly the retained root's own dispatches (by their source seqs in
 *   the SeqMap), and no copy of the compacted send;
 * - the successor is storable (DSH's stored-V4 check) and verifyContext accepts it.
 * Built with b3's SourceLog (b1's builder, DSH surface rules kept, accepted by DSH's Session.create); the shared id
 * is made by restarting the builder's call counter. Techniques: EP (the earlier root call ends a split turn / sits
 * in a wholly compacted turn).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIX, text } from './b1-log.mjs'
import { moduleOf } from './b2-fixtures.mjs'
import { sharedRegistry } from './b6-fixtures.mjs'
import { SourceLog, baseOptions, storable, successorModule } from './b3-fixtures.mjs'

const OCC = Object.freeze({
  archived: 'fbtest ht-v2-occ the compacted send', retained: 'fbtest ht-v2-occ the retained send',
  code: 'await tools.message_user({})', calling: 'calling',
  asks: Object.freeze(['fbtest ht-v2-occ first ask', 'fbtest ht-v2-occ second ask', 'fbtest ht-v2-occ third ask']),
  replies: Object.freeze(['first reply', 'second reply', 'third reply']),
  dispatch: Object.freeze([FIX.event.ptcStart, FIX.event.ptc]),
})

/** One program step (run_code) whose one nested dispatch is a delivered send; the next step opens. */
function programStep(b, send) {
  const args = { code: OCC.code }
  b.say([text(OCC.calling), b.callBlock(FIX.tool.program, args)])
  const { callId, seq: call } = b.call(FIX.tool.program, args)
  const { start, done } = b.ptc(callId, FIX.tool.send, { [FIX.tool.argument]: send }, { meta: { [FIX.tool.meta]: send } })
  const result = b.result(callId)
  b.events[result].sourceEventSeqs = [call]
  b.stepEnd()
  b.stepStart()
  return { callId, dispatches: [start, done], result }
}

/** [row, compacted(b, turn 1) → the compacted program step]: turn 2 with the step, then a compaction between turns. */
const LOGS = [
  ['split turn', (b, t1) => {
    // Turn 2 is split after its program step: its owner message and the step are shadowed, its reply kept.
    b.open(OCC.asks[1])
    const archived = programStep(b, OCC.archived)
    b.marker(b.close(OCC.replies[1]).reply)
    b.between([t1.user, archived.result])
    return archived
  }],
  ['wholly compacted turn', (b, t1) => {
    b.open(OCC.asks[1])
    const archived = programStep(b, OCC.archived)
    const { reply } = b.close(OCC.replies[1])
    b.marker(reply)
    b.between([t1.user, reply])
    return archived
  }],
]

/** The source log of a row: turn 1, the row's compacted turn 2, then a retained turn 3 reusing the root call id. */
async function reusedIdLog(compacted) {
  const b = new SourceLog()
  b.prelude()
  b.cutover()
  const t1 = b.open(OCC.asks[0])
  b.header()
  b.context()
  b.marker(b.close(OCC.replies[0]).reply)
  const archived = compacted(b, t1)
  b.open(OCC.asks[2])
  b.calls = 0 // the model reuses the first tool-call id (DSH stores it as given)
  const retained = programStep(b, OCC.retained)
  b.marker(b.close(OCC.replies[2]).reply)
  assert.equal(retained.callId, archived.callId, 'harness: the two root calls do not share an id')
  await b.valid()
  await storable(b.events, FIX.session)
  return { events: b.events, archived, retained }
}

/** Runs every [name, check]; fails once, naming each failed check with its message (all oracles reported). */
async function everyCheck(checks) {
  const failed = []
  for (const [name, check] of checks) {
    try { await check() } catch (error) { failed.push(name + ': ' + error.message.split('\n')[0]) }
  }
  assert.deepEqual(failed, [], failed.join('; '))
}
const sendsIn = (turns, send) => turns.flatMap((turn) => turn.assistant).filter((entry) => entry.blocks.some((block) => block.text === send)).length

export function registerOccurrenceCases() {
  for (const [row, compacted] of LOGS) {
    caseTest('HT-V2-OCC-EP-01', row, 'one tool-call id, two root calls (the earlier one in a ' + row + ', the later in a retained turn): the archive holds only the compacted send, the successor carries exactly the retained root\'s dispatches, and context verification passes', {}, async () => {
      const { events, archived, retained } = await reusedIdLog(compacted)
      const origin = { sessionId: FIX.session }
      const covered = (await moduleOf('coverage')).coverage(events, undefined, origin)
      assert.ok(covered, 'harness: no completed, settled boundary')
      const turns = (await moduleOf('projection')).project(covered.covered, origin)
      const options = baseOptions()
      const successor = (await successorModule()).successorEvents(events, options)
      const sourceOf = new Map(successor.seqMap.seqs.map((entry) => [entry.successorSeq, entry.source]))
      const carried = successor.events.filter((e) => OCC.dispatch.includes(e.type)).map((e) => sourceOf.get(e.seq)?.seq).sort((a, b) => a - b)
      await everyCheck([
        ['the archive holds the compacted send once', () => assert.equal(sendsIn(turns, OCC.archived), 1)],
        ['the archive does not hold the retained send', () => assert.equal(sendsIn(turns, OCC.retained), 0, sendsIn(turns, OCC.retained) + ' archived entries')],
        ['the successor carries exactly the retained root\'s dispatches (source seqs; the compacted root\'s are ' + JSON.stringify(archived.dispatches) + ')', () => assert.deepEqual(carried, retained.dispatches, 'carried ' + JSON.stringify(carried) + ', expected ' + JSON.stringify(retained.dispatches))],
        ['the successor holds no copy of the compacted send', () => assert.deepEqual(successor.events.filter((e) => JSON.stringify(e.data ?? {}).includes(OCC.archived)).map((e) => e.type + '←' + sourceOf.get(e.seq)?.seq), [])],
        ['the successor is storable', () => storable(successor.events, options.sessionId)],
        ['verifyContext accepts the successor', async () => assert.deepEqual(await (await moduleOf('verify')).verifyContext(events, { id: options.sessionId, events: successor.events }, undefined, await sharedRegistry()), { ok: true })],
      ])
    })
  }
}