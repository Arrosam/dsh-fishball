/**
 * Main-session appearance (lead’s requirement list 2026-12-21; approved design
 * docs/design/main-session-appearance/README.md): the General tab’s “Main session appearance” card, which replaced
 * the Sidebar logo card. Core’s real client.js in the scripted DSH page (./page.mjs), with fishball-ui’s page
 * stream client service stubbed (its strip frame’s mainIcon is the drawing candidate).
 *
 * Requirements covered: the stored appearance {icon, color} and its decision table into the card’s initial draft
 * (preset / custom hex / drawing with and without a candidate / legacy brandStyle and drawing colour); the drawing
 * row only while a valid candidate exists; two native radio groups and the hex field; Save / Discard state; the
 * custom hex rule and its boundaries (the preview keeps the last valid colour); one mutate on Save; a failure keeps
 * the draft and asks to retry; Discard restores a saved custom hex; a redraw never changes a saved choice; nothing
 * is written for the drawing; an untouched draft follows external changes, a touched one is kept; leaving a dirty
 * General tab asks no question and drops the draft (owner’s decision 2026-12-21); the stacking container query. Defect fixes D1/D2 (lead, 2026-12-21): a new
 * drawing under an unsaved Session drawing draft, or a saved value changed elsewhere under any unsaved draft, shows the
 * stale notice and keeps the draft (the preview draws the new drawing); a clean draft (its values equal the saved ones,
 * however it got there) follows both silently; a later edit shows the ordinary dirty status, never a stale notice left
 * from earlier. Save lock (lead, 2026-12-22): while a Save's write is in flight the editing controls stay disabled; a new
 * drawing arriving meanwhile (which marks a Session drawing draft stale) does not release them, only the write's end does.
 *
 * Techniques: DT (stored appearance × legacy brandStyle × candidate → initial draft), EP / BVA (hex texts:
 * accepted and refused partitions, lengths 2 3 4 5 6 7 8, case, spaces, non-hex), ST (clean → dirty → saved /
 * discarded / failed → retried; candidate arrives / changes / leaves; external value changes; clean → dirty → clean
 * again → external change; dirty → stale → clean → dirty), UC (choose → preview → Save), DT (D1: draft icon × clean or
 * dirty × source event → stale notice or not), ST (save lock: pending Save → repaint → write completes).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { deferred, findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { APPEARANCE as A, CARD, CORE, DRAWING, FIXTURE, MARK, PATH, TAB, WORD } from './constants.mjs'
import { set, settingsPage, show } from './page.mjs'

const M = A.mark
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const isPreset = (color) => Object.hasOwn(A.colors, color)
/** The lowercase 6-digit form of a preset key or a valid hex text. */
const accentOf = (color) => {
  const digits = (isPreset(color) ? A.colors[color] : color).slice(1).toLowerCase()
  return '#' + (digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits)
}
/** The radio a colour token checks: its preset key, or Custom for a hex text. */
const radioOf = (color) => (isPreset(color) ? color : A.custom)
const summaryOf = (icon, color) => A.iconLabel[icon] + A.separator + (isPreset(color) ? A.colorLabel[color] : color)
/** What the card shows for a draft {icon, color} (color: a preset key or the hex text). */
const looks = (icon, color) => ({
  icon, color: radioOf(color), hex: isPreset(color) ? null : color, accent: accentOf(color), previewIcon: icon, summary: summaryOf(icon, color),
})
const stored = (icon, color) => ({ [A.setting]: { ...(icon === undefined ? {} : { icon }), ...(color === undefined ? {} : { color }) } })
const write = (icon, color) => ({ ns: CORE.namespace, ops: [set(PATH.appearance, { icon, color })] })
/** Text as compared: check marks dropped, white space collapsed. */
const normal = (text) => String(text ?? '').replace(/[✓✔]/g, '').replace(/\s+/g, ' ').trim()
const PUNCTUATION = /^[\p{P}\p{S}\s]+$/u

/**
 * fishball-ui’s page stream client service as the card meets it: subscribe(topic, {frame, health}) → unsubscribe.
 * The latest strip frame is replayed to a new subscriber (after a microtask, as a stream delivers); push() sends a
 * new one to every live subscriber.
 */
function stripStream(candidate) {
  const live = new Set()
  let latest = candidate === undefined ? undefined : { [A.stream.field]: candidate }
  const service = {
    subscribe(topic, handlers) {
      if (topic !== A.stream.topic) return () => {}
      const entry = { handlers }
      live.add(entry)
      if (latest !== undefined) queueMicrotask(() => { if (live.has(entry)) entry.handlers.frame?.(latest) })
      return () => { live.delete(entry) }
    },
  }
  return { service, live, push(next) { latest = { [A.stream.field]: next }; for (const entry of [...live]) entry.handlers.frame?.(latest) } }
}

/** A loaded settings page on General (the first tab) with the appearance card and its finders. */
export async function openAppearance(t, { core = {}, candidate, stream = true } = {}) {
  const strip = stripStream(candidate)
  const page = await settingsPage(t, { core, services: stream ? { [A.stream.service]: strip.service } : {} })
  await page.settled()
  return cardOf(page, strip)
}

function cardOf(page, strip) {
  const card = () => page.card(CARD.appearance)
  const ancestors = (node) => {
    const parents = new Map()
    for (const { node: n, parent } of walk(page.all())) parents.set(n, parent)
    const out = []
    for (let at = parents.get(node); at; at = parents.get(at)) out.push(at)
    return out
  }
  const hidden = (n) => n.props.hidden === true || n.props.hidden === '' || n.props.hidden === 'hidden'
  const visible = (node) => Boolean(node) && page.shown(node) && ![node, ...ancestors(node)].some(hidden)
  const marked = (mark, nodes = [card()]) => findAll(nodes, (n) => n.props[mark] !== undefined && n.props[mark] !== false).filter(visible)
  const first = (mark, nodes) => marked(mark, nodes)[0]
  /** Preview parts are decoration (they may be hidden from assistive technology): found whether aria-hidden or not. */
  const part = (mark) => findAll([first(M.preview)].filter(Boolean), (n) => n.props[mark] !== undefined && n.props[mark] !== false)
  const radios = (mark) => marked(mark).filter((n) => n.tag === 'input')
  const radio = (mark, key) => radios(mark).find((n) => n.props[mark] === key)
  const checked = (mark) => radios(mark).filter((n) => n.props.checked === true).map((n) => n.props[mark])
  const hex = () => marked(M.hex).find((n) => n.tag === 'input')
  const enabled = (node) => Boolean(node) && node.props.disabled !== true && node.props['aria-disabled'] !== true && node.props['aria-disabled'] !== 'true'
  /** A browser click on a radio: click, then change (only when it was not checked already). */
  const pick = async (node) => {
    if (!node) throw new Error('no such radio')
    const target = { ...node.props, type: 'radio', checked: true, value: node.props.value }
    const event = { target, currentTarget: target, preventDefault() {}, stopPropagation() {} }
    const was = node.props.checked === true
    node.props.onClick?.(event)
    if (!was) node.props.onChange?.(event)
    await page.settled()
  }
  /** An input’s accessible label: aria-label, aria-labelledby, label[for], or the wrapping label. */
  const labelOf = (input) => {
    const p = input.props
    if (typeof p['aria-label'] === 'string') return normal(p['aria-label'])
    if (p['aria-labelledby']) return normal(String(p['aria-labelledby']).split(' ').map((id) => findAll(page.all(), (n) => n.props.id === id).map(textOf).join(' ')).join(' '))
    if (p.id !== undefined) {
      const label = findAll(page.all(), (n) => n.tag === 'label' && n.props.htmlFor === p.id)[0]
      if (label) return normal(textOf(label))
    }
    const wrapping = ancestors(input).find((n) => n.tag === 'label')
    return wrapping ? normal(textOf(wrapping)) : null
  }
  const handle = {
    page, strip, card, marked, first, part, radios, radio, checked, hex, enabled, pick, labelOf, ancestors,
    pickIcon: (key) => pick(radio(M.icon, key)),
    pickColor: (key) => pick(radio(M.color, key)),
    async typeHex(text) { await page.type(hex(), text) },
    error: () => first(M.hexError),
    preview: () => first(M.preview),
    summary: () => normal(textOf(first(M.summary))),
    status: () => normal(textOf(first(M.status))),
    /** The status line as [its data-fishball-appearance-status value, its text]. */
    statusLine: () => [first(M.status)?.props[M.status], handle.status()],
    save: () => first(M.save),
    discard: () => first(M.discard),
    async press(mark) { await page.press(first(mark)) },
    /** The card’s observable draft, in the shape looks() answers. */
    state() {
      const preview = handle.preview()
      return {
        icon: checked(M.icon)[0] ?? null, color: checked(M.color)[0] ?? null, hex: hex()?.props.value ?? null,
        accent: preview?.props[M.previewAccent] ?? null, previewIcon: preview?.props[M.previewIcon] ?? null, summary: handle.summary(),
      }
    },
    buttons: () => ({ save: enabled(handle.save()), discard: enabled(handle.discard()) }),
    drawingRow: () => radio(M.icon, A.drawing) !== undefined,
    writes: () => page.writes(),
    /** The stored appearance, copied out of the page's realm (a written value is the page's own object). */
    stored: () => JSON.parse(JSON.stringify(page.coreValue()?.[A.setting] ?? null)),
    /** The tab-change question DSH’s kit asks, or undefined. */
    dialog: () => page.find((n) => n.props.role === 'dialog', page.all())[0],
    /** Whether the main preview row draws a glyph with the drawing’s viewBox. */
    drawsInMain: (drawing) => findAll(part(M.previewMain), (n) => n.tag === 'svg' && n.props.viewBox === drawing.drawnIcon.viewBox.join(' ')
      && findAll(n.children, (shape) => shape.tag === drawing.drawnIcon.shapes[0].tag && shape.props.r === drawing.drawnIcon.shapes[0].attrs.r).length > 0).length > 0,
    async push(next) { strip.push(next); await page.settled() },
    async serve(core) { page.world.serve(CORE.namespace, core, { revision: FIXTURE.revision + 1 }); await page.settled() },
  }
  return handle
}

const CLEAN = Object.freeze({ save: false, discard: false })
const DIRTY = Object.freeze({ save: true, discard: true })
const INVALID_DRAFT = Object.freeze({ save: false, discard: true })
/** The card shows `expected` (looks()), with both buttons as given (clean by default). */
function assertShows(c, expected, buttons = CLEAN, why = '') {
  assert.deepEqual(c.state(), expected, why + ' draft')
  assert.deepEqual(c.buttons(), buttons, why + ' [Save, Discard] enabled')
}
const invalid = (input) => String(input.props['aria-invalid']) === 'true'

/** A host node and its subtree without handlers, refs or host objects, to compare what is drawn. */
const print = (node) => JSON.stringify(node, (key, value) => {
  if (typeof value === 'function' || key === 'ref' || key === 'key') return undefined
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return undefined
  return value
})
const styleText = (node) => {
  const style = node.props.style
  if (!style) return ''
  return (typeof style === 'string' ? style : Object.entries(style).map(([k, v]) => k + ':' + v).join(';')).toLowerCase()
}

// The decision table: stored × legacy × candidate → the initial draft and the drawing row.
const LEGACY = A.legacyDeepseek
const INITIAL = Object.freeze([
  ['nothing stored, no candidate', {}, undefined, looks('fishball', 'magenta'), false],
  ['nothing stored, a coloured candidate', {}, DRAWING.mint, looks(A.drawing, 'mint'), true],
  ['nothing stored, a colourless candidate', {}, DRAWING.plain, looks(A.drawing, 'magenta'), true],
  ['nothing stored, the strip says no drawing (null)', {}, null, looks('fishball', 'magenta'), false],
  ['nothing stored, a candidate drawnIconOf drops', {}, DRAWING.invalid, looks('fishball', 'magenta'), false],
  ['legacy brandStyle fishball', { brandStyle: 'fishball' }, undefined, looks('fishball', 'magenta'), false],
  ['legacy DeepSeek, no candidate', { brandStyle: LEGACY.brandStyle }, undefined, looks('fishball', LEGACY.hex), false],
  ['legacy DeepSeek, a coloured candidate', { brandStyle: LEGACY.brandStyle }, DRAWING.blue, looks(A.drawing, 'blue'), true],
  ['legacy DeepSeek, a colourless candidate', { brandStyle: LEGACY.brandStyle }, DRAWING.plain, looks(A.drawing, LEGACY.hex), true],
  ['stored presets', stored('rocket', 'violet'), undefined, looks('rocket', 'violet'), false],
  ['stored presets with a candidate', stored('rocket', 'violet'), DRAWING.mint, looks('rocket', 'violet'), true],
  ['stored presets over legacy DeepSeek', { brandStyle: LEGACY.brandStyle, ...stored('chat', 'slate') }, DRAWING.blue, looks('chat', 'slate'), true],
  ['stored drawing with a candidate', stored(A.drawing, 'leaf'), DRAWING.mint, looks(A.drawing, 'leaf'), true],
  ['stored drawing without a candidate', stored(A.drawing, 'leaf'), undefined, looks('fishball', 'leaf'), false],
  ['stored custom 6-digit hex', stored('flask', '#0891B2'), undefined, looks('flask', '#0891B2'), false],
  ['stored custom 3-digit mixed-case hex', stored('book', '#0aF'), undefined, looks('book', '#0aF'), false],
  ['stored invalid icon and colour, no candidate', stored('whale', '#0891B2FF'), undefined, looks('fishball', 'magenta'), false],
  ['stored invalid icon and colour, a coloured candidate', stored(7, 'red'), DRAWING.blue, looks(A.drawing, 'blue'), true],
  ['stored icon only, legacy DeepSeek', { brandStyle: LEGACY.brandStyle, ...stored('wrench') }, undefined, looks('wrench', LEGACY.hex), false],
  ['stored colour only, a candidate', stored(undefined, 'coral'), DRAWING.mint, looks(A.drawing, 'coral'), true],
  ['stored hex with a leading space', stored('flag', ' #0af'), undefined, looks('flag', 'magenta'), false],
  ['stored appearance not an object', { [A.setting]: 'rocket' }, undefined, looks('fishball', 'magenta'), false],
  ['stored appearance null', { [A.setting]: null }, DRAWING.mint, looks(A.drawing, 'mint'), true],
])
const ACCEPTED_HEX = Object.freeze(['#0af', '#0AF', '#0891B2', '#0891b2'])
const REFUSED_HEX = Object.freeze([
  ['empty', ''], ['leading space', ' #0af'], ['trailing space', '#0af '], ['no #', '0af'], ['2 digits', '#0a'], ['4 digits', '#0aff'],
  ['5 digits', '#0afff'], ['7 digits', '#0891B2F'], ['8 digits (alpha)', '#0891B2FF'], ['non-hex', '#ggg'],
])

export function registerAppearanceCases() {
  registerShapeCases()
  registerInitialCases()
  registerChoiceCases()
  registerHexCases()
  registerSaveFailureCases()
  registerSaveLockCases()
  registerCandidateCases()
  registerExternalCases()
  registerStaleCases()
  registerCleanAgainCases()
  registerLeaveCases()
}

function registerShapeCases() {
  caseTest('APPEAR-CARD-EP-01', 'replaces Sidebar logo', 'General shows the Main session appearance card (a section with its marks and title); no Sidebar logo card, no Fishball/DeepSeek segmented control and no whale on the page', async (t) => {
    const c = await openAppearance(t)
    const card = c.card()
    assert.equal(card.tag, 'section')
    assert.notEqual(card.props[M.card], undefined)
    assert.ok(textOf(card).includes(A.title), 'no title')
    assert.deepEqual(c.page.cards(CARD.logo), [])
    const brandControl = c.page.find((n) => n.props[MARK.primitive] === MARK.segmented && Array.isArray(n.props.options) && n.props.options.some((o) => o.label === WORD.brand.deepseek), c.page.all())
    assert.deepEqual(brandControl, [])
    assert.deepEqual(c.page.find((n) => n.props[MARK.primitive] === A.whale, c.page.all()), [])
    // The preview's wordmark tag reads “Deepseek Harness” (the product name); no control names the DeepSeek theme.
    const controls = findAll([card], (n) => n.tag === 'input' || n.tag === 'label' || n.tag === 'button')
    assert.ok(!controls.some((n) => textOf(n).toLowerCase().includes(WORD.brand.deepseek.toLowerCase())), 'a control names DeepSeek')
  })

  caseTest('APPEAR-CARD-EP-02', 'two native radio groups', 'icons: 8 native radios in preset order sharing one name in fieldset[icons] (legend Icon); colours: 9 (Custom last) sharing another name in fieldset[colors] (legend Theme color); each labelled; one checked each; Tab and arrows left to the browser', async (t) => {
    const c = await openAppearance(t)
    const groups = [
      [M.icons, M.icon, A.legend.icons, A.icons, A.iconLabel],
      [M.colors, M.color, A.legend.colors, [...Object.keys(A.colors), A.custom], A.colorLabel],
    ]
    const names = []
    for (const [fieldsetMark, mark, legend, keys, labels] of groups) {
      const fieldset = c.first(fieldsetMark)
      assert.equal(fieldset?.tag, 'fieldset', fieldsetMark)
      assert.equal(normal(textOf(findAll([fieldset], (n) => n.tag === 'legend')[0] ?? '')), legend)
      const inputs = findAll([fieldset], (n) => n.tag === 'input' && n.props[mark] !== undefined)
      assert.deepEqual(inputs.map((n) => n.props[mark]), keys)
      assert.ok(inputs.every((n) => n.props.type === 'radio' && n.props.role === undefined), mark + ': native radios')
      const groupNames = [...new Set(inputs.map((n) => n.props.name))]
      assert.equal(groupNames.length, 1, mark + ': one name')
      assert.ok(typeof groupNames[0] === 'string' && groupNames[0] !== '', mark + ': a name')
      names.push(groupNames[0])
      assert.deepEqual(inputs.map((n) => c.labelOf(n)), keys.map((k) => labels[k]))
      assert.ok(inputs.every((n) => n.props.tabIndex === undefined && n.props.onKeyDown === undefined), mark + ': the browser owns Tab and arrows')
      assert.equal(inputs.filter((n) => n.props.checked === true).length, 1, mark + ': one checked')
    }
    assert.notEqual(names[0], names[1], 'the two groups share a name')
    assert.deepEqual(findAll([c.card()], (n) => Number(n.props.tabIndex) > 0), [], 'a positive tabindex reorders Tab')
  })

  caseTest('APPEAR-CARD-EP-03', 'no small print', 'no purpose or subtitle line: before the first group the card shows only its title; inside the two groups only the legends, the option labels and the Hex color label (no helper text under options)', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', '#0891B2'), candidate: DRAWING.mint })
    const skip = (n) => n.tag === 'style' || [M.preview, M.status, M.hexError].some((mark) => n.props[mark] !== undefined)
    const strings = []
    const collect = (node, group) => {
      if (typeof node === 'string') { if (normal(node) !== '') strings.push({ text: normal(node), group }); return }
      if (skip(node)) return
      const inGroup = group || node.tag === 'fieldset'
      for (const child of node.children ?? []) collect(child, inGroup)
    }
    collect(c.card(), false)
    const firstGroup = strings.findIndex((s) => s.group)
    assert.ok(firstGroup > 0, 'no group or no title')
    // The kit's own ✓ Saved tag may sit in the card head; it is a status, not a purpose line.
    assert.deepEqual(strings.slice(0, firstGroup).map((s) => s.text).filter((text) => text !== normal(WORD.saved)), [A.title])
    const allowed = new Set([A.legend.icons, A.legend.colors, A.hexLabel, ...Object.values(A.iconLabel), ...Object.values(A.colorLabel)])
    const extra = strings.filter((s) => s.group && !allowed.has(s.text) && !PUNCTUATION.test(s.text) && !HEX.test(s.text)).map((s) => s.text)
    assert.deepEqual(extra, [])
  })

  caseTest('APPEAR-LAYOUT-EP-01', 'stacks at 665px', 'the page styles carry a container query at ' + A.stackPx + 'px (pickers and preview stack at and below it)', async (t) => {
    const c = await openAppearance(t)
    const sheets = [...c.page.world.page.styleTexts(), ...findAll(c.page.all(), (n) => n.tag === 'style').map(textOf)].join(' ')
    assert.match(sheets, new RegExp('@container[^{]*[^0-9]' + A.stackPx + 'px'))
  })
}

function registerInitialCases() {
  for (const [part, core, candidate, expected, drawingRow] of INITIAL) {
    caseTest('APPEAR-INIT-DT-01', part, 'core ' + show(core) + ', candidate ' + (candidate === undefined ? 'none' : show(candidate?.iconColor ?? candidate)) + ' → ' + show(expected) + ', drawing row ' + drawingRow + '; Save and Discard disabled; nothing written', async (t) => {
      const c = await openAppearance(t, { core, candidate })
      assertShows(c, expected)
      assert.equal(c.drawingRow(), drawingRow)
      if (drawingRow) assert.equal(c.labelOf(c.radio(M.icon, A.drawing)), A.iconLabel.drawing)
      assert.equal(c.error(), undefined)
      assert.deepEqual(c.writes(), [])
    })
  }
  caseTest('APPEAR-INIT-EP-01', 'no page stream', 'without fishball-ui’s page stream service there is no candidate: a stored drawing shows Fishball, no drawing row', async (t) => {
    const c = await openAppearance(t, { core: stored(A.drawing, 'mint'), stream: false })
    assertShows(c, looks('fishball', 'mint'))
    assert.equal(c.drawingRow(), false)
  })
}

function registerChoiceCases() {
  caseTest('APPEAR-ST-01', 'choose → Save', 'Rocket then Violet update the preview and summary at once, nothing written; Save writes {icon: rocket, color: violet} in one mutate; then clean with a saved status', async (t) => {
    const c = await openAppearance(t)
    await c.pickIcon('rocket')
    assertShows(c, looks('rocket', 'magenta'), DIRTY, 'after Rocket:')
    await c.pickColor('violet')
    assertShows(c, looks('rocket', 'violet'), DIRTY, 'after Violet:')
    assert.deepEqual(c.writes(), [])
    await c.press(M.save)
    assert.deepEqual(c.writes(), [write('rocket', 'violet')])
    assert.deepEqual(c.stored(), { icon: 'rocket', color: 'violet' })
    assertShows(c, looks('rocket', 'violet'), CLEAN, 'after Save:')
    assert.match(c.status(), A.status.saved)
  })
  caseTest('APPEAR-ST-02', 'back to saved', 'choosing another icon and colour, then the saved ones again, leaves the card clean', async (t) => {
    const c = await openAppearance(t, { core: stored('book', 'leaf') })
    await c.pickIcon('flag')
    await c.pickColor('coral')
    assert.deepEqual(c.buttons(), DIRTY)
    await c.pickIcon('book')
    assert.deepEqual(c.buttons(), DIRTY, 'the colour still differs')
    await c.pickColor('leaf')
    assertShows(c, looks('book', 'leaf'))
    assert.deepEqual(c.writes(), [])
  })
  caseTest('APPEAR-ST-03', 'Discard', 'Discard after changing both restores the saved icon and colour; clean; nothing written', async (t) => {
    const c = await openAppearance(t, { core: stored('chat', 'slate') })
    await c.pickIcon('wrench')
    await c.pickColor('amber')
    await c.press(M.discard)
    assertShows(c, looks('chat', 'slate'))
    assert.deepEqual(c.writes(), [])
  })
  caseTest('APPEAR-DT-01', 'independent groups', 'choosing a colour never changes the icon and choosing an icon never changes the colour (the drawing included)', async (t) => {
    const c = await openAppearance(t, { core: stored(A.drawing, 'leaf'), candidate: DRAWING.mint })
    await c.pickColor('blue')
    assert.deepEqual([c.state().icon, c.state().color], [A.drawing, 'blue'])
    await c.pickIcon('folder')
    assert.deepEqual([c.state().icon, c.state().color], ['folder', 'blue'])
    await c.pickIcon(A.drawing)
    assertShows(c, looks(A.drawing, 'blue'), DIRTY)
    await c.press(M.save)
    assert.deepEqual(c.writes(), [write(A.drawing, 'blue')])
  })
  caseTest('APPEAR-UC-01', 'choose the drawing', 'with a candidate and a preset saved, choosing Session drawing draws the candidate in the preview main row and Save writes icon drawing', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'mint'), candidate: DRAWING.mint })
    assert.equal(c.drawsInMain(DRAWING.mint), false, 'the main row draws the candidate before it is chosen')
    await c.pickIcon(A.drawing)
    assertShows(c, looks(A.drawing, 'mint'), DIRTY)
    assert.ok(c.drawsInMain(DRAWING.mint), 'the main row does not draw the candidate')
    await c.press(M.save)
    assert.deepEqual(c.writes(), [write(A.drawing, 'mint')])
  })
  caseTest('APPEAR-PREV-ST-01', 'preview parts', 'the preview holds the brand tile, the FISHBALL wordmark and its tag, the main row and other Project rows; a new draft changes the tile and the main row, never the other rows; the tag shadow reads the accent', async (t) => {
    const c = await openAppearance(t, { core: stored('fishball', 'magenta'), candidate: DRAWING.mint })
    const preview = () => c.preview()
    for (const mark of [M.previewMark, M.previewTag, M.previewMain]) assert.equal(c.part(mark).length, 1, mark)
    assert.ok(c.part(M.previewRow).length >= 1, 'no other Project row')
    assert.ok(textOf(preview()).toUpperCase().includes('FISHBALL'), 'no wordmark')
    const snap = () => ({ mark: print(c.part(M.previewMark)[0]), main: print(c.part(M.previewMain)[0]), rows: c.part(M.previewRow).map(print) })
    const tagReads = (accent) => [c.part(M.previewTag)[0], ...c.ancestors(c.part(M.previewTag)[0])].some((n) => styleText(n).includes(accent))
    const before = snap()
    assert.ok(tagReads(accentOf('magenta')), 'the tag shadow does not read magenta')
    await c.pickIcon('rocket')
    await c.pickColor('violet')
    const after = snap()
    assert.notEqual(after.mark, before.mark, 'the brand tile did not follow')
    assert.notEqual(after.main, before.main, 'the main row did not follow')
    assert.deepEqual(after.rows, before.rows, 'another Project row changed')
    assert.ok(tagReads(accentOf('violet')), 'the tag shadow does not read violet')
  })
}

function registerHexCases() {
  caseTest('APPEAR-HEX-ST-01', 'Custom opens the field', 'Custom shows the Hex color field after the colour radios, pre-filled with the previous colour’s hex; the preview keeps that colour; a preset hides it again', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'coral') })
    assert.equal(c.hex(), undefined, 'a hex field before Custom')
    await c.pickColor(A.custom)
    const hex = c.hex()
    assert.ok(hex, 'no hex field')
    assert.equal(c.labelOf(hex), A.hexLabel)
    assert.equal(String(hex.props.value).toLowerCase(), A.colors.coral.toLowerCase())
    assert.equal(c.state().color, A.custom)
    assert.equal(c.state().accent, accentOf('coral'))
    const order = [...walk([c.card()])].map((e) => e.node)
    assert.ok(order.indexOf(hex) > Math.max(...c.radios(M.color).map((n) => order.indexOf(n))), 'the hex field comes before a colour radio in Tab order')
    assert.equal(c.error(), undefined)
    await c.pickColor('mint')
    assert.equal(c.hex(), undefined, 'the hex field stayed')
  })
  caseTest('APPEAR-HEX-ST-02', 'default Custom prefill', 'with nothing stored and no candidate, Custom pre-fills Magenta’s hex and the preview stays Magenta', async (t) => {
    const c = await openAppearance(t)
    await c.pickColor(A.custom)
    assert.equal(String(c.hex().props.value).toLowerCase(), A.colors.magenta.toLowerCase())
    assert.equal(c.state().accent, accentOf('magenta'))
  })
  for (const text of ACCEPTED_HEX) {
    caseTest('APPEAR-HEX-BVA-01', text, show(text) + ' is accepted: no error, the preview and summary take it (accent ' + accentOf(text) + '), Save writes the exact text', async (t) => {
      const c = await openAppearance(t, { core: stored('rocket', 'magenta') })
      await c.pickColor(A.custom)
      await c.typeHex(text)
      assertShows(c, looks('rocket', text), DIRTY)
      assert.equal(c.error(), undefined)
      assert.equal(invalid(c.hex()), false)
      await c.press(M.save)
      assert.deepEqual(c.writes(), [write('rocket', text)])
      assertShows(c, looks('rocket', text))
    })
  }
  for (const [part, text] of REFUSED_HEX) {
    caseTest('APPEAR-HEX-BVA-02', part, show(text) + ' after the valid #0af: aria-invalid and an error beside the field; the preview and summary keep #0af; Save disabled, Discard enabled; nothing written', async (t) => {
      const c = await openAppearance(t, { core: stored('rocket', 'magenta') })
      await c.pickColor(A.custom)
      await c.typeHex('#0af')
      await c.typeHex(text)
      assert.equal(invalid(c.hex()), true)
      assert.ok(c.error(), 'no error element')
      assert.notEqual(normal(textOf(c.error())), '', 'an empty error')
      assertShows(c, { ...looks('rocket', '#0af'), hex: text }, INVALID_DRAFT)
      await c.press(M.save)
      assert.deepEqual(c.writes(), [])
    })
  }
  caseTest('APPEAR-HEX-ST-03', 'invalid first', 'an invalid text right after Custom keeps the previous colour (Violet) in preview and summary', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'violet') })
    await c.pickColor(A.custom)
    const prefill = c.hex().props.value
    await c.typeHex('#12')
    assert.equal(c.state().accent, accentOf('violet'))
    assert.equal(c.summary().toLowerCase(), summaryOf('rocket', prefill).toLowerCase())
    assert.deepEqual(c.buttons(), INVALID_DRAFT)
  })
  caseTest('APPEAR-HEX-ST-04', 'correct it', 'invalid → corrected: the error and aria-invalid go, the preview takes the new colour, Save enabled', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'magenta') })
    await c.pickColor(A.custom)
    await c.typeHex('#0891B')
    await c.typeHex('#0891B2')
    assert.equal(c.error(), undefined)
    assert.equal(invalid(c.hex()), false)
    assertShows(c, looks('rocket', '#0891B2'), DIRTY)
  })
  caseTest('APPEAR-HEX-ST-05', 'invalid → preset', 'with an invalid hex, choosing Leaf hides the field and its error; the draft is Leaf and can be saved', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'magenta') })
    await c.pickColor(A.custom)
    await c.typeHex('#ggg')
    await c.pickColor('leaf')
    assert.equal(c.hex(), undefined)
    assert.equal(c.error(), undefined)
    assertShows(c, looks('rocket', 'leaf'), DIRTY)
    await c.press(M.save)
    assert.deepEqual(c.writes(), [write('rocket', 'leaf')])
  })
  caseTest('APPEAR-HEX-DT-01', 'dirty by text', 'with #0891B2 saved: #0891b2 (only the case differs) is dirty; back to #0891B2 is clean', async (t) => {
    const c = await openAppearance(t, { core: stored('flask', '#0891B2') })
    await c.typeHex('#0891b2')
    assertShows(c, looks('flask', '#0891b2'), DIRTY)
    await c.typeHex('#0891B2')
    assertShows(c, looks('flask', '#0891B2'))
  })
  caseTest('APPEAR-HEX-ST-06', 'Discard a saved custom', 'with Flask · #0891B2 saved: #123, then Leaf and Rocket; Discard restores Custom #0891B2 and Flask; clean; nothing written', async (t) => {
    const c = await openAppearance(t, { core: stored('flask', '#0891B2') })
    await c.typeHex('#123')
    assertShows(c, looks('flask', '#123'), DIRTY)
    await c.pickColor('leaf')
    await c.pickIcon('rocket')
    await c.press(M.discard)
    assertShows(c, looks('flask', '#0891B2'))
    assert.equal(c.error(), undefined)
    assert.deepEqual(c.writes(), [])
  })
  caseTest('APPEAR-HEX-ST-07', 'Discard an invalid hex', 'an invalid hex over a saved custom: Discard restores the saved text without an error', async (t) => {
    const c = await openAppearance(t, { core: stored('flask', '#0af') })
    await c.typeHex('#0a')
    await c.press(M.discard)
    assertShows(c, looks('flask', '#0af'))
    assert.equal(c.error(), undefined)
    assert.equal(invalid(c.hex()), false)
  })
}

function registerSaveFailureCases() {
  for (const [part, answer] of [['refused (false)', false], ['transport rejects', 'reject']]) {
    caseTest('APPEAR-SAVE-ST-01', part, 'a Save DSH ' + part + ': one mutate tried, the draft kept, the status asks to retry, the stored value untouched; a retry once DSH accepts writes the same op and is clean', async (t) => {
      const c = await openAppearance(t, { core: stored('book', 'leaf') })
      await c.pickIcon('rocket')
      await c.pickColor('violet')
      c.page.world.mutateAnswer = answer
      await c.press(M.save)
      assert.deepEqual(c.writes(), [write('rocket', 'violet')])
      assert.deepEqual(c.stored(), { icon: 'book', color: 'leaf' })
      assertShows(c, looks('rocket', 'violet'), DIRTY)
      assert.match(c.status(), A.status.retry)
      c.page.world.mutateAnswer = true
      await c.press(M.save)
      assert.deepEqual(c.writes(), [write('rocket', 'violet'), write('rocket', 'violet')])
      assertShows(c, looks('rocket', 'violet'))
      assert.match(c.status(), A.status.saved)
    })
  }
}

/** The card's settings writes held in flight: each mutate the card starts waits until release(), then DSH answers it as usual. */
function holdWrites(c) {
  const gate = deferred()
  const face = c.page.world.forms.get(CORE.namespace).face
  const mutate = face.mutate
  const started = []
  face.mutate = async (...args) => { started.push(JSON.parse(JSON.stringify(args[0]))); await gate.promise; return mutate(...args) }
  return { started, async release() { gate.resolve(); await c.page.settled() } }
}
/** Whether a browser lets the user operate a control: neither it nor a fieldset holding it is disabled. */
const operable = (c, n) => c.enabled(n) && !c.ancestors(n).some((a) => a.tag === 'fieldset' && !c.enabled(a))
/**
 * A user's attempt at a control. A browser delivers no click, change or typing to a disabled control, but the scripted
 * stand-in's pick / type / press call its handlers regardless, so the attempt is made only when the browser would deliver it.
 */
async function attempt(c, node, act) { if (operable(c, node)) await act() }
/** Whether a browser lets the user operate each editing control, by name. */
function usable(c) {
  const controls = [
    ...c.radios(M.icon).map((n) => ['icon ' + n.props[M.icon], n]), ...c.radios(M.color).map((n) => ['color ' + n.props[M.color], n]),
    ['hex', c.hex()], ['save', c.save()], ['discard', c.discard()],
  ]
  return Object.fromEntries(controls.map(([name, n]) => [name, operable(c, n)]))
}
const every = (c, value) => Object.fromEntries(Object.keys(usable(c)).map((name) => [name, value]))

function registerSaveLockCases() {
  caseTest('APPEAR-LOCK-ST-01', 'pending Save → repaint → write completes', 'Rocket · #0891B2 saved, candidate Mint, Session drawing chosen; Save with the write held in flight: every control (icon and colour radios, the hex field, Save, Discard) disabled; a new drawing arrives (the draft goes stale): all still disabled, and choosing Flag / Coral, typing #123, Discard and Save change nothing and start no second write; the write completes: one write, the saved values, the radios and the hex field enabled, Save and Discard disabled (clean)', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', '#0891B2'), candidate: DRAWING.mint })
    await c.pickIcon(A.drawing)
    const draft = looks(A.drawing, '#0891B2')
    assertShows(c, draft, DIRTY, 'before Save:')
    assert.deepEqual(usable(c), every(c, true), 'before Save: a control disabled')
    const held = holdWrites(c)
    await c.press(M.save)
    assert.deepEqual(held.started, [write(A.drawing, '#0891B2').ops], 'Save started one write')
    assert.deepEqual(usable(c), every(c, false), 'Save in flight: a control enabled')
    await c.push(DRAWING.redraw)
    assert.deepEqual(usable(c), every(c, false), 'Save in flight, after the new drawing: a control enabled')
    await attempt(c, c.radio(M.icon, 'flag'), () => c.pickIcon('flag'))
    await attempt(c, c.radio(M.color, 'coral'), () => c.pickColor('coral'))
    await attempt(c, c.hex(), () => c.typeHex('#123'))
    await attempt(c, c.discard(), () => c.press(M.discard))
    await attempt(c, c.save(), () => c.press(M.save))
    assert.deepEqual(c.state(), draft, 'Save in flight: the draft changed')
    assert.equal(held.started.length, 1, 'Save in flight: a second write started')
    await held.release()
    assert.deepEqual(c.writes(), [write(A.drawing, '#0891B2')])
    assert.deepEqual(c.stored(), { icon: A.drawing, color: '#0891B2' })
    assertShows(c, draft, CLEAN, 'after the write:')
    assert.deepEqual(usable(c), { ...every(c, true), save: false, discard: false }, 'after the write: [controls] usable')
  })
}

function registerCandidateCases() {
  caseTest('APPEAR-DRAW-ST-01', 'preset save keeps the drawing', 'with a candidate, saving Rocket · Coral writes only the appearance (no other request, no board route) and the drawing row is still offered', async (t) => {
    const c = await openAppearance(t, { candidate: DRAWING.mint })
    await c.pickIcon('rocket')
    await c.pickColor('coral')
    await c.press(M.save)
    assert.deepEqual(c.writes(), [write('rocket', 'coral')])
    assert.deepEqual(c.page.world.fetches.filter((f) => f.method !== 'GET').map((f) => f.method + ' ' + f.path), [])
    assert.deepEqual(c.page.world.fetches.filter((f) => f.path.includes('taskboard')).map((f) => f.path), [])
    assert.equal(c.drawingRow(), true)
    assertShows(c, looks('rocket', 'coral'))
  })
  caseTest('APPEAR-DRAW-ST-02', 'redraw after a saved preset', 'with Rocket · Violet saved, a redraw (another colour) only updates the candidate: the card stays Rocket · Violet, clean', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'violet'), candidate: DRAWING.mint })
    await c.push(DRAWING.redraw)
    assertShows(c, looks('rocket', 'violet'))
    assert.equal(c.drawingRow(), true)
    assert.deepEqual(c.writes(), [])
  })
  caseTest('APPEAR-DRAW-ST-03', 'redraw after a saved drawing', 'with the drawing and Leaf saved, the main row draws the latest candidate after a redraw (amber); the accent stays Leaf; clean', async (t) => {
    const c = await openAppearance(t, { core: stored(A.drawing, 'leaf'), candidate: DRAWING.mint })
    assert.ok(c.drawsInMain(DRAWING.mint), 'the main row does not draw the candidate')
    await c.push(DRAWING.redraw)
    assertShows(c, looks(A.drawing, 'leaf'))
    assert.ok(c.drawsInMain(DRAWING.redraw), 'the main row does not draw the latest candidate')
  })
  caseTest('APPEAR-DRAW-ST-04', 'candidate arrives and leaves', 'nothing stored: a candidate arriving makes the untouched draft Session drawing · Mint with its row (clean); the strip dropping it (null) returns to Fishball · Magenta without the row', async (t) => {
    const c = await openAppearance(t)
    assert.equal(c.drawingRow(), false)
    await c.push(DRAWING.mint)
    assertShows(c, looks(A.drawing, 'mint'))
    assert.equal(c.drawingRow(), true)
    await c.push(null)
    assertShows(c, looks('fishball', 'magenta'))
    assert.equal(c.drawingRow(), false)
    assert.deepEqual(c.writes(), [])
  })
  caseTest('APPEAR-DRAW-ST-05', 'candidate under a touched draft', 'nothing stored, Rocket chosen: a candidate arriving shows the drawing row but keeps the draft on Rocket', async (t) => {
    const c = await openAppearance(t)
    await c.pickIcon('rocket')
    await c.push(DRAWING.mint)
    assert.equal(c.drawingRow(), true)
    assert.equal(c.state().icon, 'rocket')
    assert.equal(c.buttons().save, true)
    assert.deepEqual(c.writes(), [])
  })
}

function registerExternalCases() {
  caseTest('APPEAR-EXT-ST-01', 'untouched follows', 'an untouched card follows an external change of the stored appearance (clean)', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'violet') })
    await c.serve(stored('book', '#0891B2'))
    assertShows(c, looks('book', '#0891B2'))
  })
  caseTest('APPEAR-EXT-ST-02', 'touched is kept', 'after choosing Flag, an external change to Book · Coral does not replace the draft: Flag stays checked, Save enabled, nothing written', async (t) => {
    const c = await openAppearance(t, { core: stored('rocket', 'violet') })
    await c.pickIcon('flag')
    await c.serve(stored('book', 'coral'))
    assert.equal(c.state().icon, 'flag')
    assert.equal(c.buttons().save, true)
    assert.deepEqual(c.writes(), [])
  })
}

// ------------------------------------------------------------------------------- D1 / D2: the stale notice
const STALE = Object.freeze([A.stale.kind, A.stale.text])
/** Draft edits in order, each [group, value]: an icon radio, a colour radio, or a hex text (Custom checked). */
async function edit(c, steps) {
  const by = { icon: (v) => c.pickIcon(v), color: (v) => c.pickColor(v), hex: (v) => c.typeHex(v) }
  for (const [group, value] of steps) await by[group](value)
}
/** Source events: main redraws (a new revision), the strip re-delivers the same drawing, the saved value changes elsewhere. */
const SOURCE = Object.freeze({
  redraw: Object.freeze({ label: 'a new drawing (revision ' + DRAWING.redraw.iconRevision + ')', run: (c) => c.push(DRAWING.redraw), drawing: DRAWING.redraw }),
  again: Object.freeze({ label: 'the same drawing again (revision ' + DRAWING.mint.iconRevision + ')', run: (c) => c.push(DRAWING.mint), drawing: DRAWING.mint }),
  elsewhere: Object.freeze({ label: 'the saved value changed elsewhere to Book · Coral', run: (c) => c.serve(stored('book', 'coral')), drawing: DRAWING.mint }),
})
/** The status line expected after the source event: the stale notice, the line of the clean card, or the line before it. */
const OUTCOME = Object.freeze({ stale: 'stale', clean: 'clean', dirty: 'dirty' })
// D1's decision table: draft icon (Session drawing | preset) × draft (clean | dirty, by icon or colour) × source event.
const STALE_TABLE = Object.freeze([
  ['drawing chosen over a saved preset', stored('rocket', 'violet'), [['icon', A.drawing]], 'redraw', OUTCOME.stale, looks(A.drawing, 'violet')],
  ['drawing saved, its colour changed', stored(A.drawing, 'leaf'), [['color', 'blue']], 'redraw', OUTCOME.stale, looks(A.drawing, 'blue')],
  ['drawing saved, untouched', stored(A.drawing, 'leaf'), [], 'redraw', OUTCOME.clean, looks(A.drawing, 'leaf')],
  ['drawing saved, Rocket then the drawing again', stored(A.drawing, 'leaf'), [['icon', 'rocket'], ['icon', A.drawing]], 'redraw', OUTCOME.clean, looks(A.drawing, 'leaf')],
  ['a preset chosen over the saved drawing', stored(A.drawing, 'leaf'), [['icon', 'rocket']], 'redraw', OUTCOME.dirty, looks('rocket', 'leaf')],
  ['a preset chosen over a saved preset', stored('rocket', 'violet'), [['icon', 'flag']], 'redraw', OUTCOME.dirty, looks('flag', 'violet')],
  ['drawing chosen, no new revision', stored('rocket', 'violet'), [['icon', A.drawing]], 'again', OUTCOME.dirty, looks(A.drawing, 'violet')],
  ['a preset chosen, changed elsewhere', stored('rocket', 'violet'), [['icon', 'flag']], 'elsewhere', OUTCOME.stale, looks('flag', 'violet')],
  ['drawing chosen, changed elsewhere', stored('rocket', 'violet'), [['icon', A.drawing]], 'elsewhere', OUTCOME.stale, looks(A.drawing, 'violet')],
])

function registerStaleCases() {
  for (const [part, core, steps, source, outcome, draft] of STALE_TABLE) {
    const event = SOURCE[source]
    caseTest('APPEAR-STALE-DT-01', part, 'saved ' + show(core[A.setting]) + ', candidate Mint, edits ' + show(steps) + ', then ' + event.label + ' → ' + (outcome === OUTCOME.stale ? 'the stale notice (' + A.stale.kind + ': “' + A.stale.text + '”)' : 'no stale notice (the ' + outcome + ' status line)') + '; the draft stays ' + show(draft.summary) + (draft.icon === A.drawing ? ' and the preview draws the latest drawing' : '') + '; nothing written', async (t) => {
      const c = await openAppearance(t, { core, candidate: DRAWING.mint })
      const clean = c.statusLine()
      assert.notEqual(clean[0], A.stale.kind, 'a fresh card shows the stale notice')
      await edit(c, steps)
      const before = c.statusLine()
      assert.notEqual(before[0], A.stale.kind, 'the stale notice before the source changed')
      if (outcome === OUTCOME.clean) assert.deepEqual(before, clean, 'the draft equals the saved values: the clean status')
      await event.run(c)
      assertShows(c, draft, outcome === OUTCOME.clean ? CLEAN : DIRTY, 'after the event:')
      assert.deepEqual(c.statusLine(), { [OUTCOME.stale]: STALE, [OUTCOME.clean]: clean, [OUTCOME.dirty]: before }[outcome], 'the status line [kind, text]')
      assert.equal(c.drawsInMain(event.drawing), draft.icon === A.drawing, 'the preview main row draws the latest drawing only for a Session drawing draft')
      assert.deepEqual(c.writes(), [])
    })
  }
}

// D2: a draft is clean when its values equal the saved ones, however it got there.
const BACK = Object.freeze([
  ['an icon', stored('book', 'leaf'), [['icon', 'flag'], ['icon', 'book']], looks('book', 'leaf')],
  ['a colour', stored('book', 'leaf'), [['color', 'coral'], ['color', 'leaf']], looks('book', 'leaf')],
  ['both', stored('book', 'leaf'), [['icon', 'flag'], ['color', 'coral'], ['icon', 'book'], ['color', 'leaf']], looks('book', 'leaf')],
  ['a custom hex', stored('flask', '#0891B2'), [['hex', '#123'], ['hex', '#0891B2']], looks('flask', '#0891B2')],
])
// A stale notice, then back to the saved values, then another edit.
const CLEARED = Object.freeze([
  ['changed elsewhere', stored('book', 'leaf'), undefined, [['icon', 'flag']], (c) => c.serve(stored('chat', 'slate')), [['icon', 'chat'], ['color', 'slate']], looks('chat', 'slate')],
  ['a new drawing under the drawing', stored('rocket', 'violet'), DRAWING.mint, [['icon', A.drawing]], SOURCE.redraw.run, [['icon', 'rocket']], looks('rocket', 'violet')],
])

function registerCleanAgainCases() {
  for (const [part, core, steps, saved] of BACK) {
    caseTest('APPEAR-CLEAN-ST-01', part, 'saved ' + show(core[A.setting]) + ': ' + show(steps) + ' ends on the saved values → clean (Save and Discard disabled, the clean status); a change elsewhere to Chat · Slate is then followed (clean, no stale notice); a later edit shows the ordinary dirty status', async (t) => {
      const c = await openAppearance(t, { core })
      const clean = c.statusLine()
      await edit(c, steps.slice(0, 1))
      const dirty = c.statusLine()
      await edit(c, steps.slice(1, -1))
      assert.deepEqual(c.buttons(), DIRTY, 'before the last step')
      await edit(c, steps.slice(-1))
      assertShows(c, saved, CLEAN, 'back to saved:')
      assert.deepEqual(c.statusLine(), clean, 'back to saved: the clean status')
      await c.serve(stored('chat', 'slate'))
      assertShows(c, looks('chat', 'slate'), CLEAN, 'after the change elsewhere:')
      assert.deepEqual(c.statusLine(), clean, 'after the change elsewhere: the clean status, no stale notice')
      await c.pickIcon('rocket')
      assert.deepEqual(c.buttons(), DIRTY)
      assert.deepEqual(c.statusLine(), dirty, 'a later edit: the ordinary dirty status')
      assert.deepEqual(c.writes(), [])
    })
  }
  for (const [part, core, candidate, first, source, back, saved] of CLEARED) {
    caseTest('APPEAR-CLEAN-ST-02', part, 'dirty → stale notice (' + part + ') → back to the saved values ' + show(saved.summary) + ': clean with the clean status; a later edit (Wrench) shows the ordinary dirty status, not the earlier stale notice', async (t) => {
      const c = await openAppearance(t, { core, candidate })
      const clean = c.statusLine()
      await edit(c, first)
      const dirty = c.statusLine()
      assert.notEqual(dirty[0], A.stale.kind, 'an ordinary edit shows the stale notice')
      await source(c)
      assert.deepEqual(c.statusLine(), STALE, 'the stale notice')
      await edit(c, back)
      assertShows(c, saved, CLEAN, 'back to saved:')
      assert.deepEqual(c.statusLine(), clean, 'back to saved: the clean status')
      await c.pickIcon('wrench')
      assert.deepEqual(c.buttons(), DIRTY)
      assert.deepEqual(c.statusLine(), dirty, 'a later edit: the ordinary dirty status')
      assert.deepEqual(c.writes(), [])
    })
  }
}

function registerLeaveCases() {
  caseTest('APPEAR-LEAVE-ST-01', 'leave a dirty General', 'with a changed draft (icon and colour), choosing Connections asks no “Discard changes?” question and opens Connections at once; the draft is dropped: back on General the card shows the saved values, clean; nothing written', async (t) => {
    const c = await openAppearance(t, { core: stored('book', 'leaf') })
    const clean = c.statusLine()
    await c.pickIcon('rocket')
    await c.pickColor('violet')
    assertShows(c, looks('rocket', 'violet'), DIRTY, 'before leaving:')
    await c.page.selectTab(TAB.connections)
    assert.equal(c.dialog(), undefined, 'a question on leaving')
    assert.deepEqual(c.page.activeTab(), [TAB.connections])
    assert.deepEqual(c.writes(), [])
    await c.page.selectTab(TAB.general)
    assert.equal(c.dialog(), undefined, 'a question on returning')
    assertShows(c, looks('book', 'leaf'), CLEAN, 'back on General:')
    assert.deepEqual(c.statusLine(), clean, 'back on General: the clean status')
    assert.deepEqual(c.stored(), { icon: 'book', color: 'leaf' })
    assert.deepEqual(c.writes(), [])
  })
  caseTest('APPEAR-LEAVE-ST-02', 'saved leaves freely', 'after a successful Save the tab changes without a question', async (t) => {
    const c = await openAppearance(t)
    await c.pickIcon('chat')
    await c.press(M.save)
    await c.page.selectTab(TAB.connections)
    assert.equal(c.dialog(), undefined)
    assert.deepEqual(c.page.activeTab(), [TAB.connections])
  })
}