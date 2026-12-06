/**
 * fishball-mail-triage's settings card (settings redesign; "one switch" change: triage-timeout PLAN.md S10 and
 * ARCHITECTURE.md §8 with the owner's answers): one staged card in both add-on slots (order 40) and as the Configure
 * page under 'fishball-mail-triage#fishball-mail-triage', saved through the revision-checked owner route (GET/POST
 * api/fishball/mail-triage/settings, POST body = exactly the eight settings keys, refusals {ok: false, code}).
 * client.js runs unread in fishball-test-helpers/addon-card; the route is scripted here on its public contract.
 */
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { ADDON_PAGE, addonWorld, loadAddonPage } from 'fishball-test-helpers/addon-card'
import { findAll, textOf, walk } from 'fishball-test-helpers/tree-queries'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
const ROW = 'fishball-mail-triage'

export const CARD = Object.freeze({
  row: ROW,
  client: Object.freeze({ id: ROW, file: path.join(PACKAGE_DIR, 'client.js') }),
  order: 40,
  configureKeys: Object.freeze([ADDON_PAGE.rowKey(ROW, ROW)]),
  /** copy.js fb.card.mail. */
  title: 'Mail triage',
  purpose: 'Experimental, separate package: watches your inbox and wakes Fishball for important mail.',
  /** The row labels in their order, per language (kit l.fb.mail.*). */
  label: Object.freeze({
    en: Object.freeze({ enabled: 'Enabled', model: 'Triage model', timeout: 'Model timeout', mailbox: 'Mailbox', poll: 'Check every', digest: 'Digest time', zone: 'Time zone' }),
    zh: Object.freeze({ enabled: '启用', model: '分拣模型', timeout: '模型超时', mailbox: '邮箱', poll: '检查间隔', digest: '摘要时间', zone: '时区' }),
  }),
  /** Rows the design gives no (i) tip. */
  untipped: Object.freeze(['enabled', 'model', 'timeout', 'zone']),
  /** The head and Monitoring states: their words and kit tones (DSH StateDot states). */
  state: Object.freeze({ off: Object.freeze({ text: 'Off', dot: 'idle' }), running: Object.freeze({ text: 'Running', dot: 'done' }), holding: Object.freeze({ text: 'Holding', dot: 'warning' }) }),
  monitoring: 'Monitoring',
  modelNotSet: 'Model not set',
  modelRequired: 'Model required',
  modelUnavailable: 'Model unavailable',
  advanced: Object.freeze(['Advanced', 'Quiet hours', 'Always-wake senders']),
  /** The timeout and poll units, placeholders and ranges (the kit's v.range phrase is "{min}–{max}"). */
  timeout: Object.freeze({ unit: 's', placeholder: '120', min: 5, max: 25_535 }),
  poll: Object.freeze({ min: 15, max: 600 }),
  range: (min, max) => min + '–' + max,
})

/** The owner route (document-relative) and its refusal codes. */
export const ROUTE = Object.freeze({
  settings: 'api/fishball/mail-triage/settings',
  statusView: 'status',
  ok: 200, refused: 400, conflict: 409, get: 'GET', post: 'POST',
  code: Object.freeze({ route: 'route-unavailable', conflict: 'revision-conflict', invalid: 'invalid-settings' }),
})

/** The route's catalog (test data): one provider, two models. */
const PROVIDER = Object.freeze({ id: 'fbtest-p', name: 'Fbtest Provider' })
const MODELS = Object.freeze([Object.freeze({ id: 'm-one', name: 'Fbtest One' }), Object.freeze({ id: 'm-two', name: 'Fbtest Two' })])
export const CATALOG = Object.freeze({ status: 'ready', providers: Object.freeze([Object.freeze({ ...PROVIDER, models: MODELS })]) })
/** A catalog model's route and its select label. */
export const MODEL = Object.freeze(MODELS.map((m) => Object.freeze({ route: Object.freeze({ provider: PROVIDER.id, model: m.id }), label: PROVIDER.name + ' / ' + m.name })))

/** The saved owner settings the route serves (test data in the route's shape: exactly the eight keys). */
export const SAVED = Object.freeze({
  revision: 3, enabled: false, route: null, modelTimeoutSeconds: 120, pollIntervalSeconds: 30,
  digestTime: '09:00', timeZone: 'Pacific/Auckland', digestEnabled: false,
})
/** Saved OFF with the first model. */
export const WITH_MODEL = Object.freeze({ ...SAVED, route: MODEL[0].route })
/** Saved ON with the first model. */
export const ON = Object.freeze({ ...WITH_MODEL, enabled: true })
/** The route's status projection: a bound, healthy row unless a case changes it. */
export const STATUS = Object.freeze({
  configured: true, account: 'fixture@example.test', watch: 'ready', model: 'ready', lastScanAt: null, lastClassificationAt: null, nextPollAt: null,
  nextModelAt: null, held: 0, oldestHeldAt: null, overdue: null, manualReview: 0, unconfirmed: 0, review: Object.freeze([]),
})

export const show = (value) => JSON.stringify(value)
export const cardCase = (id, part, title, fn) => caseTest(id, part, title, { timeout: ADDON_PAGE.testMs }, fn)

/** The scripted owner route over one saved state: posts recorded, 'refuse' answers the next POST with a code. */
function ownerRoute(world, saved, { status, routeAvailable }) {
  const server = { settings: structuredClone(saved), posts: [], refuse: null }
  const answer = (code, json) => ({ status: code, json })
  world.route(ROUTE.settings, (call) => {
    if (call.method !== ROUTE.post) {
      const statusOnly = new URL(call.url).searchParams.get('view') === ROUTE.statusView
      return answer(ROUTE.ok, { ok: true, settings: server.settings, routeAvailable: routeAvailable ?? Boolean(server.settings.route),
        ...(statusOnly ? {} : { catalog: CATALOG }), status: { ...STATUS, ...status } })
    }
    const body = call.json()
    server.posts.push(body)
    const code = server.refuse ?? (body?.revision === server.settings.revision ? null : ROUTE.code.conflict)
    server.refuse = null
    if (code) return answer(code === ROUTE.code.invalid ? ROUTE.refused : ROUTE.conflict, { ok: false, code })
    server.settings = { ...body, revision: body.revision + 1 }
    return answer(ROUTE.ok, { ok: true, settings: server.settings })
  })
  return server
}

const STATE_DOT = Object.freeze({ primitive: 'StateDot', state: 'data-state', role: 'status' })
const SWITCH = 'Switch'
/** A kit StateLine (role=status with a DSH StateDot) as {text, dot}. */
function stateOf(node) {
  if (!node) return undefined
  const dot = findAll([node], (n) => n.props[ADDON_PAGE.mark.primitive] === STATE_DOT.primitive)[0]
  return { text: textOf(node).trim(), dot: dot?.props[STATE_DOT.state] }
}
const isStateLine = (n) => n.props.role === STATE_DOT.role && findAll([n], (c) => c.props[ADDON_PAGE.mark.primitive] === STATE_DOT.primitive).length > 0

/**
 * The loaded page with the card opened in an add-on slot (or under a Configure key).
 * @param options.saved - the owner settings the route serves (default SAVED).
 * @param options.status - changes to the route's status projection; options.routeAvailable - override (default: a route is saved).
 * @param options.served - the row runs: DSH serves its namespace and its owner route answers (default true).
 * @param options.enabled - the plugin row is switched on (default: served).
 * @param options.lang - the page language ('en' or 'zh').
 */
export async function openCard(t, { saved = SAVED, status, routeAvailable, served = true, enabled = served, configure, lang = 'en' } = {}) {
  const world = addonWorld({ client: CARD.client, rows: [{ rowId: ROW, enabled }], namespaces: served ? { [ROW]: { value: {} } } : {}, lang })
  const server = served ? ownerRoute(world, saved, { status, routeAvailable }) : undefined
  const page = await loadAddonPage(t, world)
  const view = configure ? await page.openConfigure(configure) : await page.openAddon(ROW)
  const labels = CARD.label[lang]
  const card = () => view.card(ROW)
  const field = (name) => view.field(labels[name], card())
  const shownNodes = (root) => [...walk([root])].map(({ node }) => node).filter(view.shown)
  const c = {
    page, view, card, server, field,
    /** The row labels the card shows, in document order (each once). */
    rowLabels: () => [...new Set(shownNodes(card()).map((n) => textOf(n).trim()).filter((text) => Object.values(labels).includes(text)))],
    /** The labels of the shown (i) tips in the card. */
    tips: () => shownNodes(card()).filter((n) => n.props['data-settings-tip'] !== undefined).map((n) => n.props['aria-label']),
    /** Shown DSH primitives of a kind in the card. */
    primitives: (name) => shownNodes(card()).filter((n) => n.props[ADDON_PAGE.mark.primitive] === name),
    /** A row's switch (default the Enabled row): the one Switch labelled so, or the one Switch in the row with that label. */
    rowSwitch(name = 'enabled') {
      const switches = c.primitives(SWITCH)
      const labelled = switches.filter((s) => s.props.label === labels[name])
      if (labelled.length) return labelled.length === 1 ? labelled[0] : undefined
      const parents = new Map([...walk([card()])].map(({ node, parent }) => [node, parent]))
      const label = shownNodes(card()).find((n) => textOf(n).trim() === labels[name])
      for (let at = label; at; at = parents.get(at)) {
        const inRow = switches.filter((s) => findAll([at], (n) => n === s).length > 0)
        if (inRow.length) return inRow.length === 1 ? inRow[0] : undefined
      }
      return undefined
    },
    async enable(on) { await view.toggle(c.rowSwitch(), on) },
    async model(index) { await view.choose(field('model'), view.options(field('model')).find((o) => o.label === MODEL[index].label).value) },
    tagged: () => view.shownText(card()).includes(CARD.modelNotSet),
    /** The card head's state line (its first StateLine). */
    head: () => stateOf(shownNodes(card()).find(isStateLine)),
    /** On the Configure page: the state line after the "Monitoring" label. */
    monitoring() {
      const all = view.tree().flatMap((root) => shownNodes(root))
      const at = all.findIndex((n) => textOf(n).trim() === CARD.monitoring)
      return at < 0 ? undefined : stateOf(all.slice(at).find(isStateLine))
    },
    /** The ids of the page elements that received focus (the kit focuses the first invalid field on Save). */
    focused: () => page.world.dom.hosted().filter((element) => element.focused).map((element) => element.getAttribute('id')),
    /** The unit shown beside a field's input (the kit's NumberInput draws it next to the input). */
    unitOf(input) {
      const parents = new Map([...walk([card()])].map(({ node, parent }) => [node, parent]))
      return (parents.get(input)?.children ?? []).filter((n) => typeof n !== 'string' && n !== input).map((n) => textOf(n).trim()).join('')
    },
  }
  return c
}
