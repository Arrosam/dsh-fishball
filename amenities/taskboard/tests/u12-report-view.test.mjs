/**
 * U12 "Only the latest report" — view rows (the published ./client in the scripted page, no browser or Chromium).
 * Written from the requirements and the agreed interface contract alone: a report element carries
 * `data-fishball-report` and `data-fishball-report-task="<taskId>"`; the latest report text renders on an open full
 * card and in a closed condensed row's details disclosure; a card with a report and no note still shows the report
 * or its details disclosure; a missing report renders nothing; the card contains only the latest report text, not
 * prior reports, notes or process/activity text.
 *
 * Case matrix (measured input -> observation points -> expected result):
 * U12-V-1 (acceptance U12-3 EP/DT) two open tasks with the same title, one with latestReport and no note, the other
 *   with a note and no report, plus a card with report + note + activity: each report is located by task
 *   identifier, carries both attributes, occurs once, and shows only the latest report text (no old report, note or
 *   process marker); the same-title sibling and cards without reports have no report element at all.
 * U12-V-2 (acceptance U12-1/2 DT) a card with a report and note shows only the report text in its report element,
 *   while its note stays outside the report; a card with a report and no note still shows the report.
 * U12-V-3 (closed row ST with reduced motion) a done and a dropped card each with a report and no note have a
 *   details disclosure whose opening shows their report text (latest only, no markers); a closed card without a
 *   report renders nothing whether or not it has a details disclosure.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DISCLOSE, FIXTURE, HOOK } from './view/constants.mjs'
import { P, id, norm, onBoard, openCompleted, ownBy, ownText, reducedMotion, rowOf, show } from './view/board-readers.mjs'

const U12 = Object.freeze({
  report: 'data-fishball-report', reportTask: 'data-fishball-report-task',
  at: 1_765_000_000_000,
  marker: Object.freeze({
    latest: 'fbtest u12 latest report alpha', old: 'fbtest u12 old report beta',
    note: 'fbtest u12 note gamma', process: 'fbtest u12 activity marker delta',
    closedA: 'fbtest u12 closed report alpha', closedB: 'fbtest u12 closed report beta',
  }),
})
/** All report elements under nodes (attribute present and not false). */
const reportsIn = (nodes) => findAll(nodes, (n) => n.props?.[U12.report] !== undefined && n.props[U12.report] !== false)
/** Report elements naming taskId under nodes. */
const reportsFor = (nodes, taskId) => reportsIn(nodes).filter((n) => String(n.props?.[U12.reportTask]) === taskId)
/** One report element naming taskId; both attributes present; text only the expected report and never the forbidden markers. */
function assertReport(nodes, taskId, text, forbidden = []) {
  const found = reportsFor(nodes, taskId)
  assert.equal(found.length, 1, 'one report element for ' + taskId + ': ' + show(found.map((n) => n.props)))
  const report = found[0]
  assert.ok(report.props[U12.report] !== undefined && report.props[U12.report] !== false, 'has ' + U12.report + ': ' + show(report.props))
  const shown = norm(textOf(report))
  assert.ok(shown.includes(norm(text)), 'report text for ' + taskId + ': ' + show(shown))
  for (const bad of forbidden) assert.ok(!shown.includes(norm(bad)), 'report for ' + taskId + ' must not show ' + show(bad) + ': ' + show(shown))
  return report
}
const detailsToggle = (row) => findAll([row], (n) => n.tag === HOOK.button && n.props?.[DISCLOSE.hook.expanded] !== undefined)[0]

caseTest('U12-V-1', 'same title, report id', 'acceptance U12-3 EP/DT: two open tasks share a title; the one with latestReport and no note has one report element located by data-fishball-report-task showing only the latest text, while the same-title sibling with a note and no report and another card with activity but no report have none; a report card with note and activity shows only the latest report text', async (c) => {
  const title = 'fbtest u12 same title ' + FIXTURE.id(1)
  const reportText = U12.marker.latest
  const tab = await onBoard(c, [
    P(1, 'in_progress', { title, note: '', latestReport: { text: reportText, at: U12.at }, activity: [{ kind: 'update', text: U12.marker.old, at: 1 }, { kind: 'update', text: U12.marker.process, at: 2 }] }),
    P(2, 'blocked', { title, note: U12.marker.note, activity: [{ kind: 'update', text: U12.marker.process, at: 1 }] }),
    P(3, 'in_progress', { title, note: '', activity: [{ kind: 'update', text: U12.marker.process, at: 1 }] }),
    P(4, 'in_progress', { title: FIXTURE.title('u12 report note'), note: U12.marker.note, latestReport: { text: reportText + ' second', at: U12.at + 1 }, activity: [{ kind: 'update', text: U12.marker.process, at: 1 }] }),
  ])
  assertReport(tab.tree(), id(1), reportText, [U12.marker.old, U12.marker.note, U12.marker.process])
  assertReport([rowOf(tab, 1)], id(1), reportText, [U12.marker.old, U12.marker.note, U12.marker.process])
  assertReport([rowOf(tab, 4)], id(4), reportText + ' second', [U12.marker.old, U12.marker.note, U12.marker.process])
  for (const n of [2, 3]) {
    assert.deepEqual(reportsFor(tab.tree(), id(n)), [], 'no report element for task ' + n + ': ' + show(rowOf(tab, n)?.props))
    assert.deepEqual(ownBy(rowOf(tab, n), U12.report), [], 'no [data-fishball-report] inside task ' + n)
    assert.ok(!norm(ownText(rowOf(tab, n))).includes(reportText), 'same-title sibling ' + n + ' does not show task 1\'s report')
  }
  const all = reportsIn(tab.tree())
  assert.equal(all.length, 2, 'one report element per report-bearing task only: ' + show(all.map((n) => n.props?.[U12.reportTask])))
  assert.deepEqual(all.map((n) => String(n.props[U12.reportTask])).sort(), [id(1), id(4)].sort(), 'every report names its task id')
  assert.ok(norm(ownText(rowOf(tab, 1))).includes(reportText), 'the open full card with report and no note shows the report')
})

caseTest('U12-V-2', 'note vs report', 'DT: note text, old report and process/activity text never become or enter the report element; the report element carries only the latest report text, and a card with report and no note still shows it', async (c) => {
  const latest = U12.marker.latest + ' two'
  const tab = await onBoard(c, [
    P(1, 'in_progress', { note: U12.marker.note, latestReport: { text: latest, at: U12.at }, activity: [{ kind: 'update', text: U12.marker.process, at: 1 }] }),
    P(2, 'blocked', { note: U12.marker.note, activity: [{ kind: 'update', text: U12.marker.process, at: 1 }] }),
    P(3, 'in_progress', { note: '', latestReport: { text: U12.marker.latest, at: U12.at } }),
  ])
  assertReport([rowOf(tab, 1)], id(1), latest, [U12.marker.old, U12.marker.note, U12.marker.process])
  assertReport([rowOf(tab, 3)], id(3), U12.marker.latest, [U12.marker.old, U12.marker.note, U12.marker.process])
  assert.deepEqual(reportsFor([rowOf(tab, 2)], id(2)), [], 'note and activity without a report render no report element')
  assert.equal(reportsIn(tab.tree()).length, 2, 'only the two report-bearing cards have report elements')
  assert.ok(norm(ownText(rowOf(tab, 1))).includes(norm(U12.marker.note)), 'the note itself is still displayed on the card')
})

caseTest('U12-V-3', 'closed details', 'acceptance U12-1/2 ST: closed condensed done and dropped rows with a report and no note have a details disclosure whose opening shows only their latest report text, located by task id; a closed row without a report renders no report element', async (c) => {
  const tab = await onBoard(c, [
    P(1, 'done', { note: '', latestReport: { text: U12.marker.closedA, at: U12.at }, activity: [{ kind: 'update', text: U12.marker.process, at: 1 }] }),
    P(2, 'dropped', { note: '', latestReport: { text: U12.marker.closedB, at: U12.at + 1 }, activity: [{ kind: 'update', text: U12.marker.old, at: 1 }] }),
    P(3, 'done', { note: '', activity: [{ kind: 'update', text: U12.marker.process, at: 1 }] }),
  ], { media: reducedMotion })
  await openCompleted(tab)
  for (const [n, text, forbidden] of [[1, U12.marker.closedA, [U12.marker.old, U12.marker.note, U12.marker.process]], [2, U12.marker.closedB, [U12.marker.old, U12.marker.note, U12.marker.process]]]) {
    const row = rowOf(tab, n)
    assert.ok(row, 'closed row ' + n + ' is shown')
    const toggle = detailsToggle(row)
    assert.ok(toggle, 'closed card ' + n + ' with a report and no note has a details disclosure: ' + show(ownText(row)))
    await tab.press(toggle, 'details toggle')
    const region = ownBy(rowOf(tab, n), DISCLOSE.hook.details)[0]
    assert.ok(region, 'details region of closed card ' + n + ' is open: ' + show(ownBy(rowOf(tab, n), DISCLOSE.hook.details)) + ' exp=' + show(toggle?.props?.[DISCLOSE.hook.expanded]))
    assertReport([region], id(n), text, forbidden)
    assert.equal(reportsFor([ownBy(rowOf(tab, n), DISCLOSE.hook.details)[0]], id(n)).length, 1, 'the report is inside the disclosure')
  }
  const emptyRow = rowOf(tab, 3)
  const emptyToggle = detailsToggle(emptyRow)
  if (emptyToggle) {
    await tab.press(emptyToggle, 'details toggle')
    assert.deepEqual(reportsFor([rowOf(tab, 3)], id(3)), [], 'a closed card without a report renders nothing even with its disclosure open')
  } else {
    assert.deepEqual(reportsFor([emptyRow], id(3)), [], 'a closed card without a report has no report element')
  }
  assert.equal(reportsIn(tab.tree()).length, 2, 'exactly the two report-bearing closed cards have report elements')
})