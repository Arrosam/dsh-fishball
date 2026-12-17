import assert from 'node:assert/strict'
import { DSH, HEARTBEAT, TIME, TURN } from './support/constants.mjs'
import { HeartbeatScenarioHelper, INTERVAL_MS, ONE, TWO, assertNoticeShape, config, row, show } from './support/scenario.mjs'

/** The wake-notice labels (fishball-shared WAKE_NOTICE.label) and the words the requirement fixes. */
const TXT = Object.freeze({
  heading: 'Fishball heartbeat',
  why: 'Why now: ', clears: 'Clears when: ', options: 'Options:',
  optionStart: /^[A-Z]\. /,
  cache: /cache/i,
  noMessage: /no message/i,
  dynamic: /\d|focus/i,
})

row('F07-1', 'gaps', 'two eligible gaps, fixed text, distinct turn-end identities; cool and resume', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(TWO), { autoTurn: true })
  const { notices, session } = s.w
  const start = s.lab.now()
  await s.w.turn(TURN.real)
  await s.expectFire()
  await s.expectFire()
  await s.expectSilent('at the cap', INTERVAL_MS)
  t.diagnostic('F07-1 ' + show(notices))
  assert.deepEqual(notices.map((n) => n.at - start), [INTERVAL_MS, TWO * INTERVAL_MS])
  const [first, second] = notices
  assert.equal(second.summary, first.summary)
  await s.w.turn(TURN.real)
  const third = await s.expectFire()
  assert.equal(third.summary, first.summary)
  const events = session.snapshotEvents()
  const ends = events.filter((e) => e.type === DSH.event.turnEnd)
  // The real turn after cooling separates the second gap from the third.
  const anchors = [ends[0], ends[1], ends.at(-2)]
  assert.equal(new Set(notices.map((n) => n.key)).size, anchors.length)
  for (const [index, { seq: turnEndSeq }] of anchors.entries()) {
    const notice = notices[index]
    assertNoticeShape(notice)
    assert.equal(notice.key, `${HEARTBEAT.name}:${session.id}:${turnEndSeq}`)
    assert.deepEqual(notice.payloadRef, { sessionId: session.id, turnEndSeq })
  }
  const admitted = events.filter((e) => e.type === DSH.event.userMessage && e.data.source?.pluginId === HEARTBEAT.name)
  assert.deepEqual(admitted.map((e) => e.data.content[0].text), notices.map((n) => n.summary))
})

row('F07-1', 'settings', 'same keep-warm notice across limits, intervals and sessions', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ONE))
  const { summary } = await s.expectEnabled('minimum limit')
  await s.w.close()
  await s.open(config(TWO, TIME.intervalSeconds * TWO))
  assert.equal((await s.expectEnabled('other session', INTERVAL_MS * TWO)).summary, summary)
  assert.doesNotMatch(summary, TXT.dynamic)
  const lines = summary.split('\n')
  assert.ok(lines[0].startsWith(TXT.heading), show(lines[0]))
  const why = lines.find((line) => line.startsWith(TXT.why))
  assert.ok(why && TXT.cache.test(why), 'Why now names the warm cache: ' + show(why))
  const clears = lines.find((line) => line.startsWith(TXT.clears))
  assert.ok(clears?.slice(TXT.clears.length).trim(), 'Clears when: ' + show(clears))
  const at = lines.indexOf(TXT.options)
  assert.ok(at > 0, 'an "Options:" line: ' + show(summary))
  const options = lines.slice(at + 1).filter((line) => TXT.optionStart.test(line))
  assert.deepEqual(options.map((line) => line[0]), ['A', 'B'], 'exactly options A and B: ' + show(options))
  assert.ok(TXT.noMessage.test(options[1]), 'B ends the turn with no message: ' + show(options[1]))
})
