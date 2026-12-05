/**
 * fishball-heartbeat's browser half: its settings card (docs/design/settings-redesign), drawn in Fishball's
 * settings Add-ons tab (core's add-on slots) and as this row's Plugins Configure page. It was the
 * fishball-amenities umbrella's until the umbrella was deleted (docs/design/packaging-bundle).
 *
 * The card uses the settings kit (client.settings-kit.js, a generated copy of fishball-core's; never edit it here),
 * loaded as a chunk and started as a sub-plugin, as core's own page does.
 */
window.__ModuleLoader__.load({
  id: 'fishball-heartbeat',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    /**
     * The heartbeat's identity and where its card goes. DSH's Plugins page gives a component row a
     * Configure control only when a client registers `plugins.row.config` keyed
     * `<bundle package>#<row id>`. The row is in this package's own bundle when it is installed alone,
     * and in fishball-core's when core brings it (core depends on it and its patch inserts the row),
     * so the page is registered under both keys while the namespace is served, as consultant's is.
     * Core's page declares one add-on slot per host (DSH Settings window, plugin page); the card goes in both.
     */
    const HEARTBEAT = Object.freeze({
      id: 'fishball-heartbeat',
      locale: 'fishball-heartbeat',
      kit: './client.settings-kit.js',
      kitNamespace: 'fishball-heartbeat-settings-kit',
      /** The row with settings, by row id (cordis.patch.yml); also its plugin row for the switch. */
      row: 'fishball-heartbeat',
      /** The bundles that insert the row: this package alone, or fishball-core. */
      bundles: Object.freeze(['fishball-heartbeat', 'fishball-core']),
      rowKeySeparator: '#',
      slot: Object.freeze({ row: 'plugins.row.config', addons: Object.freeze(['fishball.settings.addon', 'fishball.plugins.addon']) }),
      /** The design's add-on order: heartbeat, consultant, task board, mail triage. */
      addonOrder: 10,
      summaryView: 'summary',
      card: 'fb.card.heartbeat',
      effect: Object.freeze({ locale: 'fishball-heartbeat: locale', load: 'fishball-heartbeat: settings kit', page: 'fishball-heartbeat: settings page', addon: 'fishball-heartbeat: add-on card', unavailable: 'fishball-heartbeat: settings page unavailable' }),
    })
    /** ConfigFormSnapshot.status values (dsh-client-ui-settings). */
    const FORM = Object.freeze({ loading: 'loading', unavailable: 'unavailable' })
    const OP = Object.freeze({ set: 'set', unset: 'unset' })
    /** The kit's usePluginRow states. */
    const ROW_STATE = Object.freeze({ loading: 'loading', ready: 'ready', absent: 'absent' })
    // The largest delay setTimeout accepts (2^31 − 1 ms), in whole seconds: src/config.js MAX_TIMER_SECONDS.
    const TIMER = Object.freeze({ maxMs: 2 ** 31 - 1, msPerSecond: 1000 })
    const MAX_TIMER_SECONDS = Math.floor(TIMER.maxMs / TIMER.msPerSecond)
    /**
     * Browser copy of src/config.js SETTINGS (this factory cannot import Node modules; keep them in step).
     * The two timer settings have no default: empty is off. The compaction threshold has its default.
     * Units: 's' is the symbol the design uses for seconds; the design has no word for turns or tokens.
     */
    const FIELDS = Object.freeze([
      Object.freeze({ name: 'intervalSeconds', k: 'fb.hb.interval', unit: 's', rule: (rules) => rules.range(1, MAX_TIMER_SECONDS, true) }),
      Object.freeze({ name: 'maxConsecutive', k: 'fb.hb.inARow', rule: (rules) => rules.n1opt }),
      // Empty clears the field, so it reverts to its default (the user's own layer no longer holds it).
      Object.freeze({ name: 'compactThresholdTokens', k: 'fb.hb.compactAbove', defaultValue: 256_000, rule: (rules) => rules.n1opt }),
    ])

    const en = {
      'summary.fishball-heartbeat': 'Keeps Fishball\'s prompt cache warm while it is idle.',
      saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
    }
    const zh = {
      'summary.fishball-heartbeat': '在 Fishball 空闲时保持其提示缓存温热。',
      saveFailed: '本部署没有接受这些值，已保留供你修改。',
    }

    const useSnapshot = (source) => React.useSyncExternalStore((listener) => source.subscribe(listener), () => source.getSnapshot())
    /**
     * A field's text: the user's own number, else empty (a timer is then off; a defaulted field shows its default
     * as the placeholder). The served value is schema-resolved, so only the user layer (ConfigFormSnapshot.user)
     * tells an override of a defaulted field from its default.
     */
    const textOf = (snapshot, field) => {
      const value = snapshot.value?.[field.name]
      const own = field.defaultValue === undefined || Object.hasOwn(Object(snapshot.user), field.name)
      return own && Number.isSafeInteger(value) ? String(value) : ''
    }
    /**
     * The card's state. The add-on card stays while the row is off or unloaded (its namespace not served), so the
     * row can be switched back on: it then has no body, or shows Unavailable while the row is on.
     * Answers { state, body } (body false: switch only).
     */
    function cardState(snapshot, row) {
      if (snapshot.status === FORM.unavailable) {
        return { state: row.state === ROW_STATE.loading ? 'loading' : row.enabled === true ? 'unavailable' : undefined, body: row.enabled === true }
      }
      return { state: snapshot.status === FORM.loading || snapshot.value === undefined ? 'loading' : snapshot.writable ? undefined : 'readonly', body: true }
    }

    /**
     * The heartbeat card: its plugin row's switch in the head, and the three numbers staged together (one
     * atomic write of the changed fields; an emptied timer is cleared, which turns heartbeats off).
     */
    function HeartbeatCard({ ctx, kit, t, requestRestart }) {
      kit.useLanguage()
      const form = ctx.configForms.get(HEARTBEAT.row)
      const snapshot = useSnapshot(form)
      const row = kit.usePluginRow(HEARTBEAT.row)
      const { state, body } = cardState(snapshot, row)
      const values = Object.fromEntries(FIELDS.map((field) => [field.name, textOf(snapshot, field)]))
      const staged = kit.useStaged({
        id: HEARTBEAT.card, values,
        rules: Object.fromEntries(FIELDS.map((field) => [field.name, field.rule(kit.rules)])),
        save: async (draft) => {
          const changed = FIELDS.filter((field) => draft[field.name] !== values[field.name])
          const ops = changed.map(({ name }) => (draft[name] === '' ? { op: OP.unset, path: [name] } : { op: OP.set, path: [name], value: Number(draft[name]) }))
          let ok = false
          try { ok = ops.length === 0 || await form.mutate(ops) } catch { ok = false }
          return ok || { [changed[0].name]: t('saveFailed') }
        },
      })
      const toggle = async (on) => { if (await row.set(on)) requestRestart?.() }
      // Installed without its row (no plugin row, no namespace): nothing to switch or edit.
      if (row.state === ROW_STATE.absent && snapshot.status === FORM.unavailable) return null
      return h(kit.Card, {
        k: HEARTBEAT.card, state, dirty: staged.dirty, saved: staged.saved, footer: body ? staged.footer : null, 'data-fishball-addon': HEARTBEAT.row,
        end: row.state === ROW_STATE.ready ? h(kit.Switch, { checked: row.enabled === true, label: kit.copy.label(HEARTBEAT.card), disabled: row.locked, onChange: (on) => void toggle(on) }) : null,
      },
      body ? h(kit.Grid, null, FIELDS.map((field) => h(kit.StagedField, {
        key: field.name, k: field.k, staged, field: field.name, input: kit.NumberInput,
        // The design's placeholders: the default, or Off for a timer whose empty value turns heartbeats off.
        inputProps: { unit: field.unit, placeholder: field.defaultValue === undefined ? kit.copy.word('off') : String(field.defaultValue), disabled: state !== undefined, 'data-amenities-setting': field.name },
      }))) : null)
    }

    /** The page plugin, started once the kit chunk is loaded. */
    const pagePlugin = ({ settingsKit }) => Object.freeze({
      name: HEARTBEAT.id + '-settings-page',
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        const t = ctx.locale.bind(HEARTBEAT.locale)
        ctx.effect(() => ctx.locale.register(HEARTBEAT.locale, { en, zh }), HEARTBEAT.effect.locale)
        const kit = settingsKit(ctx, HEARTBEAT.kitNamespace)
        /** One entry in slot `name`, under this package's dictionary; returns its disposer. */
        const inject = (name, options, render) => ctx.slots.inject(name, () => ctx.slots.register({ name, locale: HEARTBEAT.locale, ...options }, render))
        // Core's page passes its dirty registry and restart request; the Configure page passes neither (the card
        // then reports nowhere) and is framed as a kit page, whose width the rows' stacking follows.
        const addon = ({ registry, requestRestart }) => h(kit.DirtyBridge, { registry }, h(HeartbeatCard, { ctx, kit, t, requestRestart }))
        const configure = ({ view }) => (view === HEARTBEAT.summaryView ? t('summary.' + HEARTBEAT.row) : h('div', { className: kit.css.page }, addon({})))
        // The Configure page is registered only while DSH serves the row's namespace (configForms.whileServed), as
        // DSH's own settings pages and dsh-agent-connector's page are: a row that is not running has no page.
        ctx.effect(() => ctx.configForms.whileServed([HEARTBEAT.row], () => {
          const offs = HEARTBEAT.bundles.map((bundle) => inject(HEARTBEAT.slot.row, { key: bundle + HEARTBEAT.rowKeySeparator + HEARTBEAT.row }, configure))
          return () => { for (const off of offs) off() }
        }), HEARTBEAT.effect.page)
        // The add-on card always: switched off, the row is not served, and its switch is the way back on.
        ctx.effect(() => {
          const offs = HEARTBEAT.slot.addons.map((name) => inject(name, { id: HEARTBEAT.row, order: HEARTBEAT.addonOrder }, addon))
          return () => { for (const off of offs) off() }
        }, HEARTBEAT.effect.addon)
      },
    })

    // The same load-then-start shape as fishball-core's client.js: a chunk that fails to load loses only the
    // settings card, logged once; a chunk that arrives after this plugin stopped is not started.
    function apply(ctx) {
      ctx.effect(() => {
        let live = true
        require.async(HEARTBEAT.kit).then((kit) => { if (live) ctx.plugin(pagePlugin(kit)) })
          .catch((error) => { ctx.logger?.warn?.(HEARTBEAT.effect.unavailable, error) })
        return () => { live = false }
      }, HEARTBEAT.effect.load)
    }

    // No inject of its own: the page plugin declares the client services it needs and starts with them.
    return { name: HEARTBEAT.id, apply }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 21de8512232c9ae4 */
