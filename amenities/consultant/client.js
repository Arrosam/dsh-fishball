/**
 * fishball-consultant's browser half: its settings card (docs/design/settings-redesign), drawn in Fishball's
 * settings Add-ons tab (core's add-on slots) and as this row's Plugins Configure page, where the guide to a
 * consultation follows it. The member's own DSH client is loaded in both install modes.
 *
 * The card uses the settings kit (client.settings-kit.js, a generated copy of fishball-core's; never edit it here),
 * loaded as a chunk and started as a sub-plugin, as core's own page does. The kit's model rows are the one model
 * picker of every Fishball page, so this page no longer restates the catalog helpers.
 */
window.__ModuleLoader__.load({
  id: 'fishball-consultant',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ROW = 'fishball-consultant'
    const CONSULTANT = Object.freeze({
      kit: './client.settings-kit.js',
      kitNamespace: 'fishball-consultant-settings-kit',
      slot: Object.freeze({ row: 'plugins.row.config', addons: Object.freeze(['fishball.settings.addon', 'fishball.plugins.addon']) }),
      // `<bundle>#<row>`: installed alone (its own bundle), or through fishball-core, whose patch inserts the row.
      rowKeys: Object.freeze(['fishball-consultant#fishball-consultant', 'fishball-core#fishball-consultant']),
      /** The design's add-on order: heartbeat, consultant, task board, mail triage. */
      addonOrder: 20,
      summaryView: 'summary',
      card: 'fb.card.consultant',
      /** The design's glyph for an unset model (no default: the consultant is off). */
      unset: '—',
      effect: Object.freeze({ locale: ROW + ': locale', load: ROW + ': settings kit', page: ROW + ': settings pages', addon: ROW + ': add-on card', unavailable: ROW + ': settings page unavailable' }),
    })
    // Browser copy of the row's settings contract (src/constants.js MODEL_SETTING); this factory cannot import Node modules.
    const FIELD = 'model'
    /** ConfigFormSnapshot.status values (dsh-client-ui-settings). */
    const FORM = Object.freeze({ loading: 'loading', unavailable: 'unavailable' })
    /** The kit's usePluginRow states. */
    const ROW_STATE = Object.freeze({ loading: 'loading', ready: 'ready', absent: 'absent' })

    const en = Object.freeze({
      summary: 'Advisory-only second opinions for Fishball. Fishball decides and acts.',
      saveFailed: 'The settings change was not confirmed.',
      how: 'How a consultation works',
      howText: 'The consultant is a subagent of Fishball\'s own session. It receives only the question and evidence Fishball sends. It has no tools, so it cannot read or write files, run commands or use Fishball\'s tools. Its answer is advice only.',
    })
    const zh = Object.freeze({
      summary: '为 Fishball 提供只供参考的第二意见。由 Fishball 决定并执行。',
      saveFailed: '未能确认设置已保存。',
      how: '咨询方式',
      howText: '顾问是 Fishball 自身会话的子代理，只收到 Fishball 发来的问题和依据。它没有任何工具，不能读写文件、执行命令或调用 Fishball 的工具。它的回答仅供参考。',
    })

    const trimmed = (value) => (typeof value === 'string' ? value.trim() : '')
    /**
     * Browser copy of src/consultant.js modelOf: the saved route as consultant_ask runs it, so the page
     * never disagrees with the model that answers. Only the comparison is normalized; nothing is rewritten.
     */
    function routeOf(value) {
      const provider = trimmed(value?.provider), model = trimmed(value?.model), reasoningEffort = trimmed(value?.reasoningEffort)
      if (!provider || !model || (value.reasoningEffort !== undefined && typeof value.reasoningEffort !== 'string')) return undefined
      return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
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

    /** The consultant card: its plugin row's switch in the head, and the model (with its effort), saved at once. */
    function ConsultantCard({ ctx, kit, t, requestRestart }) {
      kit.useLanguage()
      const form = ctx.configForms.get(ROW)
      const snapshot = React.useSyncExternalStore((listener) => form.subscribe(listener), () => form.getSnapshot())
      const row = kit.usePluginRow(ROW)
      const [saved, flash] = kit.useSavedFlash()
      const [saving, setSaving] = React.useState(false)
      const [failed, setFailed] = React.useState(false)
      const { state, body } = cardState(snapshot, row)
      const save = async (selection) => {
        if (saving) return
        setSaving(true)
        let ok = false
        try { ok = await (selection === undefined ? form.unset(FIELD) : form.set(FIELD, selection)) } catch { ok = false }
        setSaving(false)
        setFailed(!ok)
        if (ok) flash()
      }
      const toggle = async (on) => { if (await row.set(on)) requestRestart?.() }
      // Installed without its row (no plugin row, no namespace): nothing to switch or edit.
      if (row.state === ROW_STATE.absent && snapshot.status === FORM.unavailable) return null
      return h(kit.Card, {
        k: CONSULTANT.card, state, saved, 'data-fishball-addon': ROW, 'data-fishball-consultant': true,
        end: row.state === ROW_STATE.ready ? h(kit.Switch, { checked: row.enabled === true, label: kit.copy.label(CONSULTANT.card), disabled: row.locked, onChange: (on) => void toggle(on) }) : null,
      },
      body ? h(kit.ModelRows, { k: 'fb.consultant.model', effortKey: 'fb.effort', value: routeOf(snapshot.value?.[FIELD]), unsetLabel: CONSULTANT.unset,
        disabled: state !== undefined || saving, onChange: (selection) => void save(selection) }) : null,
      body && failed ? h(kit.FieldError, { text: t('saveFailed') }) : null)
    }

    /** The Configure page: the same card, then the guide to a consultation (not part of the design's card). */
    function ConsultantPage(props) {
      const { kit, t } = props
      return h('div', { className: kit.css.page },
        h(ConsultantCard, props),
        h(kit.Card, { title: t('how'), purpose: t('howText') }))
    }

    /** The page plugin, started once the kit chunk is loaded. */
    const pagePlugin = ({ settingsKit }) => Object.freeze({
      name: ROW + '-settings-page',
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ROW, { en, zh }), CONSULTANT.effect.locale)
        const t = ctx.locale.bind(ROW)
        const kit = settingsKit(ctx, CONSULTANT.kitNamespace)
        // Core's page passes its dirty registry and restart request; the Configure page passes neither.
        const card = (component) => ({ registry, requestRestart }) => h(kit.DirtyBridge, { registry }, h(component, { ctx, kit, t, requestRestart }))
        const configure = card(ConsultantPage)
        const row = (props) => (props.view === CONSULTANT.summaryView ? t('summary') : configure(props))
        const addon = card(ConsultantCard)
        const inject = (name, options, render) => ctx.slots.inject(name, () => ctx.slots.register({ name, locale: ROW, ...options }, render))
        const all = (offs) => () => { for (const off of offs) off() }
        // The Configure page only while DSH serves the row's namespace: a row that is not running has no page.
        ctx.effect(() => ctx.configForms.whileServed([ROW], () => all(CONSULTANT.rowKeys.map((key) => inject(CONSULTANT.slot.row, { key }, row)))), CONSULTANT.effect.page)
        // The add-on card always: switched off, the row is not served, and its switch is the way back on.
        ctx.effect(() => all(CONSULTANT.slot.addons.map((name) => inject(name, { id: ROW, order: CONSULTANT.addonOrder }, addon))), CONSULTANT.effect.addon)
      },
    })

    // The same load-then-start shape as fishball-core's client.js: a chunk that fails to load loses only the
    // settings card, logged once; a chunk that arrives after this plugin stopped is not started.
    function apply(ctx) {
      ctx.effect(() => {
        let live = true
        require.async(CONSULTANT.kit).then((kit) => { if (live) ctx.plugin(pagePlugin(kit)) })
          .catch((error) => { ctx.logger?.warn?.(CONSULTANT.effect.unavailable, error) })
        return () => { live = false }
      }, CONSULTANT.effect.load)
    }

    // No inject of its own: the page plugin declares the client services it needs and starts with them.
    return { default: { name: ROW, apply } }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 883815c35865ee69 */
