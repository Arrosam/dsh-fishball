// Open Project session looks the Project session up before opening it (taskboard-child-persistence M2, M2b, M2c): an answer
// that comes after the owner left does nothing; one lookup at a time; a line goes once it no longer applies. DT / EP / ST,
// from the requirements alone; answers are held by the case.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { deferred } from 'fishball-test-helpers/wait'
import { FIXTURE } from './view/constants.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { patchedFrame, refused } from './view/tbui-page.mjs'
import { isDisabled, show } from './view/tbui-readers.mjs'
import { TCP, api, notes, scene, visit, leaveAll, enterBy, opensOf, lineText, lineButton, assertClean } from './view/project-sessions.mjs'

const RETRY = TCP.copy.en.retry
const okFor = (p) => ({ status: TBUI.http.ok, json: { ok: true, projectId: p.id, sessionId: p.projectSessionId } })
const refusal = () => refused(TBUI.code.sessionUnavailable)
const retryOf = (s) => lineButton(s.tab, RETRY)
const archiveOf = (s) => s.tab.action(TCP.strip.archive)[0]
const openedIds = (s) => s.pageView.openCalls.map((call) => call.projectId)
/** Every lookup from now on waits; answers the pending ones, in the order they were sent. */
function holdLookups(s) {
  const pending = []
  s.tab.answer(TBUI.route.session, () => { const wait = deferred(); pending.push(wait); return wait.promise })
  return pending
}
const settleWith = async (s, wait, answer) => { wait.resolve(answer); await s.tab.settle() }
/** A click as a browser gives it: a control with the disabled attribute gets none. */
const click = (node) => { if (node && !node.props.disabled) node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node }) }
/** Presses faster than the page redraws (the same drawn control), then again on the redrawn one. */
async function pressQuickly(s, control) {
  for (const node of [control(s), control(s)]) click(node)
  await s.tab.settle()
  click(control(s))
  await s.tab.settle()
}
/** A failed Open, whose line offers Retry. */
async function failFirst(s) {
  s.tab.answer(TBUI.route.session, refusal)
  await s.tab.press(openOf(s), 'the first try')
  assert.ok(lineText(s.tab).includes(TBUI.code.sessionUnavailable) && retryOf(s), 'the failure line with Retry: ' + show(lineText(s.tab)))
}

/** The page switches the session on screen inside its openProjectSession, before it returns, as DSH does. */
function switchAtOnce(s) {
  s.pageView.openResult = (target) => { s.sidebar.show(target.sessionId); return true }
}

const openOf = (s) => opensOf(s.tab)[0]
/** Main's board at api, whose Open Project session opens `target`. */
const [sid, target] = [FIXTURE.manager, api]
const atApi = (s) => s.tab.openProject(api.id)
/** What looks the session up: [label, main's board made ready, the control]. */
const STARTERS = [
  ['Open Project session', atApi, openOf],
  ['Retry after a failed Open Project session', async (s) => { await atApi(s); await failFirst(s) }, retryOf],
]
/** How the owner leaves before the answer, and whether that brings the originating session back. */
const LEAVES = [
  ['to another session', (s) => visit(s, notes.projectSessionId), false],
  ['to no session', leaveAll, false],
  ['away and back again', async (s) => { await visit(s, notes.projectSessionId); await visit(s, sid) }, true],
  ['to no session and back again', async (s) => { await leaveAll(s); await visit(s, sid) }, true],
]
const ANSWERS = [
  ['a session', okFor],
  ['a refusal', refusal],
  ['a network failure', () => 'reject'],
]

export function registerSessionLookup() {
  for (const [starter, prepare, control] of STARTERS) {
    const started = async (c) => {
      const s = await scene(c, { onScreen: sid, kept: true })
      await prepare(s)
      const pending = holdLookups(s)
      await s.tab.press(control(s), starter)
      assert.equal(pending.length, 1, 'one lookup is pending')
      return { s, pending }
    }

    // ================================================================ M2: the owner left before the answer
    for (const [leaving, leave, returns] of LEAVES) {
      for (const [answered, answer] of ANSWERS) {
        caseTest('TSL-01', starter + ', left ' + leaving + ', answered with ' + answered, 'M2 DT (' + starter + ' pending; the owner goes ' + leaving + '; then the answer: ' + answered + '): it opens nothing, returns to nothing and shows no line, there or back in the session it started from', async (c) => {
          const { s, pending } = await started(c)
          await leave(s)
          await settleWith(s, pending[0], answer(target))
          assert.deepEqual([openedIds(s), s.pageView.backCalls], [[], 0], 'the late answer switches nothing')
          assert.equal(lineText(s.tab), '', 'no line where the owner is')
          if (!returns) { await visit(s, sid); assert.equal(lineText(s.tab), '', 'no line on returning') }
          assertClean(s.tab, starter)
        })
      }
    }

    caseTest('TSL-02', starter + ' again at once', 'M2 ST (' + starter + ' pending; the owner goes away and comes back): the same action works at once: a new lookup, whose answer opens ' + target.name + '\'s session once; the old answer, coming last, opens nothing more', async (c) => {
      const { s, pending } = await started(c)
      await visit(s, notes.projectSessionId)
      await visit(s, sid)
      // An entry into main leaves its board where it was; the line, and its Retry, are gone.
      assert.ok(!isDisabled(openOf(s)), 'the action is enabled while the old answer is still awaited')
      click(openOf(s))
      await s.tab.settle()
      assert.equal(pending.length, 2, 'a second lookup, not waiting for the first')
      await settleWith(s, pending[1], okFor(target))
      assert.deepEqual(openedIds(s), [target.id], 'the second answer opens it')
      await settleWith(s, pending[0], okFor(target))
      assert.deepEqual(openedIds(s), [target.id], 'the old answer opens nothing more')
      assertClean(s.tab, starter)
    })

    caseTest('TSL-03', starter + ', the owner stays', 'M2 ST (' + starter + ' pending; the owner stays, the board and the on-screen session being announced again meanwhile): the answer opens ' + target.name + '\'s session once, with no line', async (c) => {
      const { s, pending } = await started(c)
      await s.tab.deliver(patchedFrame(s.tab, notes.id, { running: true }))
      s.sidebar.ping()
      await s.tab.settle()
      await settleWith(s, pending[0], okFor(target))
      assert.deepEqual(openedIds(s), [target.id], 'opened')
      assert.equal(lineText(s.tab), '', 'no line')
      assertClean(s.tab, starter)
    })
  }

  // ================================================================ M2b: one lookup at a time, on the strip
  const label = STARTERS[0][0]
  /** The strip, with the line of a failed first try when `failed`. */
  const strip = async (c, failed) => { const s = await scene(c, { onScreen: sid, kept: true }); await atApi(s); if (failed) await failFirst(s); return s }
  /** [what starts the lookup, a failure line shown before it, what starts it, what is pressed while it is pending]. */
  const PRESSES = [
    [label + ', then ' + label, false, openOf, openOf],
    [label + ' beside a failure line, then Retry', true, openOf, retryOf],
    ['Retry, then Retry', true, retryOf, retryOf],
    ['Retry, then ' + label, true, retryOf, openOf],
  ]
  for (const [presses, failed, first, second] of PRESSES) {
    caseTest('TSL-10', presses + ' (' + label + ')', 'M2b DT (' + presses + ', each pressed three times quickly): one lookup in all while it is pending; Archive project and any Retry are disabled; the answer opens ' + target.name + ' once', async (c) => {
      const s = await strip(c, failed)
      const pending = holdLookups(s)
      await pressQuickly(s, first)
      await pressQuickly(s, second)
      assert.equal(pending.length, 1, 'lookups sent while one is pending')
      assert.ok(isDisabled(archiveOf(s)), 'Archive project is disabled')
      if (retryOf(s)) assert.ok(isDisabled(retryOf(s)), 'Retry is disabled')
      await settleWith(s, pending[0], okFor(target))
      assert.deepEqual([openedIds(s), pending.length], [[target.id], 1], 'opened once, by one lookup')
      assertClean(s.tab, presses)
    })
  }
  for (const [answered, answer] of ANSWERS.slice(1)) {
    caseTest('TSL-11', label + ', ' + answered, 'M2b ST (' + label + ' answered with ' + answered + '): afterwards the line offers an enabled Retry, and ' + label + ' and Archive project are enabled again; pressing ' + label + ' looks up again', async (c) => {
      const s = await strip(c, false)
      const pending = holdLookups(s)
      await s.tab.press(openOf(s), label)
      await settleWith(s, pending[0], answer(target))
      assert.ok(retryOf(s), 'a Retry in the line: ' + show(lineText(s.tab)))
      assert.deepEqual([openOf(s), archiveOf(s), retryOf(s)].map(isDisabled), [false, false, false], label + ', Archive project, Retry disabled')
      click(openOf(s))
      await s.tab.settle()
      assert.equal(pending.length, 2, 'a new lookup')
    })
  }

  // ================================================================ M2c: no old line after a Retry that worked
  for (const [switching, prepareSwitch] of [['the page switches after the press', () => {}], ['the page switches at once', switchAtOnce]]) {
    caseTest('TSL-20', label + ', ' + switching, 'M2c ST (' + switching + '): ' + label + ' fails, its Retry opens ' + target.name + '\'s session; later the owner returns to the session it started from: no failure line there', async (c) => {
      const s = await strip(c, true)
      prepareSwitch(s)
      await enterBy(s, retryOf(s), target, 'Retry')
      await visit(s, sid)
      assert.equal(lineText(s.tab), '', 'no line on returning')
    })
  }
}

registerSessionLookup()
