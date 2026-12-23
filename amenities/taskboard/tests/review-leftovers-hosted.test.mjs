/**
 * The keyboard focus while Fishball's page is hosted in the main DSH's iframe (review closing round Q1, the hosted part of Q6, and F2:
 * a rename, Archive and Unarchive),
 * from the requirements alone, in a real Chromium (view/live-board.mjs): the focus belongs to the outer page while the owner types
 * there, although nothing in the hosted page has it. An end of a Retry or of a start never takes it: the keys stay in the outer
 * input and Space sends no second request. Control: with the focus lost inside the hosted page it goes to the new Retry (a brief's
 * first start: to the Project title). Techniques: EP (which button), ST (press, go out, end, type on).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIXTURE, V3 } from './view/constants.mjs'
import { hostedBoard, stopLiveBoard } from './view/live-board.mjs'
import { DEFAULT, TCP, failBay, failKid, release, shelf } from './view/project-sessions.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { tbuiFrame } from './view/tbui-page.mjs'

after(stopLiveBoard)
const action = (name) => '[data-fishball-action="' + name + '"]'
const RETRY = 'retry-project'
const START = action(TCP.action.retryStart)
const failed = { json: { ok: true, project: { id: failBay.id }, session: {}, handoff: { ok: false, code: 'EACCES' } } }
const done = { json: { ok: true, project: { id: failBay.id, projectSessionStatus: 'active' }, session: {}, handoff: { ok: true } } }
const frame = { ...tbuiFrame([], [DEFAULT, failBay, failKid]), managerSessionId: FIXTURE.manager }
/** The starts: [label, the session, the clicks to the button, the button, its answer, where a focus lost inside the page goes]. */
const ENDS = Object.freeze([
  ['the header\'s Retry fails', failBay.projectSessionId, async (b) => { await b.click(START); await b.ask('answer', TBUI.route.start, failed) }, action(RETRY), failed, RETRY],
  ['Back\'s Retry start fails', failKid.projectSessionId, (b) => b.click(action(TCP.action.back)), START, failed, TCP.action.retryStart],
  ['Home\'s Retry start fails', FIXTURE.manager, (b) => b.click('[' + V3.hook.project + '="' + failBay.id + '"]'), START, failed, TCP.action.retryStart],
  ['the header\'s Retry start succeeds', failBay.projectSessionId, async () => {}, START, done, 'rename-project'],
])
for (const [label, sessionId, arrive, button, answer, inside] of ENDS) {
  caseTest('RVL-H-ST-01', label, 'Q1/Q6 ST (' + label + ', the page hosted in an iframe): the owner types in the outer page meanwhile → the outer input keeps the focus and every key, Space sends no second request; control: left inside the page, the focus goes to ' + inside, async (c) => {
    if (!chromeBinary()) { c.skip(BROWSER.skipNoChrome); return }
    const seen = {}
    for (const goesOut of [false, true]) {
      const b = await hostedBoard(c, { sessionId, frame })
      await arrive(b)
      await b.click(button)
      assert.equal(await b.ask('waiting', TBUI.route.start), 1, 'precondition: the start runs')
      if (goesOut) { await b.goOut(); await b.type('abc') }
      await b.ask('answer', TBUI.route.start, answer)
      if (!goesOut) { seen.inside = await b.ask('focused'); continue }
      const before = await b.ask('count', TBUI.route.start)
      await b.type('def')
      await b.space()
      seen.outside = { ...await b.outer(), sentAgain: await b.ask('count', TBUI.route.start) - before }
    }
    assert.deepEqual(seen, { inside, outside: { text: 'abcdef ', focused: true, sentAgain: 0 } })
  })
}

// ================================================================ F2: a rename, Archive and Unarchive
const hosted = { ...tbuiFrame([], [DEFAULT, release, shelf]), managerSessionId: FIXTURE.manager }
const TITLE = 'rename-project'
const RENAMED = 'fbtest renamed'
const ARCHIVE = Object.freeze({ trigger: 'archive-project', confirm: 'confirm-archive-project' })
/** The writes: [label, the Project, the presses that send it, its route, its answer, what the later frame changes, whether the page beside it can be used meanwhile]. */
const WRITES = Object.freeze([
  ['a rename saved', release, async (b) => { await b.click(action(TITLE)); await b.type(RENAMED); await b.click(action('save-project-name')) }, TBUI.route.rename, { project: { id: release.id } }, { name: RENAMED }, true],
  ['Archive confirmed', release, async (b) => { await b.click(action(ARCHIVE.trigger)); await b.click(action(ARCHIVE.confirm)) }, TBUI.route.archive, { projectId: release.id, sessions: [] }, { archived: true }, false],
  ['Unarchive pressed', shelf, (b) => b.click(action('unarchive-project')), TBUI.route.unarchive, { projectId: shelf.id, sessions: [] }, { archived: false }, true],
  ['Unarchive by Enter', shelf, async (b) => { await b.click('[data-fishball-unarchive-input]'); await b.type('fbtest go on'); await b.enter() }, TBUI.route.unarchive, { projectId: shelf.id, sessions: [] }, { archived: false }, true],
])
const changed = (project, patch, revision) => ({ ...hosted, revision, projects: hosted.projects.map((p) => (p.id === project.id ? { ...p, ...patch } : p)) })
for (const [label, project, send, route, answer, patch, besides] of WRITES) {
  caseTest('RVL-H-ST-02', label, 'F2 ST (' + label + ', the page hosted): the owner types in the outer page' + (besides ? ', or in the page\'s composer,' : '') + ' while it runs → that box keeps the focus and every key through the answer, the frame with the change and a later unrelated frame; control: with nothing else focused the title gets it', async (c) => {
    if (!chromeBinary()) { c.skip(BROWSER.skipNoChrome); return }
    const seen = {}
    const places = { outer: ['goOut', 'outer'], ...(besides ? { composer: ['goCompose', 'composer'] } : {}) }
    for (const place of ['lost', ...Object.keys(places)]) {
      const b = await hostedBoard(c, { sessionId: project.projectSessionId, frame: hosted })
      const [go, read] = places[place] ?? []
      await send(b)
      assert.equal(await b.ask('waiting', route), 1, 'precondition: the write runs')
      if (go) { await b[go](); await b.type('a') }
      await b.ask('answer', route, { json: { ok: true, revision: 2, ...answer } })
      if (go) await b.type('b')
      await b.ask('deliver', changed(project, patch, 2))
      if (!go) { seen[place] = await b.ask('focused'); continue }
      await b.type('c')
      await b.ask('deliver', changed(project, { ...patch, name: 'fbtest from elsewhere' }, 3))
      await b.type('d')
      seen[place] = await b[read]()
    }
    assert.deepEqual(seen, { lost: TITLE, ...Object.fromEntries(Object.keys(places).map((place) => [place, { text: 'abcd', focused: true }])) })
  })
}
