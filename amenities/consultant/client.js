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
      slot: Object.freeze({ row: 'plugins.row.config' }),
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
    // Browser copy of src/constants.js MODEL_SETTING.field: this factory cannot import Node modules. The
    // `consultant route parity` test (this package's tests) fails when the two differ.
    const FIELD = 'model'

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
     * Kept as a hand copy (a five-line function is not worth a generated chunk like the settings kit): its
     * body is modelOf's line for line, and the `consultant route parity` test fails when the two differ.
     */
    function routeOf(value) {
      const provider = trimmed(value?.provider), model = trimmed(value?.model), reasoningEffort = trimmed(value?.reasoningEffort)
      // A present but non-string effort is a malformed route, not a route without an effort.
      if (!provider || !model || (value.reasoningEffort !== undefined && typeof value.reasoningEffort !== 'string')) return undefined
      return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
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
      const { state, body, hidden } = kit.addonCardState(snapshot, row)
      const save = async (selection) => {
        if (saving) return
        setSaving(true)
        let ok = false
        try { ok = await (selection === undefined ? form.unset(FIELD) : form.set(FIELD, selection)) } catch { ok = false }
        setSaving(false)
        setFailed(!ok)
        if (ok) flash()
      }
      if (hidden) return null
      return h(kit.Card, {
        k: CONSULTANT.card, state, saved, 'data-fishball-addon': ROW, 'data-fishball-consultant': true,
        end: h(kit.AddonSwitch, { k: CONSULTANT.card, row, requestRestart }),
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
        // The Configure page passes no registry or restart request.
        const row = (props) => (props.view === CONSULTANT.summaryView ? t('summary') : h(ConsultantPage, { ctx, kit, t }))
        const inject = (name, options, render) => ctx.slots.inject(name, () => ctx.slots.register({ name, locale: ROW, ...options }, render))
        const all = (offs) => () => { for (const off of offs) off() }
        // The Configure page only while DSH serves the row's namespace: a row that is not running has no page.
        ctx.effect(() => ctx.configForms.whileServed([ROW], () => all(CONSULTANT.rowKeys.map((key) => inject(CONSULTANT.slot.row, { key }, row)))), CONSULTANT.effect.page)
        // The add-on card always: switched off, the row is not served, and its switch is the way back on.
        ctx.effect(() => kit.registerAddon({ id: ROW, order: CONSULTANT.addonOrder, locale: ROW, render: (props) => h(ConsultantCard, { ctx, kit, t, ...props }) }), CONSULTANT.effect.addon)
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
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): c1f428e93b3f95f2 */
