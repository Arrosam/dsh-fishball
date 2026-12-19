// TBUI verified Project-session lookup (Project page + Home shortcut), Home icons, the collapsed Archived (N)
// disclosure, open counts excluding archived tasks and zero-count-free tiles. Written from the requirements.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { FIXTURE, HOME, V3 } from './view/constants.mjs'
import { boardTab, session, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { TBUI_DEFAULT, callShape, callsTo, installPageView, okJson, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, activate, archivedDisclosure, buttonsIn, containsShape, controlsIn, ensurePicker, findControls, iconShapesFromPicker, isDisabled, norm, parentMap, pressedOptions, projectEntryNode, projectStateChip, show, statusLines, truthy, visibleIn, visibleText } from './view/tbui-readers.mjs'
import { pulseCounts, pulseOf, tilesOf, tileIds, openCounts, zoneOf } from './view/board-readers.mjs'

const alpha = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const beta = tbuiProject('p_beta', 'Beta bench', { icon: 'flag', running: false })
const starting = tbuiProject('p_starting', 'Starting bay', { icon: 'book', status: 'starting' })
const failed = tbuiProject('p_failed', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
const legacy = tbuiProject('p_legacy', 'Legacy bay', { icon: 'flask', legacy: true })
const archived = tbuiProject('p_archived', 'Archived bay', { icon: 'book', archived: true })
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const frameOf = (projects, tasks = [], revision = 1) => tbuiFrame(tasks, projects, { revision })

function matchesShortcut(tab, node) {
  return PATTERN.openSession.some((re) => [node.props?.['aria-label'], norm(textOf(node)), ...(node.props?.title ? [node.props.title] : [])].some((v) => typeof v === 'string' && re.test(v)))
}
/** The session shortcut belonging to one Home tile/entry: named for the Project or the sibling shortcut of its tile. */
function sessionShortcutFor(tab, project, container) {
  const parents = parentMap(tab)
  const isShortcut = (n) => n.tag === 'button' && n !== container && !isDisabled(n) && matchesShortcut(tab, n)
  const named = (n) => [n.props?.['aria-label'], norm(textOf(n)), n.props?.title].some((v) => typeof v === 'string' && (v.includes(project.name) || v.includes(project.id)))
  if (container) {
    const parent = parents.get(container)
    if (parent && typeof parent !== 'string') {
      const namedInParent = controlsIn(tab, parent).filter((n) => isShortcut(n) && named(n))
      if (namedInParent.length === 1) return namedInParent[0]
      const siblings = parent.children ?? []
      const at = siblings.indexOf(container)
      if (at >= 0) {
        for (let i = at + 1; i < siblings.length; i++) {
          const sibling = siblings[i]
          if (typeof sibling === 'string') continue
          if (sibling.props?.[V3.hook.project] !== undefined) break
          const found = controlsIn(tab, sibling).filter(isShortcut)
          if (found.length) return found[0]
        }
      }
    }
  }
  return controlsIn(tab, tab.tree()).find((n) => isShortcut(n) && named(n)) ?? null
}
function tileOf(tab, id) { return tilesOf(tab).find((n) => String(n.props?.[V3.hook.project]) === id) }

async function homePage(c, frame, options = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = installPageView(tab)
  await tab.deliver(frame)
  return { tab, pageView }
}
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

  caseTest('TBUI-SESSION-HOME-01', 'Home tile session shortcut decision table and lookup', 'Only openable non-Default Projects (active, non-archived, bound session) have a native session shortcut on their Home tile: alpha/beta have one, starting/start-failed/legacy/Default and archived Projects do not; pressing a shortcut GETs project-session for that tile id and opens the verified target; refusals show a failure line and open nothing; Default remains free of any session shortcut or lookup', async (c) => {
    const { tab, pageView } = await homePage(c, frameOf([DEFAULT, alpha, beta, starting, failed, legacy, archived]))
    const byId = new Map([alpha, beta, starting, failed, legacy, DEFAULT, archived].map((p) => [p.id, p]))
    const ids = [alpha.id, beta.id, starting.id, failed.id, legacy.id, DEFAULT.id]
    for (const id of ids) {
      const tile = tileOf(tab, id)
      assert.ok(tile, id + ': open Home tile shown')
      const shortcut = sessionShortcutFor(tab, byId.get(id), tile)
      if ([alpha.id, beta.id].includes(id)) assert.ok(shortcut, id + ': openable non-Default tile has a session shortcut')
      else assert.equal(shortcut, null, id + ': no session shortcut')
    }
    const toggle = archivedDisclosure(tab, 1)
    assert.ok(toggle, 'Archived (1) disclosure')
    await activate(tab, toggle, 'Archived disclosure')
    const archivedEntry = projectEntryNode(tab, archived)
    assert.ok(archivedEntry, 'archived entry shown when expanded')
    assert.equal(sessionShortcutFor(tab, archived, archivedEntry), null, 'archived Project has no session shortcut')
    await activate(tab, toggle, 'collapse archived')

    const sidA = 'session-fishball-project-alpha-home'
    tab.answer(TBUI.route.session, (call) => {
      const pid = new URL(call.url).searchParams.get('projectId')
      return { status: 200, json: { ok: true, projectId: pid, sessionId: pid === alpha.id ? sidA : 'session-fishball-project-beta-home' } }
    })
    const aShortcut = sessionShortcutFor(tab, alpha, tileOf(tab, alpha.id))
    const from = tab.fetches().length
    await activate(tab, aShortcut, 'Alpha shortcut')
    const calls = callsTo(tab, TBUI.route.session, from)
    assert.equal(calls.length, 1, 'one lookup from the shortcut')
    assert.equal(calls[0].method, 'GET', 'shortcut lookup is GET')
    assert.equal(new URL(calls[0].url).search, '?projectId=' + encodeURIComponent(alpha.id), 'shortcut names its Project id only')
    assert.deepEqual(pageView.openCalls, [{ projectId: alpha.id, sessionId: sidA, name: alpha.name, icon: alpha.icon }], 'verified target opened')
    const bShortcut = sessionShortcutFor(tab, beta, tileOf(tab, beta.id))
    await activate(tab, bShortcut, 'Beta shortcut')
    assert.equal(new URL(callsTo(tab, TBUI.route.session, from).at(-1).url).searchParams.get('projectId'), beta.id, 'Beta shortcut asks for beta')
    assert.deepEqual(pageView.openCalls.at(-1), { projectId: beta.id, sessionId: 'session-fishball-project-beta-home', name: beta.name, icon: beta.icon }, 'Beta target opened')

    tab.answer(TBUI.route.session, () => refused(TBUI.code.sessionUnavailable))
    const opens = pageView.openCalls.length
    await activate(tab, sessionShortcutFor(tab, alpha, tileOf(tab, alpha.id)), 'Alpha shortcut refused')
    assert.equal(pageView.openCalls.length, opens, 'refused shortcut opens nothing')
    assertLookupFailure(tab, { code: TBUI.code.sessionUnavailable, label: 'Home shortcut refusal' })

    const sessionFetches = tab.fetches().filter((call) => call.path === TBUI.route.session).length
    await tab.press(tileOf(tab, DEFAULT.id), 'Default tile')
    assert.equal(tab.fetches().filter((call) => call.path === TBUI.route.session).length, sessionFetches, 'Default tile performs no project-session lookup')
    assert.equal(pageView.openCalls.length, opens, 'Default opens no Project session')
    assert.ok(visibleText(tab).includes(DEFAULT.name), 'Default page opened')
  })

  caseTest('TBUI-HOME-EP-ICONS', 'Home Project SVG icons and live update', 'Every open Project tile and expanded archived row draws its Project SVG icon (the same distinct built-in shape the picker uses); a frame changing a Project icon and name updates the Home tile live', async (c) => {
    const { tab } = await projectPage(c, alpha, [DEFAULT, alpha, beta])
    await ensurePicker(tab)
    const shapes = iconShapesFromPicker(tab)
    assert.equal(Object.keys(shapes).length, TBUI.icons.length, 'six picker shapes')
    const home = tab.byAttr(V3.hook.crumb, V3.home)[0]
    await tab.press(home, 'Home')
    const aTile = tileOf(tab, alpha.id)
    const bTile = tileOf(tab, beta.id)
    const dTile = tileOf(tab, DEFAULT.id)
    assert.ok(aTile && bTile && dTile, 'Home tiles')
    assert.ok(containsShape(tab, aTile, shapes.rocket), 'Alpha tile shows rocket')
    assert.ok(containsShape(tab, bTile, shapes.flag), 'Beta tile shows flag')
    assert.ok(containsShape(tab, dTile, shapes.folder), 'Default tile shows folder')
    const view = tbuiFrame([], [DEFAULT, alpha, beta], { revision: 2 })
    const changed = { ...view, revision: 3, projects: view.projects.map((p) => p.id === alpha.id ? { ...p, icon: 'flask', name: 'Alpha new name' } : p) }
    await tab.deliver(changed)
    const updated = tileOf(tab, alpha.id)
    assert.ok(updated, 'Alpha tile still present')
    assert.ok(containsShape(tab, updated, shapes.flask), 'Alpha tile shows the live flask icon')
    assert.ok(visibleText(tab, updated).includes('Alpha new name'), 'Alpha tile shows the live name')
  })

  caseTest('TBUI-HOME-EP-ARCHIVED', 'Home Archived (N) disclosure', 'Archived Projects, including archived descendants under an archived ancestor, are listed under a collapsed native Archived (N) disclosure outside open counts, zones and tiles; N counts top-most archived Projects only (archived children stay hidden inside their archived ancestor); toggling expands/collapses; the disclosure is hidden at N=0 and follows frame changes', async (c) => {
    const studio = tbuiProject('p_studio', 'Studio notes', { icon: 'wrench' })
    const archLeaf = tbuiProject('p_arch_leaf', 'Archived leaf', { parent: studio, icon: 'flag', archived: true })
    const archRoot = tbuiProject('p_arch_root', 'Archived root', { icon: 'book', archived: true })
    const archChild = tbuiProject('p_arch_child', 'Archived child', { parent: archRoot, icon: 'rocket', archived: true })
    const archGrand = tbuiProject('p_arch_grand', 'Archived grandchild', { parent: archChild, icon: 'flask', archived: true })
    const projects = [DEFAULT, alpha, studio, archRoot, archChild, archGrand, archLeaf]
    const { tab } = await homePage(c, frameOf(projects))
    const disclosure = () => archivedDisclosure(tab, 2)
    const toggle = disclosure()
    assert.ok(toggle, 'Archived (2) disclosure exists')
    assert.equal(toggle.tag, 'button', 'disclosure is a native button')
    assert.equal(norm(textOf(toggle)), TBUI.archivedDisclosure(2), 'names the top-most archived count')
    assert.equal(String(toggle.props?.['aria-expanded']), 'false', 'collapsed by default')
    const archivedProjects = [archRoot, archChild, archGrand, archLeaf]
    for (const p of archivedProjects) assert.equal(projectEntryNode(tab, p), null, p.name + ' hidden while collapsed')
    const parents = parentMap(tab)
    for (let at = parents.get(toggle); at; at = parents.get(at)) {
      if (typeof at === 'string') continue
      assert.equal(at.props?.[HOME.hook.zone], undefined, 'Archived disclosure sits outside Home zones/tiles')
    }
    assert.ok(!tileIds(tab).includes(archRoot.id) && !tileIds(tab).includes(archLeaf.id), 'archived Projects are not open tiles')
    await activate(tab, toggle, 'expand Archived')
    assert.equal(String(disclosure().props?.['aria-expanded']), 'true', 'expanded')
    const shownRoot = projectEntryNode(tab, archRoot)
    const shownLeaf = projectEntryNode(tab, archLeaf)
    assert.ok(shownRoot && shownLeaf, 'top-most archived Projects shown')
    assert.equal(projectEntryNode(tab, archChild), null, 'archived child not shown separately')
    assert.equal(projectEntryNode(tab, archGrand), null, 'archived grandchild not shown separately')
    const visibleTextAfter = visibleText(tab)
    assert.ok(!visibleTextAfter.includes(archChild.name) && !visibleTextAfter.includes(archGrand.name), 'archived children names not shown inside the ancestor entry')
    assert.ok(!visibleText(tab, shownRoot).includes(archChild.name), 'ancestor entry does not list its archived child')
    for (const [entry, p] of [[shownRoot, archRoot], [shownLeaf, archLeaf]]) {
      assert.equal(sessionShortcutFor(tab, p, entry), null, 'archived entry has no session shortcut')
      for (let at = parents.get(entry); at; at = parents.get(at)) {
        if (typeof at === 'string') continue
        assert.equal(at.props?.[HOME.hook.zone], undefined, 'archived entry is outside Home zones/tiles')
      }
    }
    const visibleArchivedIds = new Set(visibleIn(tab).map((n) => n.props?.[V3.hook.project]).filter((id) => archivedProjects.some((p) => p.id === id)))
    assert.deepEqual([...visibleArchivedIds].sort(), [archLeaf.id, archRoot.id].sort(), 'only the two top-most archived entries')
    await activate(tab, disclosure(), 'collapse Archived')
    assert.equal(String(disclosure().props?.['aria-expanded']), 'false', 'collapsed again')
    for (const p of archivedProjects) assert.equal(projectEntryNode(tab, p), null, p.name + ' hidden after collapse')
    // Count follows the frame: only archRoot archived -> Archived (1); none -> no disclosure.
    const one = projects.map((p) => p.id === archRoot.id ? p : (p.archived ? tbuiProject(p.id, p.name, { parent: p.parent, icon: p.icon, archived: false }) : p))
    await tab.deliver(tbuiFrame([], one, { revision: 2 }))
    const oneToggle = archivedDisclosure(tab, 1)
    assert.ok(oneToggle, 'Archived (1) after frame')
    assert.equal(norm(textOf(oneToggle)), TBUI.archivedDisclosure(1), 'count updated to one top-most archived Project')
    const none = [DEFAULT, alpha, studio]
    await tab.deliver(tbuiFrame([], none, { revision: 3 }))
    assert.equal(archivedDisclosure(tab), undefined, 'no Archived disclosure at N=0')
    assert.ok(!buttonsIn(tab).some((b) => /archived\s*[\(（]\s*0\s*[\)）]/i.test(norm(textOf(b)))), 'no Archived (0) drawn')
  })

  caseTest('TBUI-HOME-EP-COUNTS', 'Home counts exclude archived tasks and open tiles show no zero counts', 'Archived Projects\' tasks are excluded from the Home pulse open status counts and every Home task zone/filter; open Project tiles show no zero counts', async (c) => {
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
    const openTiles = tilesOf(tab)
    assert.ok(openTiles.length > 0, 'open Project tiles present')
    for (const tile of openTiles) {
      const text = visibleText(tab, tile)
      assert.ok(!/(^|\D)0(\D|$)/.test(text), 'open tile shows no zero count: ' + show(text))
      const zeroTexts = findAll([tile], (n) => norm(textOf(n)) === '0' && !findAll([n], (m) => m !== n && norm(textOf(m)) === '0').length)
      assert.deepEqual(zeroTexts.map((n) => n.tag), [], 'no zero-count element inside an open tile')
    }
    const zetaTile = tileOf(tab, zeta.id)
    assert.ok(zetaTile, 'empty Project tile still open')
  })
}

registerTbuiSessionHome()
