// TBUI en + zh copy coverage for every new Project UI label/copy (requirements §7 and TBUI-10). Renders the
// same fixtures in en and zh and ties each new string to its Chinese counterpart by tree position.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { V3 } from './view/constants.mjs'
import { boardTab } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { installPageView, okJson, openTaskIn, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, accessibleName, activate, archivedDisclosure, briefFields, buttonsIn, cancelIn, changeIconTextButtons, confirmArchiveIn, descriptorsOf, dialogs, ensurePicker, failureRetry, findControls, formFields, headerIconTrigger, headerScope, iconOptions, isDisabled, norm, openBrief, optionForIcon, parentMap, projectEntryNode, projectStateChip, show, truthy, unarchiveInput, visibleIn, visibleText } from './view/tbui-readers.mjs'

const HAN = /\p{Script=Han}/u
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const starting = tbuiProject('p_starting', 'Starting bay', { icon: 'book', status: 'starting' })
const failed = tbuiProject('p_failed', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
const archived = tbuiProject('p_archived', 'Archived bay', { icon: 'flag', archived: true })
const legacy = tbuiProject('p_legacy', 'Legacy bay', { icon: 'flask', legacy: true })

const NEW_LABEL = Object.freeze([
  /\bopen\b.*\bsession\b/i, /\bchange\s+project\s+icon\b/i, /\barchive project\b/i, /\bunarchive project\b/i,
  /\bretry start\b/i, /\bstart with brief\b/i, /^retry\b/i, /^cancel\b/i, /^delete\b/i,
  /\barchived\s*[\(（]\s*\d+\s*[\)）]/i, /\b(folder|flag|rocket|book|wrench|flask)\b.*icon/i,
])

function nodePaths(tab) {
  const byPath = new Map()
  const pathOf = new Map()
  const visit = (node, key) => {
    if (typeof node === 'string') return
    byPath.set(key, node)
    pathOf.set(node, key)
    ;(node.children ?? []).forEach((child, i) => visit(child, key + '/' + i))
  }
  tab.tree().forEach((node, i) => visit(node, String(i)))
  return { byPath, pathOf }
}
function assertZhCopy(enNode, zhNode, label) {
  assert.ok(enNode && zhNode, label + ': both en and zh nodes exist')
  const en = norm(textOf(enNode))
  const zh = norm(textOf(zhNode))
  assert.notEqual(zh, en, label + ': zh copy differs from en (' + show(en) + ')')
  assert.match(zh, HAN, label + ': zh copy contains Chinese text: ' + show(zh))
}
function pairedButtons(tab) { return buttonsIn(tab).map((n) => ({ node: n, name: accessibleName(tab, n) })) }

async function pairPages(c, project, projects, { archivedOpen = false, options = {} } = {}) {
  const make = async (lang) => {
    const tab = await boardTab(c, { open: null, lang, ...options })
    const pageView = installPageView(tab)
    // A legacy root's page opens on main only from a task row's Project path (taskboard-project-entry).
    await tab.deliver(tbuiFrame(project.projectSessionId === null && project.id !== TBUI.defaultId && !project.archived ? [openTaskIn(1, project)] : [], projects))
    if (archivedOpen) {
      const toggle = archivedDisclosure(tab, 1)
      assert.ok(toggle, lang + ': Archived disclosure')
      if (!truthy(toggle.props?.['aria-expanded'])) await activate(tab, toggle, 'Archived')
      const entry = projectEntryNode(tab, project)
      assert.ok(entry, lang + ': archived entry')
      if (typeof entry.props?.onClick === 'function') await tab.press(entry, project.name)
      else await activate(tab, buttonsIn(tab, entry)[0] ?? entry, project.name)
    } else await tab.openProject(project.id)
    return { tab, pageView }
  }
  return { en: await make('en'), zh: await make('zh') }
}

function assertButtonsLocalized(enTab, zhTab, label) {
  const en = pairedButtons(enTab)
  const zh = pairedButtons(zhTab)
  assert.equal(zh.length, en.length, label + ': same native button structure in zh')
  let checked = 0
  for (let i = 0; i < en.length; i++) {
    if (NEW_LABEL.some((re) => re.test(en[i].name))) {
      assert.notEqual(zh[i].name, en[i].name, label + ': zh button differs for ' + show(en[i].name))
      assert.match(zh[i].name, HAN, label + ': zh button for ' + show(en[i].name) + ' is Chinese: ' + show(zh[i].name))
      checked += 1
    }
  }
  return checked
}

async function openPickerPair(enTab, zhTab) {
  if (iconOptions(zhTab).length === 0) {
    const enTrigger = headerIconTrigger(enTab)
    assert.ok(enTrigger, 'en Project icon avatar trigger')
    const idx = buttonsIn(enTab).indexOf(enTrigger)
    assert.ok(idx >= 0, 'en Project icon avatar trigger is a native header button')
    const zhButtons = buttonsIn(zhTab)
    assert.ok(zhButtons[idx], 'zh Project icon avatar button at same position')
    await activate(zhTab, zhButtons[idx], 'Project icon avatar zh')
  }
  await ensurePicker(enTab)
}

export function registerTbuiCopy() {
  const fixtures = [
    ['active', alpha, [DEFAULT, alpha], false],
    ['starting', starting, [DEFAULT, starting], false],
    ['start-failed', failed, [DEFAULT, failed], false],
    ['archived', archived, [DEFAULT, archived], true],
    ['legacy', legacy, [DEFAULT, legacy], false],
    ['default', DEFAULT, [DEFAULT, alpha], false],
  ]
  for (const [label, project, projects, archivedOpen] of fixtures) {
    caseTest('TBUI-COPY-EP-01', label, '(' + label + ') en and zh copy exists for the new Project UI: state chip, new action buttons, all six picker option names, and (active) archive dialog copy, (archived) banner/instruction, (legacy) brief field labels contain Chinese copy distinct from English', async (c) => {
      const { en, zh } = await pairPages(c, project, projects, { archivedOpen })
      for (const [lang, page] of [['en', en], ['zh', zh]]) {
        const scope = headerScope(page.tab, project.name) ?? page.tab.tree()
        assert.equal(changeIconTextButtons(page.tab, scope).length, 0, label + ' ' + lang + ': no separate Change icon text button in the Project header')
      }
      if (label !== 'default') {
        const enPaths = nodePaths(en.tab)
        const zhPaths = nodePaths(zh.tab)
        const chips = projectStateChip(en.tab, project.name)
        assert.equal(chips.length, 1, label + ': en state chip')
        const path = enPaths.pathOf.get(chips[0])
        assertZhCopy(chips[0], zhPaths.byPath.get(path), label + ' state chip')
      }
      const checked = assertButtonsLocalized(en.tab, zh.tab, label)
      assert.ok(checked >= 1, label + ': at least one new action translated')
      // Picker options: six distinct Chinese names; pressed index matches.
      await openPickerPair(en.tab, zh.tab)
      const enOptions = iconOptions(en.tab)
      const zhOptions = iconOptions(zh.tab)
      assert.equal(enOptions.length, TBUI.icons.length, label + ': en six picker options')
      assert.equal(zhOptions.length, TBUI.icons.length, label + ': zh six picker options')
      const zhNames = zhOptions.map((n) => accessibleName(zh.tab, n))
      const enNames = enOptions.map((n) => accessibleName(en.tab, n))
      assert.ok(zhNames.every((name) => name && HAN.test(name)), label + ': zh option names Chinese: ' + show(zhNames))
      assert.equal(new Set(zhNames).size, TBUI.icons.length, label + ': distinct zh option names')
      assert.ok(zhNames.every((name, i) => name !== enNames[i]), label + ': zh option names differ from en')
      const pressedEn = enOptions.findIndex((n) => truthy(n.props?.['aria-pressed']))
      const pressedZh = zhOptions.findIndex((n) => truthy(n.props?.['aria-pressed']))
      assert.equal(pressedZh, pressedEn, label + ': pressed option index preserved')
      if (label === 'active') {
        // Archive confirmation dialog copy in en vs zh.
        const enBtn = findControls(en.tab, PATTERN.archive).find((n) => n.tag === 'button')
        const enIndex = buttonsIn(en.tab).indexOf(enBtn)
        const zhBtn = buttonsIn(zh.tab)[enIndex]
        assert.ok(zhBtn, 'zh Archive button at en position')
        await activate(en.tab, enBtn, 'en archive dialog')
        await activate(zh.tab, zhBtn, 'zh archive dialog')
        const enDialog = dialogs(en.tab)[0]
        const zhDialog = dialogs(zh.tab)[0]
        assert.ok(enDialog && zhDialog, label + ': dialogs open in both languages')
        const enDialogPaths = nodePaths(en.tab), zhDialogPaths = nodePaths(zh.tab)
        const texts = visibleIn(en.tab, enDialog).filter((n) => norm(textOf(n)).length > 0)
        for (const node of texts) {
          const p = enDialogPaths.pathOf.get(node)
          if (p === undefined) continue
          const zhNode = zhDialogPaths.byPath.get(p)
          if (!zhNode) continue
          const enText = norm(textOf(node)), zhText = norm(textOf(zhNode))
          if (enText.length > 3 && enText !== project.name && !enText.includes('fbtest') && /[A-Za-z]{3,}/.test(enText) && !/^Archive project$|^Cancel$/.test(enText)) assertZhCopy(node, zhNode, label + ' dialog copy')
        }
        const enDialogButtonNodes = buttonsIn(en.tab, enDialog)
        const zhDialogButtonNodes = buttonsIn(zh.tab, zhDialog)
        const enDialogButtons = enDialogButtonNodes.map((n) => accessibleName(en.tab, n))
        const zhDialogButtons = zhDialogButtonNodes.map((n) => accessibleName(zh.tab, n))
        assert.equal(zhDialogButtons.length, enDialogButtons.length, label + ': dialog buttons same count')
        assert.ok(zhDialogButtons.every((name) => HAN.test(name)), label + ': dialog button copy Chinese: ' + show(zhDialogButtons))
        const cancelIndex = enDialogButtonNodes.indexOf(cancelIn(en.tab, enDialog))
        assert.ok(cancelIndex >= 0, label + ': en dialog Cancel')
        await activate(en.tab, enDialogButtonNodes[cancelIndex], 'en cancel')
        await activate(zh.tab, zhDialogButtonNodes[cancelIndex], 'zh cancel')
        // Failure line copy keeps the canonical lowercase code and localizes the surrounding copy.
        await activate(en.tab, buttonsIn(en.tab)[enIndex], 'en archive dialog again')
        await activate(zh.tab, buttonsIn(zh.tab)[enIndex], 'zh archive dialog again')
        en.tab.answer(TBUI.route.archive, () => refused(TBUI.code.deleting))
        zh.tab.answer(TBUI.route.archive, () => refused(TBUI.code.deleting))
        const enConfirmIndex = buttonsIn(en.tab, dialogs(en.tab)[0]).indexOf(confirmArchiveIn(en.tab, dialogs(en.tab)[0]))
        assert.ok(enConfirmIndex >= 0, label + ': en dialog confirm')
        await activate(en.tab, buttonsIn(en.tab, dialogs(en.tab)[0])[enConfirmIndex], 'en confirm refused')
        await activate(zh.tab, buttonsIn(zh.tab, dialogs(zh.tab)[0])[enConfirmIndex], 'zh confirm refused')
        const zhFailure = visibleText(zh.tab)
        assert.ok(zhFailure.includes(TBUI.code.deleting), label + ': zh failure keeps lowercase code: ' + show(zhFailure.slice(0, 500)))
        assert.ok(!zhFailure.includes(TBUI.code.deleting.toUpperCase()), label + ': zh failure does not uppercase code')
        const zhStatus = [zhFailure, ...visibleIn(zh.tab).map((n) => norm(textOf(n)))].filter((t) => t.includes(TBUI.code.deleting))
        assert.ok(zhStatus.some((t) => HAN.test(t)), label + ': zh failure line has Chinese copy: ' + show(zhStatus.slice(0, 6)))
        const enRetry = failureRetry(en.tab)
        assert.ok(enRetry, label + ': en Retry action')
        const retryIndex = buttonsIn(en.tab).indexOf(enRetry)
        const zhRetry = buttonsIn(zh.tab)[retryIndex]
        assert.ok(zhRetry && HAN.test(accessibleName(zh.tab, zhRetry)), label + ': zh Retry action is Chinese: ' + show(zhRetry ? accessibleName(zh.tab, zhRetry) : null))
      }
      if (label === 'archived') {
        const zhInput = unarchiveInput(zh.tab)
        const enInput = unarchiveInput(en.tab)
        assert.ok(zhInput && enInput, label + ': instruction inputs')
        const zhDesc = descriptorsOf(zh.tab, zhInput).join(' ')
        const enDesc = descriptorsOf(en.tab, enInput).join(' ')
        assert.notEqual(zhDesc, enDesc, label + ': instruction input copy localized')
        assert.match(zhDesc, HAN, label + ': instruction input copy Chinese: ' + show(zhDesc))
        const enPaths = nodePaths(en.tab), zhPaths = nodePaths(zh.tab)
        const banner = visibleIn(en.tab).filter((n) => { const t = norm(textOf(n)); return t.length >= 25 && /archiv/i.test(t) && !/^Archived$/.test(t) })
        assert.ok(banner.length > 0, label + ': en archived banner/explanatory copy present')
        const path = enPaths.pathOf.get(banner[banner.length - 1])
        assertZhCopy(banner[banner.length - 1], zhPaths.byPath.get(path), label + ' banner copy')
      }
      if (label === 'legacy') {
        const enStart = findControls(en.tab, PATTERN.startWithBrief).find((n) => n.tag === 'button')
        const idx = buttonsIn(en.tab).indexOf(enStart)
        const zhStart = buttonsIn(zh.tab)[idx]
        assert.ok(zhStart, label + ': zh Start with brief at same position')
        await activate(en.tab, enStart, 'en Start with brief')
        await activate(zh.tab, zhStart, 'zh Start with brief')
        const enFields = formFields(en.tab)
        const zhFields = formFields(zh.tab)
        assert.equal(zhFields.length, enFields.length, label + ': same brief field count')
        assert.ok(zhFields.length >= 3, label + ': three brief fields')
        for (let i = 0; i < enFields.length; i++) {
          const enDesc = descriptorsOf(en.tab, enFields[i]).join(' ')
          const zhDesc = descriptorsOf(zh.tab, zhFields[i]).join(' ')
          assert.notEqual(zhDesc, enDesc, label + ': brief field ' + i + ' copy localized')
          assert.match(zhDesc, HAN, label + ': brief field ' + i + ' copy Chinese: ' + show(zhDesc))
        }
      }
    })
  }
}

registerTbuiCopy()
