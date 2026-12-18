/**
 * U12 "Only the latest report" — persistence across a restart (acceptance U12-1 "preserved after reload/re-read").
 * Written from the requirements and the agreed interface contract alone: after A publishes A1, B publishes B1 and
 * A publishes A2 in one DSH process, a second boot over the same home reads the same latestReport on the stored
 * task record, taskboard_read and boardView; A holds only A2 and B only B1; no report list, history or transcript
 * key appears. Techniques: EP/ST (publish order × process restart).
 */
import assert from 'node:assert/strict'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { caseTest } from 'fishball-test-helpers/cases'
import { FAKE_CORE, FIXTURE, unique, WAIT } from './system/constants.mjs'
import { Taskboard, json, worldOptions } from './system/world.mjs'
import { keysDeep } from './system/cases.mjs'

const U12 = Object.freeze({
  tool: 'taskboard_report_own',
  forbiddenKeys: Object.freeze(['reports', 'reportHistory', 'reportList', 'latestReports', 'transcript']),
})
const DATA = Object.freeze({
  env: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  marker: (label) => 'fbtest-u12-' + label + '-' + unique(),
})
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  return sessionId
}
async function publish(tb, sessionId, taskId, text) {
  const out = await tb.call('tool', { sessionId, name: U12.tool, args: { taskId, text } })
  assert.ok(!out.missing, U12.tool + ' is registered in the task Session')
  assert.ok(!out.threw, 'not thrown: ' + json(out.threw))
  assert.equal(out.value?.ok, true, 'published: ' + json(out.value))
  assert.equal(out.value.task.latestReport.text, text, 'text stored exactly')
  return out.value.task
}
function assertNoReportLists(value) {
  const keys = keysDeep(value)
  const bad = [...U12.forbiddenKeys].filter((key) => keys.has(key))
  assert.deepEqual(bad, [], 'no report list, history or transcript key: ' + json([...keys]))
}
const run = scenario('tb-u12-reload', [
  async (boot, f) => {
    const tb = new Taskboard(await boot())
    await tb.startManager()
    f.manager = tb.manager
    f.a = await tb.addBlocked(FIXTURE.title('u12 reload A'))
    f.b = await tb.addBlocked(FIXTURE.title('u12 reload B'))
    f.sessionA = await taskSession(tb, f.a)
    f.sessionB = await taskSession(tb, f.b)
    f.a1 = DATA.marker('A first before reload')
    f.b1 = DATA.marker('B first before reload')
    f.a2 = DATA.marker('A second before reload')
    await publish(tb, f.sessionA, f.a, f.a1)
    await publish(tb, f.sessionB, f.b, f.b1)
    const finalA = await publish(tb, f.sessionA, f.a, f.a2)
    f.expectedA = finalA.latestReport
    f.expectedB = (await tb.task(f.b)).latestReport
    f.aVersion = finalA.version
    f.bVersion = (await tb.task(f.b)).version
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot({ env: { [FAKE_CORE.managerEnv]: f.manager } }))
    await tb.startManager(f.manager)
    const cardA = await tb.task(f.a)
    const cardB = await tb.task(f.b)
    assert.deepEqual(cardA.latestReport, f.expectedA, 'A\'s latestReport survives the reload')
    assert.deepEqual(cardB.latestReport, f.expectedB, 'B\'s latestReport survives the reload')
    assert.equal(cardA.latestReport.text, f.a2, 'A card shows only A2 after reload')
    assert.equal(cardB.latestReport.text, f.b1, 'B card shows only B1 after reload')
    assert.deepEqual([cardA.version, cardB.version], [f.aVersion, f.bVersion], 'versions unchanged by reload')
    const full = await tb.read()
    assert.deepEqual(full.tasks.find((t) => t.id === f.a).latestReport, f.expectedA, 'taskboard_read after reload')
    assert.deepEqual(full.tasks.find((t) => t.id === f.b).latestReport, f.expectedB, 'taskboard_read B after reload')
    const view = await tb.board()
    assert.deepEqual(view.tasks.find((t) => t.id === f.a).latestReport, f.expectedA, 'boardView after reload')
    assert.deepEqual(view.tasks.find((t) => t.id === f.b).latestReport, f.expectedB, 'boardView B after reload')
    const stored = await tb.storedBoard()
    const storedA = stored.tasks.find((t) => t.id === f.a)
    const storedB = stored.tasks.find((t) => t.id === f.b)
    assert.deepEqual(storedA.latestReport, f.expectedA, 'stored task A after reload')
    assert.deepEqual(storedB.latestReport, f.expectedB, 'stored task B after reload')
    assert.ok(!json(storedA).includes(f.a1), 'A\'s previous report is not persisted on its task record')
    assert.ok(!json(storedA).includes(f.b1) && !json(cardA).includes(f.a1), 'A card contains no B report or old A report')
    for (const value of [cardA, cardB, full, view, storedA, storedB]) assertNoReportLists(value)
  },
], worldOptions({ env: DATA.env }))

caseTest('U12-RELOAD', 'reload', 'U12-1 persistence: A1, B1, A2 persisted in one DSH process; after a restart over the same home taskboard_read, boardView and the stored task hold A only A2 and B only B1, unchanged, with no old report list or transcript', { timeout: WAIT.testMs * 2 }, async () => {
  const facts = await run()
  assert.ifError(facts.error)
})
