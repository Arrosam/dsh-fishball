/** Browser settings for the consultant row. The member's own DSH client is loaded in both install modes. */
window.__ModuleLoader__.load({
  id: 'fishball-consultant',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // Browser copy of the row's settings contract (src/constants.js MODEL_SETTING); this factory cannot import Node modules.
    // The model picker below follows core's ModelControl (client.settings.js). Each DSH client module is a
    // self-contained ModuleLoader factory that cannot import another package's browser code, so the small
    // catalog helpers are restated here, as dsh-agent-connector's amenities part's ModelField restates them.
    const ROW = 'fishball-consultant'
    const SLOT = Object.freeze({ row: 'plugins.row.config', editor: 'fishball.settings.editor' })
    const EDITOR_ORDER = 30
    // `<bundle>#<row>`: installed alone (its own bundle), or through fishball-core, whose patch inserts the row.
    const ROW_KEYS = Object.freeze(['fishball-consultant#fishball-consultant', 'fishball-core#fishball-consultant'])
    const FIELD = 'model'
    const SUMMARY = 'summary'
    const UNSET = ''
    const ROUTE_SEPARATOR = ' / '
    // A form that is not ready has no accepted value or writability yet: it shows only this status (DSH's ConfigFormSnapshot).
    const FORM_NOTE = Object.freeze({ loading: 'formLoading', unavailable: 'unavailable' })
    const REMOTE_SESSION = 'remote.session'
    const CATALOG = Object.freeze({ loading: 'loading', ready: 'ready', failed: 'failed' })
    // A catalog that is not ready shows its own status instead of the "no model configured" note.
    const CATALOG_NOTE = Object.freeze({ [CATALOG.loading]: 'loading', [CATALOG.failed]: 'failed' })
    const STYLE = Object.freeze({
      page: { display: 'grid', gap: '16px', minWidth: 0 },
      card: { display: 'grid', gap: '8px', minWidth: 0, border: '1px solid var(--dsw-alias-border-weak)', borderRadius: '8px', padding: '12px' },
      editorCard: { display: 'grid', gap: '12px', minWidth: 0, padding: '14px 16px', borderRadius: 'var(--dsw-radius-xl)', background: 'var(--dsw-alias-settings-card-fill)', boxShadow: 'inset 0 0 0 .5px var(--dsw-alias-settings-card-stroke)' },
      fields: { display: 'grid', gap: '8px 12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))' },
      field: { display: 'grid', gap: '4px', minWidth: 0 },
      label: { fontSize: '13px', fontWeight: 500 },
      title: { margin: 0, fontSize: '13px', fontWeight: 500 },
      select: { width: '100%', minWidth: 0, padding: '6px', border: '1px solid var(--dsw-alias-border-weak)', borderRadius: '6px', background: 'var(--dsw-alias-surface-primary)', color: 'var(--dsw-alias-label-primary)', font: 'inherit' },
      caption: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      error: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)' },
    })

    /**
     * The page's two placements: the row's Configure page (full guidance; its status says whether the
     * consultant is on) and the namespace editor in Settings (compact; its status reports only a
     * read-only deployment). Each entry answers the status key, or undefined for none.
     */
    const LAYOUT = Object.freeze({
      configure: Object.freeze({ fields: STYLE.page, card: STYLE.card, heading: false, guide: true, status: (snapshot, stored) => (stored ? 'ready' : 'off') }),
      editor: Object.freeze({ fields: STYLE.fields, card: STYLE.editorCard, heading: true, guide: false, status: (snapshot) => (snapshot.writable ? undefined : 'readOnly') }),
    })

    const en = Object.freeze({
      title: 'Consultant', readOnly: 'This deployment stores settings read-only.',
      summary: 'Advisory-only second opinions for Fishball. Fishball decides and acts.',
      model: 'Consultant model', unset: 'Not set (consultant off)', effort: 'Reasoning effort', effortUnset: 'Not set',
      effortNote: 'Offered by the selected model.',
      modelNote: 'Models come from this Fishball DSH\'s own catalog. There is no default. With no model set, consultant_ask returns “Configure the consultant model in Plugins → fishball-consultant.”',
      formLoading: 'Loading the settings…', loading: 'Loading the models…', failed: 'The models could not be read.', none: 'No model is configured in this DSH yet.',
      stored: '{route} (saved, not in the catalog)', effortUnavailable: 'Saved reasoning effort is unavailable: {effort}',
      ready: 'Ready. Each consultation starts a fresh subagent on this model and reclaims it once the advice is returned.',
      off: 'The consultant is off until a model is chosen.', saveFailed: 'The settings change was not confirmed.',
      unavailable: 'The consultant row is not available.',
      how: 'How a consultation works',
      howText: 'The consultant is a subagent of Fishball\'s own session. It receives only the question and evidence Fishball sends. It has no tools, so it cannot read or write files, run commands or use Fishball\'s tools. Its answer is advice only.',
    })
    const zh = Object.freeze({
      title: '顾问', readOnly: '本部署的设置为只读。',
      summary: '为 Fishball 提供只供参考的第二意见。由 Fishball 决定并执行。',
      model: '顾问模型', unset: '未设置（顾问关闭）', effort: '推理强度', effortUnset: '未设置',
      effortNote: '由所选模型提供。',
      modelNote: '模型来自本 Fishball DSH 自己的模型目录，没有默认值。未设置时 consultant_ask 返回“请在 插件 → fishball-consultant 中配置顾问模型”。',
      formLoading: '正在读取设置…', loading: '正在读取模型…', failed: '无法读取模型。', none: '此 DSH 还没有配置模型。',
      stored: '{route}（已保存，目录中没有）', effortUnavailable: '已保存的推理强度不可用：{effort}',
      ready: '已就绪。每次咨询都会用此模型新开一个子代理，返回建议后即回收。',
      off: '选择模型之前，顾问处于关闭状态。', saveFailed: '未能确认设置已保存。',
      unavailable: '顾问配置行不可用。',
      how: '咨询方式',
      howText: '顾问是 Fishball 自身会话的子代理，只收到 Fishball 发来的问题和依据。它没有任何工具，不能读写文件、执行命令或调用 Fishball 的工具。它的回答仅供参考。',
    })

    const trimmed = (value) => typeof value === 'string' ? value.trim() : UNSET
    const routeLabel = (provider, model) => provider + ROUTE_SEPARATOR + model
    /**
     * Browser copy of src/consultant.js modelOf: the saved route as consultant_ask runs it, so the page
     * never disagrees with the model that answers. Only the comparison is normalized; nothing is rewritten.
     */
    function routeOf(value) {
      const provider = trimmed(value?.provider), model = trimmed(value?.model), reasoningEffort = trimmed(value?.reasoningEffort)
      if (!provider || !model || (value.reasoningEffort !== undefined && typeof value.reasoningEffort !== 'string')) return undefined
      return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
    }
    const modelValue = (selection) => selection === undefined ? UNSET : JSON.stringify([selection.provider, selection.model])

    /** DSH's ModelCatalog (remote.session.modelCatalog), as core's model picker reads it: efforts under model.reasoning. */
    function modelChoices(catalog) {
      return (catalog?.groups ?? []).flatMap((group) => (group.models ?? []).map((model) => {
        const selection = { provider: group.id, model: model.id }
        return { value: modelValue(selection), label: routeLabel(group.name, model.name), selection, efforts: model.reasoning?.efforts ?? [], defaultEffort: model.reasoning?.defaultEffort }
      }))
    }

    /** Keep the saved effort when the new model offers it, else the model's default, else its first. */
    function selectionFor(choice, currentEffort) {
      const ids = choice.efforts.map((effort) => effort.id)
      const reasoningEffort = [currentEffort, choice.defaultEffort, ids[0]].find((id) => id !== undefined && ids.includes(id))
      return reasoningEffort === undefined ? choice.selection : { ...choice.selection, reasoningEffort }
    }

    function useCatalog(ctx) {
      const [catalog, setCatalog] = React.useState({ status: CATALOG.loading })
      React.useEffect(() => {
        let live = true
        // Looked up by name, never injected: without remote.session the page still opens with the failed note.
        Promise.resolve().then(() => ctx.get(REMOTE_SESSION).modelCatalog()).then((answer) => {
          if (live) setCatalog(answer?.ok === true ? { status: CATALOG.ready, value: answer.value } : { status: CATALOG.failed })
        }, () => { if (live) setCatalog({ status: CATALOG.failed }) })
        return () => { live = false }
      }, [])
      return catalog
    }

    const caption = (text, role) => h('p', { style: STYLE.caption, role }, text)

    function Select({ id, value, disabled, onChange, children }) {
      return h('select', { id, style: STYLE.select, value, disabled, onChange: (event) => onChange(event.target.value) }, children)
    }

    function ConsultantPage({ ctx, t, form, settings }) {
      const snapshot = React.useSyncExternalStore((listener) => form.subscribe(listener), () => form.getSnapshot())
      const catalog = useCatalog(ctx)
      const [saving, setSaving] = React.useState(false)
      const [failed, setFailed] = React.useState(false)
      const modelId = React.useId()
      const effortId = React.useId()
      const formNote = FORM_NOTE[snapshot.status]
      if (formNote) return caption(t(formNote), 'status')
      const layout = settings ? LAYOUT.editor : LAYOUT.configure
      const choices = catalog.status === CATALOG.ready ? modelChoices(catalog.value) : []
      const stored = routeOf(snapshot.value?.[FIELD])
      const current = modelValue(stored)
      const storedLabel = stored && routeLabel(stored.provider, stored.model)
      const selected = choices.find((choice) => choice.value === current)
      const efforts = selected?.efforts ?? []
      const supportsEffort = (id) => efforts.some((effort) => effort.id === id)
      const effortSupported = supportsEffort(stored?.reasoningEffort)
      const off = !snapshot.writable || saving
      const save = async (selection) => {
        if (saving) return
        setSaving(true)
        let ok = false
        try { ok = await (selection === undefined ? form.unset(FIELD) : form.set(FIELD, selection)) } catch { ok = false }
        setFailed(!ok)
        setSaving(false)
      }
      const pickModel = (value) => {
        const choice = choices.find((entry) => entry.value === value)
        if (choice) void save(selectionFor(choice, stored?.reasoningEffort))
        else if (value === UNSET) void save(undefined)
      }
      const pickEffort = (reasoningEffort) => {
        if (supportsEffort(reasoningEffort)) void save({ ...selected.selection, reasoningEffort })
      }
      const note = CATALOG_NOTE[catalog.status] ?? (choices.length === 0 ? 'none' : undefined)
      const status = layout.status(snapshot, stored)
      const fields = h('div', { style: layout.fields },
        h('div', { style: STYLE.field },
          h('label', { style: STYLE.label, htmlFor: modelId }, t('model')),
          h(Select, { id: modelId, value: current, disabled: off, onChange: pickModel },
            h('option', { key: UNSET, value: UNSET }, t('unset')),
            // Keep a saved route missing from the catalog visible without offering it as a new choice. Only a
            // catalog that was read proves it missing; while loading or after a failed read it is shown neutrally.
            stored && !selected ? h('option', { key: current, value: current, disabled: true }, catalog.status === CATALOG.ready ? t('stored', { route: storedLabel }) : storedLabel) : null,
            ...choices.map((choice) => h('option', { key: choice.value, value: choice.value }, choice.label)))),
        efforts.length === 0 ? null : h('div', { style: STYLE.field },
          h('label', { style: STYLE.label, htmlFor: effortId }, t('effort')),
          h(Select, { id: effortId, value: effortSupported ? stored.reasoningEffort : UNSET, disabled: off, onChange: pickEffort },
            effortSupported ? null : h('option', { key: UNSET, value: UNSET, hidden: true, disabled: true }, t('effortUnset')),
            ...efforts.map((effort) => h('option', { key: effort.id, value: effort.id }, effort.name)))))
      return h('div', { style: STYLE.page, 'data-fishball-consultant': true },
        h('section', { style: layout.card },
          layout.heading ? h('h2', { style: STYLE.title }, t('title')) : null,
          fields,
          selected && stored.reasoningEffort !== undefined && !effortSupported ? caption(t('effortUnavailable', { effort: stored.reasoningEffort })) : null,
          layout.guide && efforts.length > 0 ? caption(t('effortNote')) : null,
          layout.guide ? caption(t('modelNote')) : null,
          note ? caption(t(note), 'status') : null,
          status ? caption(t(status), 'status') : null,
          failed ? h('p', { style: STYLE.error, role: 'alert' }, t('saveFailed')) : null),
        layout.guide ? h('section', { style: STYLE.card }, h('h3', { style: STYLE.title }, t('how')), caption(t('howText'))) : null)
    }

    /** ModuleLoader named export, usable by either row registration. */
    function ConsultantConfig({ ctx, view, settings }) {
      React.useSyncExternalStore((listener) => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot())
      const t = ctx.locale.bind(ROW)
      if (view === SUMMARY) return t('summary')
      return h(ConsultantPage, { ctx, t, form: ctx.configForms.get(ROW), settings })
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(ROW, { en, zh }), ROW + ': locale')
      ctx.effect(() => ctx.configForms.whileServed([ROW], () => {
        const row = ctx.slots.inject(SLOT.row, () => {
          const disposers = ROW_KEYS.map((key) => ctx.slots.register({ name: SLOT.row, key, locale: ROW }, (props) => h(ConsultantConfig, { ...props, ctx })))
          return () => { for (const dispose of disposers) dispose() }
        })
        // The package owns both Configure keys but contributes only one namespace editor.
        const t = ctx.locale.bind(ROW)
        const editor = ctx.slots.inject(SLOT.editor, () => ctx.slots.register({
          name: SLOT.editor, id: ROW, order: EDITOR_ORDER, label: () => t('title'), locale: ROW,
        }, () => h(ConsultantConfig, { ctx, settings: true })))
        return () => { editor(); row() }
      }), ROW + ': settings pages')
    }

    return { ConsultantConfig, default: { name: ROW, inject: ['slots', 'locale', 'configForms'], apply } }
  },
})
