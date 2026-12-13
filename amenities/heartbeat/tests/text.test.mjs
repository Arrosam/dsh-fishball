/**
 * The heartbeat's text (the wake prompt optimization, the lead 2026-12-08; design
 * docs/design/wake-prompt-optimization §8.7): it keeps its heading (the heartbeat's number of the limit), the focus or
 * the no-focus text and the closing heartbeat_focus line, and adds fishball-shared's wake-notice parts: a "Why now: "
 * line (the owner's heartbeat setting keeps the context cache warm; nothing needs fixing), a "Clears when: " line (by
 * itself after <limit> in a row; a turn that does real work starts the count again) and two lettered options (A do the
 * focus work; B nothing useful → end the turn with no message, which still counts toward the limit). Timing is
 * unchanged (scheduling.test.mjs). Observed on the row: the notices it sends.
 */
import assert from 'node:assert/strict'
import { FIXTURE, HEARTBEAT, TURN } from './support/constants.mjs'
import { HeartbeatScenarioHelper, INTERVAL_MS, assertNoticeShape, config, row, show } from './support/scenario.mjs'

/** The wake-notice labels (fishball-shared WAKE_NOTICE.label) and the words the requirement fixes. */
const TXT = Object.freeze({
  heading: (k, n) => 'Fishball heartbeat ' + k + ' of ' + n,
  why: 'Why now: ', clears: 'Clears when: ', options: 'Options:',
  optionStart: /^[A-Z]\. /,
  cache: /cache/i,
  noMessage: /no message/i,
  limit: 3,
})

/** The first heartbeat's lines after a real turn, with the focus set first when given. */
async function firstText(t, focus) {
  const s = await HeartbeatScenarioHelper.open(t, config(TXT.limit))
  if (focus !== undefined) assert.deepEqual(await s.w.call({ [HEARTBEAT.argument]: focus }), { ok: true, focus })
  await s.w.turn(TURN.real)
  const notice = await s.expectFire(INTERVAL_MS, 'the first heartbeat')
  assertNoticeShape(notice)
  return notice.summary.split('\n')
}

for (const [part, label, focus] of [[1, 'no focus set', undefined], [2, 'a focus set', FIXTURE.focus]]) {
  row('HB-TXT-EP-01', part, `${label}: the heading "${TXT.heading(1, TXT.limit)}", the ${focus ? 'focus' : 'no-focus text'}, "Why now:" (the cache), "Clears when:" naming the limit ${TXT.limit}, Options: exactly A (the focus work) and B (end with no message), and heartbeat_focus on the closing line`, async (t) => {
    const lines = await firstText(t, focus)
    const text = lines.join('\n')
    assert.ok(lines[0].startsWith(TXT.heading(1, TXT.limit)), 'the heading: ' + show(lines[0]))
    assert.ok(text.includes(focus ?? HEARTBEAT.noFocusText), 'the focus or the no-focus text: ' + show(text))
    const why = lines.find((line) => line.startsWith(TXT.why))
    assert.ok(why && TXT.cache.test(why), 'Why now names the warm cache: ' + show(why))
    const clears = lines.find((line) => line.startsWith(TXT.clears))
    assert.ok(clears && clears.includes(String(TXT.limit)), 'Clears when names the limit: ' + show(clears))
    const at = lines.indexOf(TXT.options)
    assert.ok(at > 0, 'an "Options:" line: ' + show(text))
    const options = lines.slice(at + 1).filter((line) => TXT.optionStart.test(line))
    assert.deepEqual(options.map((line) => line[0]), ['A', 'B'], 'exactly options A and B: ' + show(options))
    assert.ok(TXT.noMessage.test(options[1]), 'B ends the turn with no message: ' + show(options[1]))
    assert.ok(lines.at(-1).includes(HEARTBEAT.tool), 'the closing line names heartbeat_focus: ' + show(lines.at(-1)))
  })
}
