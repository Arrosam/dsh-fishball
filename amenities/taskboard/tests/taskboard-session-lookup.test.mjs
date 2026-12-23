// Back, Open Project session and a Home tile look the Project session up before opening it (taskboard-child-persistence M2,
// M2b, M2c, M2d): an answer that comes after the owner left does nothing; one lookup at a time; a line goes once it no
// longer applies. DT / EP / ST, from the requirements alone; answers are held by the case.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { deferred } from 'fishball-test-helpers/wait'
import { FIXTURE } from './view/constants.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callsTo, patchedFrame, refused } from './view/tbui-page.mjs'
import { isDisabled, renameProject, show, visibleText } from './view/tbui-readers.mjs'
import { TCP, release, docs, api, notes, startBay, startKid, failBay, failKid, verified, scene, visit, leaveAll, enterBy, tileOf, browse, backs, opensOf, lineText, lineButton, assertClean, assertInactive, pressBack } from './view/project-sessions.mjs'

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
/** A failed Back or Open, whose line offers Retry. */
async function failFirst(s, control) {
  s.tab.answer(TBUI.route.session, refusal)
  await s.tab.press(control(s), 'the first try')
  assert.ok(lineText(s.tab).includes(TBUI.code.sessionUnavailable) && retryOf(s), 'the failure line with Retry: ' + show(lineText(s.tab)))
}

/** The page switches the session on screen inside its openProjectSession and back(), before either returns, as DSH does. */
function switchAtOnce(s) {
  s.pageView.openResult = (target) => { s.sidebar.show(target.sessionId); return true }
}

const backOf = (s) => backs(s.tab)[0]
const openOf = (s) => opensOf(s.tab)[0]
/** What looks a session up: [label, the session it is on, its place and state there, the control, the Project it opens]. */
const STARTERS = [
  ['Back', api.projectSessionId, async () => {}, backOf, docs],
  ['Open Project session', docs.projectSessionId, (s) => browse(s, api), openOf, api],
  ['a Home tile', FIXTURE.manager, async () => {}, (s) => tileOf(s, release), release],
  ['Retry after a failed Back', api.projectSessionId, (s) => failFirst(s, backOf), retryOf, docs],
  ['Retry after a failed Open Project session', docs.projectSessionId, async (s) => { await browse(s, api); await failFirst(s, openOf) }, retryOf, api],
]
/** How the owner leaves before the answer, and whether that brings the originating session back. */
const LEAVES = [
  ['to another session', (s) => visit(s, notes.projectSessionId), false],
  ['to no session', leaveAll, false],
  ['away and back again', async (s, sid) => { await visit(s, notes.projectSessionId); await visit(s, sid) }, true],
  ['to no session and back again', async (s, sid) => { await leaveAll(s); await visit(s, sid) }, true],
]
const ANSWERS = [
  ['a session', okFor],
  ['a refusal', refusal],
  ['a network failure', () => 'reject'],
]

export function registerSessionLookup() {
  for (const [starter, sid, prepare, control, target] of STARTERS) {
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
          await leave(s, sid)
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
      // Back in the session, the action is Back, Open Project session (its row browsed again) or the tile.
      const [again, prepareAgain] = control === retryOf ? (target === api ? [openOf, (x) => browse(x, api)] : [backOf, async () => {}]) : [control, prepare]
      await prepareAgain(s)
      assert.ok(!isDisabled(again(s)), 'the action is enabled while the old answer is still awaited')
      click(again(s))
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
  /** On one strip: [label, the session, its place there, the strip's session button]. */
  const STRIPS = [STARTERS[0], STARTERS[1]].map(([label, sid, prepare, button, target]) => ({ label, sid, prepare, button, target }))
  for (const { label, sid, prepare, button, target } of STRIPS) {
    /** The strip, with the line of a failed first try when `failed`. */
    const strip = async (c, failed) => { const s = await scene(c, { onScreen: sid, kept: true }); await prepare(s); if (failed) await failFirst(s, button); return s }
    /** [what starts the lookup, a failure line shown before it, what starts it, what is pressed while it is pending]. */
    const PRESSES = [
      [label + ', then ' + label, false, button, button],
      [label + ' beside a failure line, then Retry', true, button, retryOf],
      ['Retry, then Retry', true, retryOf, retryOf],
      ['Retry, then ' + label, true, retryOf, button],
    ]
    for (const [presses, failed, first, second] of PRESSES) {
      caseTest('TSL-10', presses + ' (' + label + ')', 'M2b DT (' + presses + ', each pressed three times quickly): one lookup in all while it is pending; Archive project and any Retry are disabled' + (button === backOf ? ', Back is aria-disabled but not disabled' : '') + '; the answer opens ' + target.name + ' once', async (c) => {
        const s = await strip(c, failed)
        const pending = holdLookups(s)
        await pressQuickly(s, first)
        await pressQuickly(s, second)
        assert.equal(pending.length, 1, 'lookups sent while one is pending')
        assert.ok(isDisabled(archiveOf(s)), 'Archive project is disabled')
        if (retryOf(s)) assert.ok(isDisabled(retryOf(s)), 'Retry is disabled')
        if (button === backOf) assertInactive(backOf(s), 'Back')
        await settleWith(s, pending[0], okFor(target))
        assert.deepEqual([openedIds(s), pending.length], [[target.id], 1], 'opened once, by one lookup')
        assertClean(s.tab, presses)
      })
    }
    for (const [answered, answer] of ANSWERS.slice(1)) {
      caseTest('TSL-11', label + ', ' + answered, 'M2b ST (' + label + ' answered with ' + answered + '): afterwards the line offers an enabled Retry, and ' + label + ' and Archive project are enabled again; pressing ' + label + ' looks up again', async (c) => {
        const s = await strip(c, false)
        const pending = holdLookups(s)
        await s.tab.press(button(s), label)
        await settleWith(s, pending[0], answer(target))
        assert.ok(retryOf(s), 'a Retry in the line: ' + show(lineText(s.tab)))
        assert.deepEqual([button(s), archiveOf(s), retryOf(s)].map(isDisabled), [false, false, false], label + ', Archive project, Retry disabled')
        click(button(s))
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
        await prepare(s)
        assert.equal(lineText(s.tab), '', 'no line at the place it failed')
      })
    }
  }

  /** How Back can fail first, and how it is mended before Retry: [label, own session, target, break, mend]. */
  const FAILURES = [
    ['the page refused to open the session', api, docs, (s) => { s.pageView.openResult = false; s.tab.answer(TBUI.route.session, verified(docs.projectSessionId)) }, (s) => { s.pageView.openResult = true }],
    ['a network failure', api, docs, (s) => { s.tab.answer(TBUI.route.session, () => 'reject') }, () => {}],
  ]
  for (const [label, own, target, breaks, mend] of FAILURES) {
    caseTest('TSL-21', label, 'M2c EP (' + label + '): Back fails, its Retry opens ' + target.name + '\'s session; later the owner returns to ' + own.name + '\'s: no failure line', async (c) => {
      const s = await scene(c, { onScreen: own.projectSessionId, kept: true })
      breaks(s)
      await pressBack(s)
      assert.ok(retryOf(s), 'the failure line with Retry')
      mend(s)
      await enterBy(s, retryOf(s), target, 'Retry')
      await visit(s, own.projectSessionId)
      assert.equal(lineText(s.tab), '', 'no line on returning')
    })
  }
  caseTest('TSL-21', 'the page could not return to main', 'M2c EP (Back to main while the page offers no back()): the line\'s Retry then returns to main; later the owner returns to notes\' session: no failure line', async (c) => {
    const s = await scene(c, { onScreen: notes.projectSessionId, kept: true })
    const service = s.tab.world.services[TBUI.pageService]
    const { back } = service
    delete service.back
    await pressBack(s)
    assert.ok(retryOf(s), 'the failure line with Retry')
    service.back = back
    await s.tab.press(retryOf(s), 'Retry')
    assert.equal(s.pageView.backCalls, 1, 'returned to main')
    await visit(s, FIXTURE.manager)
    await visit(s, notes.projectSessionId)
    assert.equal(lineText(s.tab), '', 'no line on returning')
  })

  // ================================================================ M2d: a refusal for the parent's state goes with that state
  const LEFT_STATE = [
    ['starting → active', startKid, startBay, 'active'],
    ['starting → start-failed', startKid, startBay, 'start-failed'],
    ['start-failed → starting', failKid, failBay, 'starting'],
    ['start-failed → active', failKid, failBay, 'active'],
  ]
  const lineFor = (parent) => (parent === startBay ? TCP.copy.en.starting : TCP.copy.en.startFailed)(parent.name)
  /** Back refused on `kid`'s board because its parent is starting or start failed. */
  async function refusedBack(c, kid, parent) {
    const s = await scene(c, { onScreen: kid.projectSessionId, kept: true })
    await pressBack(s)
    assert.ok(lineText(s.tab).includes(lineFor(parent)), 'the refusal line: ' + show(lineText(s.tab)))
    return s
  }
  for (const [label, kid, parent, next] of LEFT_STATE) {
    caseTest('TSL-30', label, 'M2d ST (' + label + '): the line that Back was refused for the parent\'s state stays through an update of another Project and goes by itself when the parent leaves that state', async (c) => {
      const s = await refusedBack(c, kid, parent)
      await s.tab.deliver(patchedFrame(s.tab, notes.id, { running: true }))
      assert.ok(lineText(s.tab).includes(lineFor(parent)), 'still there after an unrelated update')
      await s.tab.deliver(patchedFrame(s.tab, parent.id, { projectSessionStatus: next }))
      assert.equal(lineText(s.tab), '', 'gone')
      assertClean(s.tab, label)
    })
  }
  caseTest('TSL-31', 'a failed rename in the meantime', 'M2d ST: Back refused (parent starting), then a rename refused with its own line; the parent becoming active does not remove the rename\'s line', async (c) => {
    const s = await refusedBack(c, startKid, startBay)
    s.tab.answer(TBUI.route.rename, () => refused(TBUI.code.nameTaken))
    await renameProject(s.tab, startKid, 'taken name', () => callsTo(s.tab, TBUI.route.rename).length > 0)
    assert.ok(visibleText(s.tab).includes(TBUI.code.nameTaken), 'the rename\'s failure is shown')
    await s.tab.deliver(patchedFrame(s.tab, startBay.id, { projectSessionStatus: 'active' }))
    assert.ok(visibleText(s.tab).includes(TBUI.code.nameTaken), 'still shown: ' + show(lineText(s.tab)))
  })
  caseTest('TSL-32', 'a Home tile', 'M2d regression (Home tiles unchanged): the starting tile\'s line goes when its Project becomes active', async (c) => {
    const s = await scene(c, { onScreen: FIXTURE.manager, kept: true })
    await s.tab.press(tileOf(s, startBay), 'Starting bay tile')
    assert.ok(lineText(s.tab).includes(lineFor(startBay)), 'the refusal line: ' + show(lineText(s.tab)))
    await s.tab.deliver(patchedFrame(s.tab, startBay.id, { projectSessionStatus: 'active' }))
    assert.equal(lineText(s.tab), '', 'gone')
  })
}

registerSessionLookup()
