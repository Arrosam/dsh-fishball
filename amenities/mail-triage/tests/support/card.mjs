/**
 * fishball-mail-triage's add-on settings card (settings redesign, approved design on branch design/fb-exposed-url;
 * contracts in docs/design/settings-redesign/IMPLEMENTATION.md), as the lead relayed the requirements on 2026-12-06:
 * client.js loads client.settings-kit.js and registers one card in both add-on slots (order 40), always, and the
 * same card as its Configure page under 'fishball-mail-triage#fishball-mail-triage' only (no other bundle inserts
 * the row). The card is one staged card saved through the package's revision-checked owner route
 * (GET/POST api/fishball/mail-triage/settings; POST body = the full settings + revision; refusals
 * {ok: false, code}). client.js runs unread in fishball-test-helpers/addon-card; the route is scripted here on
 * its public contract (src/settings.js): a POST whose revision is not the saved one is a revision-conflict,
 * any other is saved with the next revision unless the case makes the route refuse.
 */
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { ADDON_PAGE, addonWorld, loadAddonPage } from 'fishball-test-helpers/addon-card'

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
  /** copy.js labels, mockup.js words and the mode names. */
  label: Object.freeze({ model: 'Triage model', excerpt: 'Share excerpts', wake: 'Share headers', poll: 'Check every', digest: 'Digest time', zone: 'Time zone' }),
  mode: Object.freeze({ off: 'Off', shadow: 'Shadow', live: 'Live' }),
  modelNotSet: 'Model not set',
  poll: Object.freeze({ min: 15, max: 600 }),
})

/** The owner route (document-relative) and its refusal codes. */
export const ROUTE = Object.freeze({
  settings: 'api/fishball/mail-triage/settings',
  statusView: 'status',
  ok: 200, refused: 400, conflict: 409, get: 'GET', post: 'POST',
  code: Object.freeze({ excerpt: 'excerpt-consent-required', wake: 'wake-consent-required', conflict: 'revision-conflict', invalid: 'invalid-settings' }),
})

/** The route's catalog (test data): one provider, two models. */
const PROVIDER = Object.freeze({ id: 'fbtest-p', name: 'Fbtest Provider' })
const MODELS = Object.freeze([Object.freeze({ id: 'm-one', name: 'Fbtest One' }), Object.freeze({ id: 'm-two', name: 'Fbtest Two' })])
export const CATALOG = Object.freeze({ status: 'ready', providers: Object.freeze([Object.freeze({ ...PROVIDER, models: Object.freeze(MODELS.map((m) => Object.freeze({ ...m, disclosure: 'external' }))) })]) })
/** A catalog model's route and its select label. */
export const MODEL = Object.freeze(MODELS.map((m) => Object.freeze({ route: Object.freeze({ provider: PROVIDER.id, model: m.id }), label: PROVIDER.name + ' / ' + m.name })))

/** The saved owner settings the route serves (test data in the route's shape). */
export const SAVED = Object.freeze({
  revision: 3, mode: 'shadow', route: null, excerptConsent: false, wakeConsent: false, pollIntervalSeconds: 30,
  digestTime: '09:00', timeZone: 'Pacific/Auckland', digestEnabled: false,
  quietHours: Object.freeze({ enabled: false, from: '22:00', to: '07:00' }), alwaysWakeSenders: Object.freeze([]),
})
/** Saved with the first model and its excerpt consent. */
export const WITH_MODEL = Object.freeze({ ...SAVED, route: MODEL[0].route, excerptConsent: true })
/** The route's status projection for an unbound row. */
const STATUS = Object.freeze({
  configured: false, account: null, watch: 'idle', model: 'idle', lastScanAt: null, lastClassificationAt: null, nextPollAt: null,
  nextModelAt: null, held: 0, oldestHeldAt: null, overdue: null, manualReview: 0, unconfirmed: 0, review: Object.freeze([]),
})

export const show = (value) => JSON.stringify(value)
export const cardCase = (id, part, title, fn) => caseTest(id, part, title, { timeout: ADDON_PAGE.testMs }, fn)

/** The scripted owner route over one saved state: posts recorded, 'refuse' answers the next POST with a code. */
function ownerRoute(world, saved) {
  const server = { settings: structuredClone(saved), posts: [], refuse: null }
  const answer = (status, json) => ({ status, json })
  world.route(ROUTE.settings, (call) => {
    if (call.method !== ROUTE.post) {
      const statusOnly = new URL(call.url).searchParams.get('view') === ROUTE.statusView
      return answer(ROUTE.ok, { ok: true, settings: server.settings, effectiveMode: server.settings.mode, routeAvailable: Boolean(server.settings.route),
        ...(statusOnly ? {} : { catalog: CATALOG }), allowLive: true, status: STATUS })
    }
    const body = call.json()
    server.posts.push(body)
    const code = server.refuse ?? (body?.revision === server.settings.revision ? null : ROUTE.code.conflict)
    server.refuse = null
    if (code) return answer(code === ROUTE.code.conflict ? ROUTE.conflict : ROUTE.refused, { ok: false, code })
    server.settings = { ...body, revision: body.revision + 1 }
    return answer(ROUTE.ok, { ok: true, settings: server.settings })
  })
  return server
}

/**
 * The loaded page with the card opened in an add-on slot (or under a Configure key).
 * @param options.saved - the owner settings the route serves (default SAVED).
 * @param options.served - the row runs: DSH serves its namespace and its owner route answers (default true).
 * @param options.enabled - the plugin row is switched on (default: served).
 */
export async function openCard(t, { saved = SAVED, served = true, enabled = served, configure } = {}) {
  const world = addonWorld({ client: CARD.client, rows: [{ rowId: ROW, enabled }], namespaces: served ? { [ROW]: { value: {} } } : {} })
  const server = served ? ownerRoute(world, saved) : undefined
  const page = await loadAddonPage(t, world)
  const view = configure ? await page.openConfigure(configure) : await page.openAddon(ROW)
  const card = () => view.card(ROW)
  const field = (name) => view.field(CARD.label[name], card())
  return {
    page, view, card, server, field,
    excerpt: () => view.checkbox(CARD.label.excerpt, card()),
    wake: () => view.checkbox(CARD.label.wake, card()),
    async mode(name) { await view.pick(view.segmented(CARD.mode.live, card()), CARD.mode[name]) },
    async model(index) { await view.choose(field('model'), view.options(field('model')).find((o) => o.label === MODEL[index].label).value) },
    tagged: () => view.shownText(card()).includes(CARD.modelNotSet),
  }
}
