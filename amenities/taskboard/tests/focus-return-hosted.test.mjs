/**
 * Where the keyboard is after an owner's write, in a real Chromium with the board hosted in the main DSH's iframe
 * (view/live-board.mjs), from the requirements alone:
 *  - the owner is in another window when it ends: back in Fishball, the focus is in the right place (the title, the new Retry, the
 *    heading of the place shown, the pressed control after a refusal), never on nothing;
 *  - a refusal, or an icon change, gives the focus back to the control it was sent from;
 *  - an end or a live frame never takes the keyboard from the main DSH, and an open Reopen line never comes back by itself.
 * Techniques: decision table (which write x how it ends x frame or answer first x where the owner is), ST (press, leave, end, return).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { AUTO_JUDGE, FIXTURE, HOME } from './view/constants.mjs'
import { hostedBoard, stopLiveBoard } from './view/live-board.mjs'
import { task } from './view/page.mjs'
import { DEFAULT, LIBRARY, failBay, release, shelf } from './view/project-sessions.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { tbuiFrame } from './view/tbui-page.mjs'

after(stopLiveBoard)
const action = (name) => '[data-fishball-action="' + name + '"]'
const REOPEN_LINE = '[data-fishball-reopen-input]'
const TITLE = 'rename-project'
const RETRY = 'retry-project'
const NOWHERE = 'body'
const ok = (more) => ({ json: { ok: true, revision: 2, ...more } })
const refused = Object.freeze({ status: 409, json: { ok: false, code: 'fbtest-refused', hint: 'fbtest hint.' } })
const frameOf = (revision, tasks = [], projects = [DEFAULT, release, shelf, failBay]) => ({ ...tbuiFrame(tasks, projects, { revision, procedures: [LIBRARY] }), managerSessionId: FIXTURE.manager })
/** The frame with `project` changed; projects keep the entries a frame carries. */
const patched = (project, patch) => { const frame = frameOf(2); return { ...frame, projects: frame.projects.map((p) => (p.id === project.id ? { ...p, ...patch } : p)) } }
/** The writes: the Project, the presses that send it, its route, its answers, the frame of its change, the control pressed. */
const WRITES = Object.freeze({
  rename: { on: release, send: async (b) => { await b.click(action(TITLE)); await b.type('fbtest x'); await b.enter() }, route: TBUI.route.rename, done: ok({ project: { id: release.id } }), refused, frame: patched(release, { name: 'fbtest renamed' }), pressed: 'input' },
  'rename by Save': { on: release, send: async (b) => { await b.click(action(TITLE)); await b.type('fbtest x'); await b.click(action('save-project-name')) }, route: TBUI.route.rename, refused, pressed: 'save-project-name' },
  archive: { on: release, send: async (b) => { await b.click(action('archive-project')); await b.click(action('confirm-archive-project')) }, route: TBUI.route.archive, done: ok({ projectId: release.id, sessions: [] }), refused, frame: patched(release, { archived: true }), pressed: 'archive-project' },
  unarchive: { on: shelf, send: (b) => b.click(action('unarchive-project')), route: TBUI.route.unarchive, done: ok({ projectId: shelf.id, sessions: [] }), refused, frame: patched(shelf, { archived: false }), pressed: 'unarchive-project' },
  'Retry start': { on: failBay, send: (b) => b.click(action('retry-start')), route: TBUI.route.start, done: ok({ project: { id: failBay.id, projectSessionStatus: 'active' }, session: {}, handoff: { ok: true } }), refused: ok({ project: { id: failBay.id }, session: {}, handoff: { ok: false, code: 'EACCES' } }), frame: patched(failBay, { projectSessionStatus: 'active' }), pressed: 'retry-start' },
  icon: { on: release, send: async (b) => { await b.click(action('change-icon')); await b.click('[data-fishball-icon-option="flag"]') }, route: TBUI.route.icon, done: ok({ project: { id: release.id } }), refused, frame: patched(release, { icon: 'flag' }), pressed: 'select-icon' },
})
const noBrowser = (c) => { if (chromeBinary()) return false; c.skip(BROWSER.skipNoChrome); return true }
/** The board of the write's Project with the write running, by its first press or by the Retry of its refusal. */
async function running(c, write, retried = false) {
  const b = await hostedBoard(c, { sessionId: write.on.projectSessionId, frame: frameOf(1) })
  await write.send(b)
  if (retried) { await b.ask('answer', write.route, write.refused); await b.click(action(RETRY)) }
  assert.equal(await b.ask('waiting', write.route), 1, 'precondition: the write runs')
  return b
}
/** The write's end: `first` tells whether the server's frame or its answer comes first. */
async function finish(b, write, first) {
  const steps = [() => b.ask('deliver', write.frame), () => b.ask('answer', write.route, write.done)]
  for (const step of first === 'frame' ? steps : steps.toReversed()) await step()
}
const LEAVES = Object.freeze([['another window', async (b) => { await b.away(true); return () => b.away(false) }], ['nowhere', async () => async () => {}]])

// ================================================================ a write done or refused, the owner in another window or not
for (const name of ['rename', 'archive', 'unarchive', 'Retry start']) {
  const write = WRITES[name]
  for (const [where, leave] of LEAVES) {
    for (const retried of name === 'Retry start' ? [false] : [false, true]) {
      for (const first of ['frame', 'answer']) {
        caseTest('FRH-DT-01', name + (retried ? ', by Retry' : '') + ' done, ' + first + ' first, the owner gone to ' + where, 'DT: ' + name + ' is done → the focus is on the title once the owner is in Fishball', async (c) => {
          if (noBrowser(c)) return
          const b = await running(c, write, retried)
          const back = await leave(b)
          await finish(b, write, first)
          await back()
          assert.equal(await b.ask('focusName'), TITLE)
        })
      }
    }
  }
}
for (const [name, write] of Object.entries(WRITES)) {
  for (const [where, leave] of LEAVES) {
    for (const retried of name === 'rename by Save' ? [false] : [false, true]) {
      const target = retried || name === 'Retry start' ? RETRY : write.pressed
      if (name === 'Retry start' && !retried && where === 'nowhere') continue // RVL-H-ST-01
      caseTest('FRH-DT-02', name + (retried ? ', by Retry' : '') + ' refused, the owner gone to ' + where, 'DT: ' + name + ' is refused → the focus is on ' + target + ' once the owner is in Fishball', async (c) => {
        if (noBrowser(c)) return
        const b = await running(c, write, retried)
        const back = await leave(b)
        await b.ask('answer', write.route, write.refused)
        await back()
        assert.equal(await b.ask('focusName'), target)
      })
    }
  }
}
for (const [where, leave] of LEAVES) {
  caseTest('FRH-DT-03', 'an icon changed, the owner gone to ' + where, 'DT: an icon change is done → the focus is on the icon picked once the owner is in Fishball', async (c) => {
    if (noBrowser(c)) return
    const b = await running(c, WRITES.icon)
    const back = await leave(b)
    await finish(b, WRITES.icon, 'frame')
    await back()
    assert.equal(await b.ask('focusName'), WRITES.icon.pressed)
  })
}
caseTest('FRH-ST-01', 'the owner comes back to a place of their own', 'ST: a rename ends while the owner types in the main DSH; they come back with a click into Fishball\'s composer → the composer has the focus and every key', async (c) => {
  if (noBrowser(c)) return
  const b = await running(c, WRITES.rename)
  await b.goOut()
  await finish(b, WRITES.rename, 'frame')
  await b.goCompose()
  await b.type('ab')
  assert.deepEqual(await b.composer(), { text: 'ab', focused: true })
})

// ================================================================ other ends: tasks, a deletion, a procedure
const card = (n, more) => task(n, { project: release, ...more })
const OWNER = (name) => '/api/fishball-taskboard/' + name
const decided = ok({ task: { id: FIXTURE.id(1) }, sessions: [] })
const onRelease = (...tasks) => ({ sessionId: release.projectSessionId, frame: frameOf(1, tasks) })
const preview = (p) => ok({ preview: { id: p.id, project_path: p.name, project_ids: [p.id], projects: 1, procedures: 0, tasks: 0, sessions: 0, destination: { id: TBUI.defaultId, project_path: TBUI.defaultName }, confirm_token: 'fbtest-token' } })
/** [label, the board, the presses, the end, where the focus is after a stay in another window]. */
const ENDS = Object.freeze([
  ['Approve, its frame first', onRelease(card(1, { status: 'awaiting_review', review: { id: 'rv_1' } }), card(2)), (b) => b.click(action('approve')),
    async (b) => { await b.ask('deliver', frameOf(2, [card(1, { status: 'done', version: 2 }), card(2)])); await b.ask('answer', OWNER('approve'), decided) }],
  ['Drop, its answer first', onRelease(card(1), card(2)), async (b) => { await b.click(action('drop')); await b.click(action('confirm-drop')) },
    async (b) => { await b.ask('answer', OWNER('drop'), decided); await b.ask('deliver', frameOf(2, [card(1, { status: 'dropped', version: 2 }), card(2)])) }],
  ['Delete project refused', onRelease(), async (b) => { await b.click(action('more-project')); await b.click(action('delete-project')); await b.ask('answer', TBUI.route.delete, preview(release)); await b.click(action('confirm-delete-project')) },
    (b) => b.ask('answer', TBUI.route.delete, refused), 'more-project'],
  ['a procedure saved', { sessionId: FIXTURE.manager, frame: frameOf(1) }, async (b) => { await b.click(action('procedures')); await b.click('[data-fishball-procedure="' + LIBRARY.id + '"]'); await b.click('[data-fishball-field="name"]'); await b.type(' b'); await b.click(action('save-procedure')) },
    (b) => b.ask('answer', AUTO_JUDGE.route, ok({ procedure: { ...LIBRARY, version: 2 } })), 'h2 "' + HOME.libraryTitle + '"'],
])
for (const [label, options, send, end, place] of ENDS) {
  caseTest('FRH-ST-02', label, 'ST: ' + label + ' while the owner types in the main DSH → the outer box keeps the focus and every key, Space and Enter included', async (c) => {
    if (noBrowser(c)) return
    const b = await hostedBoard(c, options)
    await send(b)
    await b.goOut()
    await b.type('a')
    await end(b)
    const sent = await b.ask('sent')
    await b.type('b')
    await b.space()
    await b.enter()
    assert.deepEqual({ outer: await b.outer(), takenAway: await b.ask('takenAway'), sent: await b.ask('sent') }, { outer: { text: 'ab ', focused: true }, takenAway: [], sent })
  })
  caseTest('FRH-ST-03', label, 'ST: ' + label + ' while the owner is in another window → back in Fishball the focus is ' + (place ? 'on ' + place : 'not on nothing'), async (c) => {
    if (noBrowser(c)) return
    const b = await hostedBoard(c, options)
    await send(b)
    await b.away(true)
    await end(b)
    await b.away(false)
    const at = await b.ask('focusName')
    if (place) assert.equal(at, place)
    else assert.notEqual(at, NOWHERE)
  })
}

// ================================================================ the Reopen line
const CLOSED = Object.freeze(['done', 'dropped'])
const line = (b) => b.ask('centre', REOPEN_LINE)
/** Task 1 closed, its Reopen line open and focused. */
async function reopening(c) {
  const b = await hostedBoard(c, onRelease(card(1, { status: CLOSED[0] }), card(2)))
  await b.click('[data-fishball-section-toggle="' + CLOSED[0] + '"]')
  await new Promise((resolve) => setTimeout(resolve, 400))
  await b.click(action('reopen'))
  assert.equal((await b.ask('textOf', REOPEN_LINE)).focused, true, 'the press puts the focus in the line')
  return b
}
/** What happens to the task elsewhere: [label, its statuses in turn]. */
for (const [label, turns] of [['reopened and closed again', ['in_progress', CLOSED[0]]], ['reopened and dropped', ['in_progress', CLOSED[1]]], ['dropped instead', [CLOSED[1]]]]) {
  for (const outside of [true, false]) {
    caseTest('FRH-ST-04', label + (outside ? ', owner in the main DSH' : ', owner on the line'), 'ST: a Reopen line is open and the task is ' + label + ' elsewhere' + (outside ? '; the owner types and presses Enter in the main DSH → every key stays there' : '; keys typed on go nowhere') + ', and nothing is reopened', async (c) => {
      if (noBrowser(c)) return
      const b = await reopening(c)
      if (outside) { await b.goOut(); await b.type('a') }
      const sent = await b.ask('sent')
      for (const [i, status] of turns.entries()) await b.ask('deliver', frameOf(2 + i, [card(1, { status, version: 2 + i }), card(2)]))
      await b.type('b')
      await b.enter()
      assert.equal(await b.ask('sent'), sent, 'nothing is sent')
      if (outside) assert.deepEqual({ outer: await b.outer(), takenAway: await b.ask('takenAway') }, { outer: { text: 'ab', focused: true }, takenAway: [] })
      if (turns.length > 1) assert.equal(await line(b), null, 'the line is gone')
      else if (await line(b)) assert.equal((await b.ask('textOf', REOPEN_LINE)).focused, false, 'the line has no focus')
    })
  }
}
caseTest('FRH-ST-05', 'control: Reopen by hand', 'ST control: the line opened by a press takes the text and Enter sends it once', async (c) => {
  if (noBrowser(c)) return
  const b = await reopening(c)
  await b.type('fbtest go on')
  await b.enter()
  assert.equal(await b.ask('waiting', OWNER('reopen')), 1)
})
