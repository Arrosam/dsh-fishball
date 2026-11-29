/**
 * The Fishball tab's update surface (client.fishball.js, unread) on the scripted DSH page of the
 * pages area, over a scripted instance answering the update routes.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CPU-UI-ICON | EP | data: icon; none; icon that fails to load | <img src alt="" data-fishball-icon>; DSH default artwork; artwork after onError |
 * | CPU-UI-HEAD | use case | rows | Check for updates and Update all are stock Buttons; exactly one status line (role=status) |
 * | CPU-DT-ALL | decision table | update rows × checking × job × recovery | Update all enabled only with ≥1 update row and nothing running and no recovery |
 * | CPU-DT-CARD | decision table over check status and job | update/current/unsure/failed/none × job | "Update to x" only for update with no job |
 * | CPU-EP-MANAGED | EP | managed rows | read-only cards: name, version, source Tag; no Switch, trash, Update |
 * | CPU-ST-AUTO | state transition | first open × checkedAt × available | one automatic check only on first open with checkedAt null and available |
 * | CPU-ST-POLL | page clock | checking / running / staged only / idle | GET updates about once a second only while a check or job runs |
 * | CPU-EP-LINE | EP over the state | checking; progress; failed verified/required; staged on/off; available count; up to date | the line's words |
 * | CPU-DT-LOCK | decision table staged × instance on × recovery | tab Install, Switch, trash; Add-menu item; detail Use/Install | disabled when staged-and-on (shortcuts also for recovery) |
 * | CPU-ST-AUTO refused | state transition | Host refuses the automatic check | reopening checks again |
 * | CPU-EP-POST | use case | press Update to / Update all | POST update {names} with one / all update names, in list order |
 * | CPU-EP-ZH | EP over language | zh | translated words, no English update words |
 */
import assert from 'node:assert/strict'
import { caseTest } from '@dsh-instance/test-helpers/cases'
import { show } from '@dsh-instance/test-helpers/json'
import { wordsOf } from '@dsh-instance/test-helpers/page'
import { byAttr, findAll, textOf } from '@dsh-instance/test-helpers/react-shim'
import { requestsTo, scriptedInstance } from '../pages/fakes.mjs'
import { openTab } from '../pages/open.mjs'
import { openInstancePage } from '../pages/page.mjs'
import { FIX, HOOK, ROUTES, SDKS, STOCK, WORDS } from './constants.mjs'

const ICON = 'data:' + FIX.iconType + ';base64,' + Buffer.from(FIX.icon).toString('base64')
const [A, B, C, L] = ['fbtest-t-a', 'fbtest-t-b', 'fbtest-t-c', 'fbtest-t-local']
const BUNDLES = Object.freeze([
  { name: A, version: '1.0.0', description: 'A', enabled: true, installed: true, source: 'registry', updatable: true, icon: ICON },
  { name: B, version: '1.0.0', description: 'B', enabled: false, installed: true, source: 'registry', updatable: true },
  { name: C, version: '1.0.0', description: 'C', enabled: true, installed: true, source: 'registry', updatable: true },
  { name: L, version: '1.0.0', description: 'L', enabled: true, installed: true, source: 'local', updatable: false },
])
const MANAGED = Object.freeze([{ name: 'fishball-core', version: '1.0.0-alpha.1', source: 'local' }, { name: 'fishball-amenities', version: '1.0.0-alpha.1', source: 'registry' }])
const ROWS = Object.freeze({
  [A]: { status: 'update', installed: '1.0.0', target: '1.1.0' },
  [B]: { status: 'update', installed: '1.0.0', target: '2.0.0' },
  [C]: { status: 'current', installed: '1.0.0' },
})
/** Main-DSH bundles whose detail page offers Use in Fishball (shipped official) and Install to Fishball (with a source). */
const DETAIL_BUNDLES = Object.freeze([
  { name: FIX.shipped, version: '1.0.0', official: true, availability: 'installation', installed: false, enabled: true, optional: true, removable: false, rows: [], overrides: [] },
  { name: 'fbtest-t-detail', version: '1.0.0', official: false, availability: 'profile', installed: true, enabled: true, optional: false, removable: true, rows: [], overrides: [], source: '/fbtest/source/fbtest-t-detail.tgz' },
])
const IDLE = Object.freeze({ ok: true, available: true, checking: false, checkedAt: 1, applies: 'restart', rows: ROWS, job: null, staged: [], recovery: null })
const job = (items, running = true) => ({ id: 'fbtest-job', running, items })
const STAGED = Object.freeze([{ name: A, from: '1.0.0', to: '1.1.0' }])

function world(updates, { onCheck, onUpdate } = {}) {
  const w = scriptedInstance({ handlers: {
    ['GET ' + ROUTES.updates]: () => w.updates,
    ['POST ' + ROUTES.check]: () => onCheck?.() ?? w.updates,
    ['POST ' + ROUTES.update]: (request) => { onUpdate?.(JSON.parse(request.body)); return w.updates },
  } })
  w.plugins = { ok: true, bundles: structuredClone(BUNDLES), managed: structuredClone(MANAGED), protected: w.plugins.protected }
  w.updates = structuredClone(updates)
  return w
}
async function open(t, sdk, updates, options = {}) {
  const w = world(updates, options)
  const opened = await openTab(t, sdk, { world: w, lang: options.lang })
  await opened.page.until(() => requestsTo(opened.page, 'GET', ROUTES.updates).length > 0 && card(opened.tree, A))
  return { ...opened, w }
}
const card = (tree, name) => byAttr(tree(), HOOK.card, name)[0]
const one = (tree, attr, value) => { const found = byAttr(tree(), attr, value); assert.ok(found.length <= 1, 'more than one ' + attr); return found[0] }
const lineWords = (tree) => { const lines = byAttr(tree(), HOOK.line); assert.equal(lines.length, 1, 'status lines: ' + lines.length); assert.equal(lines[0].props.role, 'status'); return wordsOf(lines[0]) }
const updateButtons = (tree) => byAttr(tree(), HOOK.update)
const posts = (page, path) => requestsTo(page, 'POST', path).map((r) => JSON.parse(r.body))
const switchOf = (tree, name) => byAttr(byAttr(tree(), HOOK.toggleWrap, name), HOOK.primitive, STOCK.switch)[0]?.props

for (const sdk of SDKS.updates) {
  caseTest(sdk, 'CPU-UI-ICON', 'three partitions', "a card shows the plugin's own icon, else DSH's default artwork; a failed image falls back", async (t) => {
    const { page, tree } = await open(t, sdk, IDLE)
    const [img] = byAttr([card(tree, A)], HOOK.icon)
    assert.ok(img, 'no icon image on ' + A)
    assert.deepEqual([img.tag, img.props.src, img.props.alt], ['img', ICON, ''])
    assert.equal(byAttr([card(tree, A)], HOOK.primitive, STOCK.artwork).length, 0)
    assert.equal(byAttr([card(tree, B)], HOOK.icon).length, 0)
    assert.equal(byAttr([card(tree, B)], HOOK.primitive, STOCK.artwork).length, 1, "no DSH default artwork on a card without an icon")
    img.props.onError?.({ currentTarget: img, target: img })
    await page.settle()
    assert.equal(byAttr([card(tree, A)], HOOK.icon).length, 0, 'the failed image stayed')
    assert.equal(byAttr([card(tree, A)], HOOK.primitive, STOCK.artwork).length, 1, 'no fallback artwork after the image failed')
    assert.deepEqual(page.errors, [])
  })

  caseTest(sdk, 'CPU-UI-HEAD', 'controls', 'Check for updates and Update all are stock Buttons in the heading row; one status line under it', async (t) => {
    const { tree } = await open(t, sdk, IDLE)
    for (const attr of [HOOK.check, HOOK.updateAll]) {
      const button = one(tree, attr)
      assert.ok(button, 'missing ' + attr)
      assert.equal(button.tag, 'button')
      assert.equal(button.props[HOOK.primitive], STOCK.button, attr + ' is not DSH\'s Button')
    }
    assert.match(wordsOf(one(tree, HOOK.check)), /Check for updates/)
    assert.match(wordsOf(one(tree, HOOK.updateAll)), /Update all/)
    lineWords(tree)
  })

  for (const [part, updates, enabled] of [
    ['updates, idle', IDLE, true],
    ['no update rows', { ...IDLE, rows: { [C]: ROWS[C] } }, false],
    ['no rows at all', { ...IDLE, rows: {} }, false],
    ['checking', { ...IDLE, checking: true }, false],
    ['job running', { ...IDLE, job: job([{ name: A, from: '1.0.0', to: '1.1.0', state: 'running', phase: 'installing' }]) }, false],
    ['job finished', { ...IDLE, rows: { [B]: ROWS[B] }, job: job([{ name: A, from: '1.0.0', to: '1.1.0', state: 'staged' }], false), staged: STAGED }, true],
    ['recovery required', { ...IDLE, recovery: { name: A, code: 'verification-failed' } }, false],
  ]) {
    caseTest(sdk, 'CPU-DT-ALL', part, 'Update all is enabled only with an update row, nothing running and no recovery: ' + enabled, async (t) => {
      const { tree } = await open(t, sdk, updates)
      assert.equal(one(tree, HOOK.updateAll)?.props.disabled === true, !enabled, show(updates))
    })
  }

  caseTest(sdk, 'CPU-DT-CARD', 'statuses', "Update to {target} only on rows with status update; current, unsure, failed, unchecked and local rows have none", async (t) => {
    const rows = { [A]: ROWS[A], [B]: { status: 'unsure', installed: '1.0.0' }, [C]: { status: 'failed', problem: 'network' } }
    const { tree } = await open(t, sdk, { ...IDLE, rows })
    assert.deepEqual(updateButtons(tree).map((b) => b.props[HOOK.update]), [A])
    const [button] = updateButtons(tree)
    assert.equal(button.props[HOOK.primitive], STOCK.button)
    // The visible label; an accessible name (aria-label) may add the plugin name.
    assert.equal(textOf(button).replace(/\s+/g, ' ').trim(), WORDS.updateTo('1.1.0'))
    assert.ok(findAll([card(tree, A)], (n) => n === button).length === 1, 'the Update button is not on its card')
    for (const name of [B, C, L]) assert.equal(byAttr([card(tree, name)], HOOK.update).length, 0, name)
    assert.ok(switchOf(tree, L), 'the local card lost its switch')
    assert.equal(byAttr([card(tree, L)], HOOK.uninstall, L).length, 1, 'the local card lost its trash button')
  })

  caseTest(sdk, 'CPU-DT-CARD', 'job running', 'no Update to button while a job runs', async (t) => {
    const { tree } = await open(t, sdk, { ...IDLE, job: job([{ name: B, from: '1.0.0', to: '2.0.0', state: 'running', phase: 'installing' }]) })
    assert.deepEqual(updateButtons(tree), [])
  })

  caseTest(sdk, 'CPU-EP-MANAGED', 'read-only', 'managed rows are cards with name, version and a source Tag, and no Switch, trash or Update', async (t) => {
    const { tree } = await open(t, sdk, { ...IDLE, rows: { ...ROWS, 'fishball-core': { status: 'update', installed: '1.0.0', target: '9.0.0' } } })
    for (const row of MANAGED) {
      const node = one(tree, HOOK.managed, row.name)
      assert.ok(node, 'no managed card for ' + row.name)
      const words = wordsOf(node)
      assert.ok(words.includes(row.name) && words.includes(row.version), words)
      assert.ok(byAttr([node], HOOK.primitive, STOCK.tag).length >= 1, 'no Tag on ' + row.name)
      assert.equal(byAttr([node], HOOK.primitive, STOCK.switch).length, 0)
      assert.equal(byAttr([node], HOOK.uninstall).length, 0)
      assert.equal(byAttr([node], HOOK.update).length, 0)
      assert.equal(card(tree, row.name), undefined, row.name + ' rendered as a manageable card')
    }
  })

  for (const [part, updates, auto] of [
    ['first open, never checked', { ...IDLE, checkedAt: null, rows: {} }, true],
    ['already checked', IDLE, false],
    ['unavailable', { ...IDLE, available: false, checkedAt: null, rows: {} }, false],
  ]) {
    caseTest(sdk, 'CPU-ST-AUTO', part, 'the tab starts a check by itself: ' + auto, async (t) => {
      const { page } = await open(t, sdk, updates)
      assert.deepEqual(posts(page, ROUTES.check), auto ? [{}] : [], show(page.requests.map((r) => r.method + ' ' + r.path)))
    })
  }

  caseTest(sdk, 'CPU-ST-AUTO', 'remount in the same page', 'opening the tab again in the same page session does not check again', async (t) => {
    const { page, w } = await open(t, sdk, { ...IDLE, checkedAt: null, rows: {} })
    assert.equal(posts(page, ROUTES.check).length, 1)
    w.updates = { ...IDLE, checkedAt: null, rows: {} } // e.g. the host restarted in between
    await page.unmount('tab')
    const [entry] = page.entriesOf('plugins.tab')
    await page.mount('tab2', entry, { t: page.services.locale.bind(entry.options.locale), install() {}, update() {}, openPackage() {} })
    await page.until(() => requestsTo(page, 'GET', ROUTES.updates).length > 1)
    assert.equal(posts(page, ROUTES.check).length, 1, 'a second automatic check in one page session')
  })

  for (const [part, updates, polls] of [
    ['checking', { ...IDLE, checking: true }, true],
    ['job running', { ...IDLE, job: job([{ name: A, from: '1.0.0', to: '1.1.0', state: 'running', phase: 'installing' }]) }, true],
    ['staged only', { ...IDLE, staged: STAGED }, false],
    ['idle', IDLE, false],
  ]) {
    caseTest(sdk, 'CPU-ST-POLL', part, 'GET plugins/updates about once a second only while a check or job runs: ' + polls, async (t) => {
      const { page } = await open(t, sdk, updates)
      const before = requestsTo(page, 'GET', ROUTES.updates).length
      await page.tick(3500)
      const reads = requestsTo(page, 'GET', ROUTES.updates).length - before
      if (polls) assert.ok(reads >= 2 && reads <= 5, 'reads in 3.5 s: ' + reads)
      else assert.equal(reads, 0, 'the idle tab kept polling')
    })
  }

  caseTest(sdk, 'CPU-ST-POLL', 'running → staged → cleared', 'the tab follows the job and stops reading once it no longer runs', async (t) => {
    const items = [{ name: A, from: '1.0.0', to: '1.1.0', state: 'running', phase: 'installing' }, { name: B, from: '1.0.0', to: '2.0.0', state: 'queued' }]
    const { page, tree, w } = await open(t, sdk, { ...IDLE, job: job(items) })
    assert.equal(lineWords(tree).includes(WORDS.progress({ i: 1, n: 2, name: A, from: '1.0.0', to: '1.1.0' })), true, lineWords(tree))
    w.updates = { ...IDLE, job: job([{ ...items[0], state: 'staged', phase: undefined }, { ...items[1], state: 'running', phase: 'installing' }]), staged: STAGED }
    await page.tick(1100)
    assert.ok(lineWords(tree).includes(WORDS.progress({ i: 2, n: 2, name: B, from: '1.0.0', to: '2.0.0' })), lineWords(tree))
    w.updates = { ...IDLE, rows: {}, job: job([{ ...items[0], state: 'staged', phase: undefined }, { ...items[1], state: 'staged', phase: undefined }], false), staged: [...STAGED, { name: B, from: '1.0.0', to: '2.0.0' }] }
    await page.tick(1100)
    assert.match(lineWords(tree), WORDS.restartNeeded)
    const settled = requestsTo(page, 'GET', ROUTES.updates).length
    await page.tick(3500)
    assert.equal(requestsTo(page, 'GET', ROUTES.updates).length, settled, 'kept polling after the job finished (merely staged)')
  })

  for (const [part, updates, expected] of [
    ['checking', { ...IDLE, checking: true, rows: {} }, WORDS.checking],
    ['failed, verified', { ...IDLE, job: job([{ name: A, from: '1.0.0', to: '1.1.0', state: 'failed', code: 'verification-failed', recovery: 'verified', restored: '1.0.0' }, { name: B, from: '1.0.0', to: '2.0.0', state: 'not-attempted' }], false) }, new RegExp(WORDS.rolledBack('1.0.0'))],
    ['staged, instance on', { ...IDLE, staged: STAGED }, WORDS.restartNeeded],
    ['staged, instance off', { ...IDLE, applies: 'next-start', staged: STAGED }, WORDS.nextStart],
    ['two available', IDLE, /\b2\b/],
    ['up to date', { ...IDLE, rows: { [C]: ROWS[C] } }, WORDS.upToDate],
  ]) {
    caseTest(sdk, 'CPU-EP-LINE', part, 'the one status line says: ' + expected, async (t) => {
      const { tree } = await open(t, sdk, updates)
      assert.match(lineWords(tree), expected)
    })
  }

  caseTest(sdk, 'CPU-EP-LINE', 'failed, recovery required', 'a failure that was not verified never says Rolled back', async (t) => {
    const { tree } = await open(t, sdk, { ...IDLE, recovery: { name: A, code: 'verification-failed' }, job: job([{ name: A, from: '1.0.0', to: '1.1.0', state: 'failed', code: 'verification-failed', recovery: 'required' }], false) })
    assert.doesNotMatch(lineWords(tree), /Rolled back/)
    assert.ok(lineWords(tree).length > 0)
  })

  caseTest(sdk, 'CPU-EP-LINE', 'staged lists names', 'the restart line names the staged updates', async (t) => {
    const { tree } = await open(t, sdk, { ...IDLE, staged: [...STAGED, { name: B, from: '1.0.0', to: '2.0.0' }] })
    const words = lineWords(tree)
    for (const name of [A, B]) assert.ok(words.includes(name), words)
  })

  for (const [part, applies, staged, locked] of [
    ['staged, instance on', 'restart', STAGED, true],
    ['staged, instance off', 'next-start', STAGED, false],
    ['nothing staged, instance on', 'restart', [], false],
  ]) {
    caseTest(sdk, 'CPU-DT-LOCK', part, 'Install for Fishball, switches and trash disabled: ' + locked, async (t) => {
      const { tree } = await open(t, sdk, { ...IDLE, applies, staged })
      const install = findAll(tree(), (n) => n.props[HOOK.installOpen] !== undefined)[0]
      assert.ok(install, 'no Install for Fishball')
      assert.equal(install.props.disabled === true, locked, 'install')
      for (const { name } of BUNDLES) {
        assert.equal(switchOf(tree, name)?.disabled === true, locked, 'switch ' + name)
        assert.equal(byAttr(tree(), HOOK.uninstall, name)[0]?.props.disabled === true, locked, 'trash ' + name)
      }
    })
  }

  caseTest(sdk, 'CPU-EP-POST', 'one and all', 'Update to posts that name; Update all posts every update row in list order', async (t) => {
    const { page, tree } = await open(t, sdk, IDLE)
    await page.press(updateButtons(tree).find((b) => b.props[HOOK.update] === B))
    await page.press(one(tree, HOOK.updateAll))
    assert.deepEqual(posts(page, ROUTES.update), [{ names: [B] }, { names: [A, B] }])
  })

  caseTest(sdk, 'CPU-EP-POST', 'check', 'Check for updates posts {} to plugins/check', async (t) => {
    const { page, tree } = await open(t, sdk, IDLE)
    await page.press(one(tree, HOOK.check))
    assert.deepEqual(posts(page, ROUTES.check), [{}])
  })

  caseTest(sdk, 'CPU-EP-ZH', 'words', 'in zh the update controls and line are translated', async (t) => {
    const { tree } = await open(t, sdk, IDLE, { lang: 'zh' })
    for (const node of [one(tree, HOOK.check), one(tree, HOOK.updateAll), updateButtons(tree)[0]]) {
      assert.match(wordsOf(node), WORDS.cjk, wordsOf(node))
      assert.doesNotMatch(wordsOf(node), /Update|Check/)
    }
    assert.match(lineWords(tree), WORDS.cjk)
  })
  caseTest(sdk, 'CPU-EP-LINE', 'nothing to say', 'the status line element is present even when empty, and never hidden', async (t) => {
    const { tree } = await open(t, sdk, { ...IDLE, available: false, checkedAt: null, rows: {} })
    const lines = byAttr(tree(), HOOK.line)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].props.role, 'status')
    assert.equal(lines[0].props.hidden, undefined, 'the line carries hidden')
  })

  caseTest(sdk, 'CPU-ST-AUTO', 'refused first check', 'an automatic check the Host refused does not count: reopening the tab checks again', async (t) => {
    const { page, w } = await open(t, sdk, { ...IDLE, checkedAt: null, rows: {} }, { onCheck: () => ({ ok: false, code: 'busy' }) })
    assert.equal(posts(page, ROUTES.check).length, 1)
    await page.unmount('tab')
    const [entry] = page.entriesOf('plugins.tab')
    await page.mount('tab2', entry, { t: page.services.locale.bind(entry.options.locale), install() {}, update() {}, openPackage() {} })
    await page.until(() => posts(page, ROUTES.check).length > 1)
    assert.equal(posts(page, ROUTES.check).length, 2)
  })

  for (const [part, extra, locked] of [
    ['restart pending', { staged: STAGED }, true],
    ['recovery required', { recovery: { name: A, code: 'verification-failed' } }, true],
    ['staged, instance off', { applies: 'next-start', staged: STAGED }, false],
    ['neither', {}, false],
  ]) {
    caseTest(sdk, 'CPU-DT-LOCK', 'shortcuts, ' + part, 'the Add-menu Install for Fishball and detail Use/Install to Fishball are disabled: ' + locked, async (t) => {
      const w = world({ ...IDLE, ...extra })
      const page = await openInstancePage(t, { sdk, respond: w.respond, mainBundles: DETAIL_BUNDLES })
      const [add] = page.entriesOf('plugins.add.actions')
      const addTree = await page.mount('add', add, { t: page.services.locale.bind(add.options.locale), close() {}, install() {} })
      for (const subject of DETAIL_BUNDLES) {
        const [detail] = page.entriesOf('plugins.detail.actions')
        const key = 'detail-' + subject.name
        const tree = await page.mount(key, detail, { subject: { kind: 'bundle', pkg: { ...subject } }, t: page.services.locale.bind(detail.options.locale) })
        await page.until(() => requestsTo(page, 'GET', ROUTES.updates).length > 0 && findAll(tree(), (n) => n.tag === 'button').length > 0)
        const [button] = findAll(tree(), (n) => n.tag === 'button')
        assert.equal(button.props.disabled === true, locked, subject.name + ' ' + wordsOf(button))
      }
      const [item] = findAll(addTree(), (n) => n.props[HOOK.primitive] === 'MenuItemButton')
      assert.ok(item, 'no Add-menu item')
      assert.equal(item.props.disabled === true, locked, 'Add menu Install for Fishball')
    })
  }
}