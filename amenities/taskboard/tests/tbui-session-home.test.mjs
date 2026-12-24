// TBUI verified Project-session lookup on the Project page, and Home's counts without archived Projects' tasks. Written
// from the requirements.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIXTURE, HOME } from './view/constants.mjs'
import { boardTab, session, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callsTo, installPageView, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, activate, findControls, show, statusLines, visibleText } from './view/tbui-readers.mjs'
import { pulseCounts, pulseOf, openCounts } from './view/board-readers.mjs'

const alpha = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const beta = tbuiProject('p_beta', 'Beta bench', { icon: 'flag', running: false })
const starting = tbuiProject('p_starting', 'Starting bay', { icon: 'book', status: 'starting' })
const failed = tbuiProject('p_failed', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
const legacy = tbuiProject('p_legacy', 'Legacy bay', { icon: 'flask', legacy: true })
const archived = tbuiProject('p_archived', 'Archived bay', { icon: 'book', archived: true })
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const frameOf = (projects, tasks = [], revision = 1) => tbuiFrame(tasks, projects, { revision })

async function homePage(c, frame, options = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = installPageView(tab)
  await tab.deliver(frame)
  return { tab, pageView }
}
// p's place on main: p's own Project-session board never offers Open Project session for p itself.
async function projectPage(c, p, projects, options = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = installPageView(tab)
  await tab.deliver(tbuiFrame([], projects))
  await tab.openProject(p.id)
  return { tab, pageView }
}

function assertLookupFailure(tab, { code, label }) {
  const text = visibleText(tab)
  const lines = statusLines(tab)
  assert.ok(lines.length > 0 || /not done|failed|error|could not|try again|unavailable/i.test(text), label + ': a failure line is shown: ' + show({ lines, text: text.slice(0, 700) }))
  if (code) {
    assert.ok(text.includes(code), label + ': shows the lowercase canonical code ' + code + ': ' + show(text.slice(0, 700)))
    assert.ok(!text.includes(code.toUpperCase()), label + ': never uppercases the code')
  }
}

export function registerTbuiSessionHome() {
  caseTest('TBUI-SESSION-EP-01', 'verified project-session lookup on the Project page', 'Open Project session is a native button that GETs project-session with only the canonical projectId, validates {ok:true, projectId matching, non-blank sessionId} and only then calls fishballPageView.openProjectSession({projectId, sessionId, name, icon}); refusals, malformed/mismatched answers, service false/throw/missing show a failure line with lowercase canonical code and never open an arbitrary id', async (c) => {
    const { tab, pageView } = await projectPage(c, alpha, [DEFAULT, alpha])
    const openButton = () => findControls(tab, PATTERN.openSession).find((n) => n.tag === 'button')
    assert.ok(openButton(), 'native Open Project session button')
    const sid = 'session-fishball-project-alpha-session'
    tab.answer(TBUI.route.session, () => ({ status: TBUI.http.ok, json: { ok: true, projectId: alpha.id, sessionId: sid } }))
    const before = tab.fetches().length
    await activate(tab, openButton(), 'Open Project session')
    const calls = callsTo(tab, TBUI.route.session, before)
    assert.equal(calls.length, 1, 'one lookup')
    assert.equal(calls[0].method, 'GET', 'lookup is GET')
    const url = new URL(calls[0].url)
    assert.equal(url.pathname, TBUI.route.session, 'lookup route')
    assert.equal(url.search, '?projectId=' + encodeURIComponent(alpha.id), 'lookup carries only projectId')
    assert.deepEqual(pageView.openCalls, [{ projectId: alpha.id, sessionId: sid, name: alpha.name, icon: alpha.icon }], 'openProjectSession receives the verified target')
    assert.equal(statusLines(tab).length, 0, 'no failure line on success: ' + show(statusLines(tab)))

    const bad = [
      ['server unavailable', () => refused(TBUI.code.sessionUnavailable), TBUI.code.sessionUnavailable],
      ['http 503', () => refused(TBUI.code.sessionUnavailable, TBUI.http.unavailable), TBUI.code.sessionUnavailable],
      ['mismatched projectId', () => ({ status: 200, json: { ok: true, projectId: beta.id, sessionId: 'session-other' } }), null],
      ['blank sessionId', () => ({ status: 200, json: { ok: true, projectId: alpha.id, sessionId: '   ' } }), null],
      ['empty sessionId', () => ({ status: 200, json: { ok: true, projectId: alpha.id, sessionId: '' } }), null],
      ['missing sessionId', () => ({ status: 200, json: { ok: true, projectId: alpha.id } }), null],
      ['non-string sessionId', () => ({ status: 200, json: { ok: true, projectId: alpha.id, sessionId: 42 } }), null],
      ['ok false', () => ({ status: 200, json: { ok: false, projectId: alpha.id, sessionId: 'session-x' } }), null],
      ['malformed body', () => ({ status: 200, text: 'not json' }), null],
      ['network reject', () => 'reject', null],
    ]
    for (const [label, answer, code] of bad) {
      tab.answer(TBUI.route.session, answer)
      const from = tab.fetches().length
      const opens = pageView.openCalls.length
      await activate(tab, openButton(), label)
      assert.equal(callsTo(tab, TBUI.route.session, from).length, 1, label + ': one lookup')
      assert.equal(pageView.openCalls.length, opens, label + ': never opens an unverified or mismatched session')
      assertLookupFailure(tab, { code, label })
    }
    // Page service refusal, throw and absence.
    tab.answer(TBUI.route.session, () => ({ status: 200, json: { ok: true, projectId: alpha.id, sessionId: sid } }))
    pageView.openResult = false
    await activate(tab, openButton(), 'service false')
    assert.ok(pageView.openCalls.length > 0, 'service was asked')
    assertLookupFailure(tab, { label: 'service false' })
    pageView.throwOpen = true
    const opens = pageView.openCalls.length
    await activate(tab, openButton(), 'service throws')
    assert.ok(pageView.openCalls.length > opens, 'service was asked again')
    assertLookupFailure(tab, { label: 'service throw' })
    const bare = await boardTab(c, { open: null })
    await bare.deliver(tbuiFrame([], [DEFAULT, alpha]))
    await bare.openProject(alpha.id)
    bare.answer(TBUI.route.session, () => ({ status: 200, json: { ok: true, projectId: alpha.id, sessionId: sid } }))
    const bareButton = findControls(bare, PATTERN.openSession).find((n) => n.tag === 'button')
    assert.ok(bareButton, 'Open Project session exists without the page service')
    await activate(bare, bareButton, 'missing service')
    assertLookupFailure(bare, { label: 'missing page service' })
  })

  caseTest('TBUI-HOME-EP-COUNTS', 'Home counts exclude archived tasks', 'Archived Projects\' tasks are excluded from the Home pulse open status counts and every Home task zone/filter', async (c) => {
    const zeta = tbuiProject('p_zeta', 'Zeta empty', { icon: 'flag' })
    const archRoot = tbuiProject('p_arch_root', 'Archived root', { icon: 'book', archived: true })
    const archChild = tbuiProject('p_arch_child', 'Archived child', { parent: archRoot, icon: 'rocket', archived: true })
    const review = (n) => ({ id: 'r_fbtest_' + n, whatToReview: 'fbtest review', howToVerify: 'fbtest verify', createdAt: 1 })
    const timeHook = (n) => ({ block: { id: 'k_fbtest_' + n, reason: 'fbtest wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } })
    const tasks = [
      task(1, { project: alpha, status: 'in_progress', sessions: [session(FIXTURE.sessionId(1), { state: 'running' })] }),
      task(2, { project: alpha, status: 'awaiting_review', review: review(2) }),
      task(3, { project: alpha, status: 'blocked', ...timeHook(3) }),
      task(4, { project: alpha, status: 'watching' }),
      task(10, { project: archRoot, status: 'in_progress', sessions: [session(FIXTURE.sessionId(10), { state: 'running' })] }),
      task(11, { project: archRoot, status: 'awaiting_review', review: review(11) }),
      task(12, { project: archRoot, status: 'blocked', ...timeHook(12) }),
      task(13, { project: archRoot, status: 'watching' }),
      task(14, { project: archChild, status: 'in_progress', sessions: [session(FIXTURE.sessionId(14), { state: 'running' })] }),
    ]
    const { tab } = await homePage(c, frameOf([DEFAULT, alpha, zeta, archRoot, archChild], tasks))
    const activeTasks = tasks.filter((t) => !['p_arch_root', 'p_arch_child'].includes(t.project_id))
    assert.deepEqual(pulseCounts(tab), openCounts(activeTasks), 'pulse numerals exclude archived tasks')
    const archivedIds = tasks.filter((t) => ['p_arch_root', 'p_arch_child'].includes(t.project_id)).map((t) => t.id)
    const allRows = () => tab.byAttr(HOME.hook.row).map((n) => String(n.props[HOME.hook.row]))
    for (const id of archivedIds) assert.ok(!allRows().includes(id), 'archived task ' + id + ' is in no zone row')
    for (const status of HOME.pulse) {
      const numeral = pulseOf(tab, status)
      if (numeral) {
        await tab.press(numeral, status + ' filter')
        const listed = allRows()
        for (const id of archivedIds) assert.ok(!listed.includes(id), 'archived task ' + id + ' not listed in the ' + status + ' filter')
        const clear = tab.action(HOME.action.clearFilter)[0]
        if (clear) await tab.press(clear, 'clear filter')
      }
    }
  })
}

registerTbuiSessionHome()
