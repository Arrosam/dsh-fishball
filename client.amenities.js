// Generated from dsh-connector/packages/dsh-connector/client.amenities.js; run node scripts/client-stamps.mjs.
/**
 * The settings pages of the connector's bundled members, dsh-connector-adapter and
 * dsh-connector-watchdog, which have no browser code of their own. dsh-agent-connector's client
 * starts this part (it depends on and bundles both, and its patch inserts their rows); the root
 * bundle ships a generated copy under its own loader id (scripts/client-stamps.mjs).
 */
globalThis.__ModuleLoader__?.load({
  id: 'dsh-fishball-bundle',
  chunk: 'client.amenities.js',
  factory(require) {
    const React = require('react')
    const {
      Button, Input, SettingsForm, SettingsFormModel, SettingsValueField, settingsNumberField, settingsTextField,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    /** The connector's own package: the origin whose editors yield to the embedded bundle's. */
    const STANDALONE = 'dsh-agent-connector'
    const PART = Object.freeze({
      inject: Object.freeze(['slots', 'locale', 'configForms', 'settingsSchema']),
      rows: Object.freeze([
        Object.freeze({ id: 'dsh-connector-adapter', order: 30, heading: 'heading.adapter' }),
        Object.freeze({ id: 'dsh-connector-watchdog', order: 40, heading: 'heading.watchdog' }),
      ]),
      rowKeySeparator: '#',
      // No plugins.bundle.config entry: that key is the host bundle's own page (the connector's settings, the root's tabs).
      slot: Object.freeze({ row: 'plugins.row.config', editor: 'fishball.settings.editor' }),
      summaryView: 'summary',
      // Own dictionaries, never the connector's or the bundle's page namespaces.
      standaloneLocale: 'dsh-agent-connector-amenities',
      embeddedLocale: 'dsh-fishball-bundle-amenities',
      // List cells elect the lowest priority for each id: prefer the embedded editor when
      // both origins are live, without taking away either Plugins Configure entry.
      priority: Object.freeze({ embedded: 0, standalone: 1 }),
      effect: Object.freeze({ locale: ': locale', page: ': settings page ' }),
    })
    /**
     * The page is built from the schema DSH serves for the namespace (dsh-settings: only the row's
     * `.volatile()` fields, serialized schemastery), so a field a member adds shows with no code
     * here beyond its label. Kinds: a `{provider, model, reasoningEffort?}` object is a model
     * selector over DSH's live model catalog (saved immediately on pick); a number or a string is
     * one staged text field of DSH's own settings form (Save writes them together); an array of
     * objects is a list editor with its own Save, writing the whole list at once, as the
     * connector's token list does.
     */
    const SCHEMA = Object.freeze({ number: 'number', string: 'string', array: 'array', object: 'object' })
    const MODEL = Object.freeze({
      unset: '',
      effortless: null,
      catalog: Object.freeze({ loading: 'loading', ready: 'ready', failed: 'failed' }),
      /** DSH's remote session face (`dsh-api-session-controller`, all supported SDKs), looked up via `ctx.get`. */
      remoteSession: 'remote.session',
      providerField: 'provider',
      modelField: 'model',
      effortField: 'reasoningEffort',
      routeSeparator: ' / ',
    })
    const OP_SET = 'set'
    /** ConfigFormSnapshot.status while the namespace is not served to this client. */
    const UNAVAILABLE = 'unavailable'
    const ROLE = Object.freeze({ status: 'status', alert: 'alert' })
    /** DSH Button props of the list editor: Add and Remove are outlined, Discard ghost, Save primary. */
    const BUTTON = Object.freeze({ type: 'button', size: 'sm', variant: Object.freeze({ add: 'outline', remove: 'outline', discard: 'ghost', save: 'primary' }) })
    /** Heading levels: the card's title, and a list's title under the row page's or the card's heading. */
    const HEADING = Object.freeze({ card: 'h2', rowList: 'h4', cardList: 'h3' })
    /** useWrite's states: one write at a time, and whether the last one was refused. */
    const WRITE = Object.freeze({ idle: Object.freeze({ busy: false, failed: false }), busy: Object.freeze({ busy: true, failed: false }), failed: Object.freeze({ busy: false, failed: true }) })
    /** A label's dictionary key: `field.<field>`, and `field.<list>.<item field>` inside a list. */
    const LABEL_PREFIX = 'field.'
    const PATH_SEPARATOR = '.'
    const SUMMARY_PREFIX = 'summary.'
    /** DSH's theme tokens and its settings-field type steps (12/18 captions), as dsh-agent-connector's page uses them. */
    const STYLE = Object.freeze({
      page: Object.freeze({ display: 'grid', gap: '24px' }),
      list: Object.freeze({ display: 'grid', gap: '8px' }),
      select: Object.freeze({
        boxSizing: 'border-box', width: '100%', height: '34px', padding: '0 12px', border: '.5px solid var(--dsw-alias-border-l4)',
        borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-layer-3)', font: 'var(--dsw-font-xs-13)', color: 'var(--dsw-alias-label-primary)',
      }),
      title: Object.freeze({ margin: 0, fontSize: '13px', fontWeight: 500 }),
      caption: Object.freeze({ margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' }),
      error: Object.freeze({ margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)' }),
      item: Object.freeze({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }),
      // A grid cell, so DSH's Input stretches to it (as dsh-agent-connector's page lays its inputs out).
      itemField: Object.freeze({ flex: '1 1 160px', minWidth: 0, display: 'grid' }),
      actions: Object.freeze({ display: 'flex', justifyContent: 'flex-end', gap: '8px' }),
    })
    // Match the enclosing cards and wrapping inputs used by the Connector editor.
    const CARD = Object.freeze({
      frame: Object.freeze({ display: 'grid', minWidth: 0, gap: '12px', padding: '16px', border: '.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-layer-1)' }),
      heading: Object.freeze({ margin: 0, fontSize: '14px', lineHeight: '20px', fontWeight: 500 }),
      body: Object.freeze({ display: 'grid', gap: '12px', minWidth: 0 }),
      fields: Object.freeze({ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' }),
      listItem: Object.freeze({ display: 'grid', gap: '8px', minWidth: 0, padding: '12px', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-layer-2)' }),
      itemField: Object.freeze({ minWidth: 0, display: 'grid', gap: '4px' }),
      addActions: Object.freeze({ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '8px' }),
    })
    const FORM_WORDS = Object.freeze(['unavailable', 'readOnly', 'saveFailed', 'save', 'saving'])
    /**
     * A list's rules its schema cannot state, checked before Save so the page does not save a list
     * the member's apply refuses (a refused apply fails the row, and a failed row has no page). The
     * adapter's servers (dsh-connector-adapter index.js serverSpecs, src/connector-check.js
     * isAllowedServerUrl, src/constants.js SERVER_URL): one entry per serverName, and a URL that is
     * https, or http on a loopback host. A browser file cannot import them: keep in step with those.
     */
    const LIST_RULES = Object.freeze({
      servers: Object.freeze({
        unique: 'serverName',
        url: Object.freeze({ field: 'url', secure: 'https:', loopback: 'http:', loopbackHosts: Object.freeze(['127.0.0.1', '[::1]', 'localhost']) }),
      }),
    })
    /** The message key of each list rule a draft breaks (LIST_RULES), beside the schema's `invalid`. */
    const RULE_WORD = Object.freeze({ unique: 'invalid.unique', url: 'invalid.url' })

    const en = {
      'heading.adapter': 'Adapter',
      'heading.watchdog': 'Watchdog',
      'summary.dsh-connector-adapter': 'Signs this DSH in to other DSHs\' connectors.',
      'summary.dsh-connector-watchdog': 'Supervises managed sessions for their managers.',
      'field.clientMetadataUrl': 'Client metadata URL',
      'field.servers': 'Connectors to sign in to',
      'field.servers.serverName': 'Server name',
      'field.servers.url': 'MCP URL',
      'field.model': 'Watchdog model',
      'field.minCheckIntervalSeconds': 'Patrol interval (seconds)',
      'field.readMaxMessages': 'Messages read per judgement',
      'field.readMaxBytes': 'Bytes read per judgement',
      'field.checkTimeoutSeconds': 'Judgement time limit (seconds)',
      modelDisabled: 'Disabled (no model selected)',
      modelInherited: 'Use inherited model ({model})',
      modelEffort: '{model} · {effort}',
      modelLoading: 'Loading available models…',
      modelNone: 'No model is configured in this DSH yet.',
      modelFailed: 'Available models could not be read.',
      modelSaveFailed: 'The model was not saved.',
      unavailable: 'This component is not loaded, so it cannot be configured right now.',
      readOnly: 'This deployment stores settings read-only.',
      save: 'Save',
      saving: 'Saving…',
      saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
      overridden: 'Set',
      reset: 'Reset',
      invalid: 'Not a valid value.',
      'invalid.unique': 'Each entry needs its own name.',
      'invalid.url': 'Use an https URL, or http only on this computer (localhost, 127.0.0.1 or [::1]).',
      add: 'Add',
      remove: 'Remove',
      discard: 'Discard',
    }
    const zh = {
      'heading.adapter': '适配器',
      'heading.watchdog': 'Watchdog',
      'summary.dsh-connector-adapter': '让此 DSH 登录其他 DSH 的 connector。',
      'summary.dsh-connector-watchdog': '为管理者监督其管理的会话。',
      'field.clientMetadataUrl': '客户端元数据地址',
      'field.servers': '要登录的 connector',
      'field.servers.serverName': '服务器名称',
      'field.servers.url': 'MCP 地址',
      'field.model': 'Watchdog 模型',
      'field.minCheckIntervalSeconds': '巡查间隔（秒）',
      'field.readMaxMessages': '每次判断读取的消息数',
      'field.readMaxBytes': '每次判断读取的字节数',
      'field.checkTimeoutSeconds': '判断时限（秒）',
      modelDisabled: '未配置（停用 Watchdog）',
      modelInherited: '使用继承的模型（{model}）',
      modelEffort: '{model} · {effort}',
      modelLoading: '正在读取可用模型…',
      modelNone: '此 DSH 还没有配置模型。',
      modelFailed: '无法读取可用模型。',
      modelSaveFailed: '模型没有保存。',
      unavailable: '该组件当前未加载，暂时无法配置。',
      readOnly: '本部署的设置为只读。',
      save: '保存',
      saving: '保存中…',
      saveFailed: '本部署没有接受这些值，已保留供你修改。',
      overridden: '已设置',
      reset: '重置',
      invalid: '不是有效的值。',
      'invalid.unique': '每个条目需要各自的名称。',
      'invalid.url': '请使用 https 地址；http 仅限本机（localhost、127.0.0.1 或 [::1]）。',
      add: '添加',
      remove: '移除',
      discard: '放弃',
    }

    /** A field's label: its dictionary entry, else its own name (a field added since has no entry yet). */
    const labelOf = (t, path) => {
      const key = LABEL_PREFIX + path.join(PATH_SEPARATOR)
      return Object.hasOwn(en, key) ? t(key) : path[path.length - 1]
    }
    const hintOf = (node) => (typeof node.meta?.description === 'string' ? node.meta.description : undefined)
    const isList = (node) => node.type === SCHEMA.array && node.inner?.type === SCHEMA.object
    const isModelField = (node) => node.type === SCHEMA.object
      && node.dict?.[MODEL.providerField]?.type === SCHEMA.string
      && node.dict?.[MODEL.modelField]?.type === SCHEMA.string
    const useSnapshot = (source) => React.useSyncExternalStore((listener) => source.subscribe(listener), () => source.getSnapshot())
    const storedModel = (value) => {
      if (value === null || typeof value !== 'object') return undefined
      const [provider, model, effort] = [MODEL.providerField, MODEL.modelField, MODEL.effortField]
        .map((key) => (typeof value[key] === 'string' ? value[key].trim() : ''))
      if (provider === '' || model === '') return undefined
      return { [MODEL.providerField]: provider, [MODEL.modelField]: model, ...(effort === '' ? {} : { [MODEL.effortField]: effort }) }
    }
    const modelChoiceValue = (selection) => (selection === undefined ? MODEL.unset
      : JSON.stringify([selection[MODEL.providerField], selection[MODEL.modelField], selection[MODEL.effortField] ?? MODEL.effortless]))
    const fallbackModelLabel = (selection, t) => {
      const base = selection[MODEL.providerField] + MODEL.routeSeparator + selection[MODEL.modelField]
      return selection[MODEL.effortField] === undefined ? base : t('modelEffort', { model: base, effort: selection[MODEL.effortField] })
    }
    function modelChoices(catalog, t) {
      return (catalog?.groups ?? []).flatMap((group) => (group.models ?? []).flatMap((entry) => {
        const base = { [MODEL.providerField]: group.id, [MODEL.modelField]: entry.id }
        const label = group.name + MODEL.routeSeparator + entry.name
        const efforts = entry.reasoning?.efforts ?? []
        const of = (selection, text) => ({ value: modelChoiceValue(selection), label: text, selection })
        return efforts.length === 0 ? [of(base, label)] : efforts.map((effort) => of({ ...base, [MODEL.effortField]: effort.id }, t('modelEffort', { model: label, effort: effort.name })))
      }))
    }
    const parseUrl = (text) => { try { return new URL(text) } catch { return undefined } }
    const allowedUrl = (rule, text) => {
      const url = parseUrl(text)
      return url !== undefined && (url.protocol === rule.secure || (url.protocol === rule.loopback && rule.loopbackHosts.includes(url.hostname)))
    }
    /**
     * The items a list's own rules refuse (LIST_RULES): `{index: {field: word}}`, empty when it passes.
     * An empty name is the schema's to refuse (its pattern), so uniqueness compares filled names only;
     * the first entry of a name stays valid and each later one is marked (one pass over the list).
     * The URL is checked even when empty: the schema's `required` accepts '', which the member's
     * apply refuses (isAllowedServerUrl('') is false).
     */
    function ruleProblems(field, items) {
      const rule = LIST_RULES[field]
      const problems = {}
      if (rule === undefined) return problems
      const mark = (index, name, word) => { (problems[index] ??= {})[name] = word }
      const seen = new Set()
      items.forEach((item, index) => {
        const value = item?.[rule.unique]
        if (value && seen.has(value)) mark(index, rule.unique, RULE_WORD.unique)
        else if (value) seen.add(value)
        if (!allowedUrl(rule.url, item?.[rule.url.field] ?? '')) mark(index, rule.url.field, RULE_WORD.url)
      })
      return problems
    }

    const caption = (text, role) => (text === undefined ? null : h('p', { style: STYLE.caption, role }, text))
    const alert = (text) => h('p', { style: STYLE.error, role: ROLE.alert }, text)

    /**
     * Where an editor is drawn. EditorLayout holds what both placements share: the action row and
     * an unframed body with plain fields and no hints. RowLayout is the Plugins row's compact page
     * (plugins.row.config): schema descriptions as hints and a list item's inputs in one wrapping
     * line. CardLayout is Fishball's settings card (fishball.settings.editor): the editor framed under
     * its heading, fields in a grid with visible labels, Add apart from Discard and Save.
     */
    class EditorLayout {
      hint() { return undefined }
      inputHints() { return {} }
      frame(body) { return body }
      fields(fields) { return fields }
      actions(...buttons) { return h('div', { style: STYLE.actions }, ...buttons) }
      listActions(...buttons) { return this.actions(...buttons) }
    }
    class RowLayout extends EditorLayout {
      get listTitle() { return HEADING.rowList }
      get bodyStyle() { return STYLE.page }
      hint(node) { return hintOf(node) }
      inputHints(label, inner) { return { placeholder: label, title: hintOf(inner) } }
      itemField(key, label, input) { return h('span', { key, style: STYLE.itemField }, input) }
      item(props, fields, remove) { return h('div', { ...props, style: STYLE.item }, ...fields, remove) }
    }
    class CardLayout extends EditorLayout {
      get listTitle() { return HEADING.cardList }
      get bodyStyle() { return CARD.body }
      frame(body, heading, id) { return h('section', { style: CARD.frame, 'aria-labelledby': id }, h(HEADING.card, { id, style: CARD.heading }, heading), body) }
      fields(fields) { return [h('div', { style: CARD.fields }, ...super.fields(fields))] }
      itemField(key, label, input) { return h('label', { key, style: CARD.itemField }, label, input) }
      item(props, fields, remove) { return h('div', { ...props, style: CARD.listItem }, ...this.fields(fields), this.actions(remove)) }
      listActions(add, ...rest) { return h('div', { style: CARD.addActions }, add, super.listActions(...rest)) }
    }
    const LAYOUT = Object.freeze({ row: Object.freeze(new RowLayout()), card: Object.freeze(new CardLayout()) })

    /**
     * One namespace's page parts, built from one served schema: the staged form over its number and
     * string fields, and its lists. Each group keeps schema order; the lists come after the form,
     * because DSH's SettingsForm draws its Save after its children, so a list (with its own Save)
     * placed among them would put two Saves in one block, the form's far below its fields.
     */
    function buildForm(ctx, rowId, schema) {
      const scope = ctx.configForms.get(rowId)
      const fields = Object.entries(schema.dict ?? {})
      // A text field whose draft the field's own schema refuses (bounds, whole number, pattern)
      // is invalid, so DSH's form blocks Save instead of sending what the Host would refuse.
      const checked = (spec, node) => ({ ...spec, parse: (text) => {
        const write = spec.parse(text)
        return write?.kind === OP_SET && ctx.settingsSchema.validate(node, write.value) !== undefined ? undefined : write
      } })
      const values = fields.filter(([, node]) => node.type === SCHEMA.number || node.type === SCHEMA.string)
      const specs = values.map(([field, node]) => checked((node.type === SCHEMA.number ? settingsNumberField : settingsTextField)(field), node))
      const model = new SettingsFormModel(scope, specs)
      const store = model.bind(() => ({ ...model.shell(), fields: Object.fromEntries(values.map(([field]) => [field, model.field(field)])) }))
      return {
        scope, model, store, actions: model.actions(),
        models: fields.filter(([, node]) => isModelField(node)),
        values,
        lists: fields.filter(([, node]) => isList(node)),
      }
    }

    /**
     * One control's own immediate write (a model pick, a list Save): busy while it runs, failed when
     * the Host refused it or the transport threw. `run` resolves true only for an accepted write
     * settling while the control is still mounted; an unmounted control's state is left alone.
     */
    function useWrite() {
      const [state, setState] = React.useState(WRITE.idle)
      const mounted = React.useRef(true)
      React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
      const run = async (write) => {
        setState(WRITE.busy)
        let accepted = false
        try { accepted = await write() } catch { accepted = false }
        if (mounted.current) setState(accepted ? WRITE.idle : WRITE.failed)
        return mounted.current && accepted
      }
      return { ...state, run, clear: () => setState((now) => (now.failed ? WRITE.idle : now)) }
    }

    /**
     * A dedicated model selector (Watchdog's `model` field): a native select over DSH's live model
     * catalog (`remote.session.modelCatalog`), defaulting to unset (disabled). Selecting a model
     * writes `{provider, model, reasoningEffort?}` immediately; choosing the empty option unsets it.
     * An unset field re-inherits the composition layer (ConfigForm.unset), so while that layer
     * (`snapshot.base`) holds a model the empty option says it brings that model back instead of
     * claiming to disable Watchdog. Disabling over an inherited model needs an "off" value Watchdog
     * has not agreed to, so none is written here.
     */
    function ModelField({ ctx, t, scope, field, node, disabled, layout }) {
      const snapshot = useSnapshot(scope)
      const [catalog, setCatalog] = React.useState({ status: MODEL.catalog.loading })
      const write = useWrite()
      const id = React.useId()
      React.useEffect(() => {
        let live = true
        // Looked up by name instead of injected: if remote.session is unavailable, the settings
        // page still opens with the catalog-failed note instead of hiding the row's other settings.
        Promise.resolve().then(() => ctx.get(MODEL.remoteSession).modelCatalog()).then((answer) => {
          if (live) setCatalog(answer?.ok === true ? { status: MODEL.catalog.ready, value: answer.value } : { status: MODEL.catalog.failed })
        }, () => { if (live) setCatalog({ status: MODEL.catalog.failed }) })
        return () => { live = false }
      }, [])
      const choices = catalog.status === MODEL.catalog.ready ? modelChoices(catalog.value, t) : []
      const saved = storedModel(snapshot.value?.[field])
      const current = modelChoiceValue(saved)
      const inherited = storedModel(snapshot.base?.[field])
      const labelOfModel = (selection) => choices.find((entry) => entry.value === modelChoiceValue(selection))?.label ?? fallbackModelLabel(selection, t)
      const pick = (value) => {
        if (write.busy) return
        const choice = choices.find((entry) => entry.value === value)
        if (value !== MODEL.unset && choice === undefined) return
        void write.run(() => (choice === undefined ? scope.unset(field) : scope.set(field, choice.selection)))
      }
      const note = catalog.status === MODEL.catalog.loading ? t('modelLoading')
        : catalog.status === MODEL.catalog.failed ? t('modelFailed')
        : choices.length === 0 ? t('modelNone')
        : undefined
      return h('section', { style: STYLE.list, 'data-amenities-model': field },
        h('label', { style: STYLE.title, htmlFor: id }, labelOf(t, [field])),
        h('select', {
          id, style: STYLE.select, value: current, disabled: disabled || write.busy, 'data-amenities-model-select': field,
          onChange: (event) => pick(event.target.value),
        },
          h('option', { value: MODEL.unset }, inherited === undefined ? t('modelDisabled') : t('modelInherited', { model: labelOfModel(inherited) })),
          // A saved model missing from the current catalog stays shown so the select never pretends it is unset.
          saved !== undefined && !choices.some((entry) => entry.value === current) ? h('option', { value: current }, labelOfModel(saved)) : null,
          choices.map((entry) => h('option', { key: entry.value, value: entry.value }, entry.label))),
        caption(layout.hint(node)),
        caption(note, ROLE.status),
        write.failed ? alert(t('modelSaveFailed')) : null)
    }

    /**
     * A list of objects (the adapter's servers): each item's string fields, Add, Remove, and one
     * Save writing the whole list, fenced by the revision read when editing began, so a list
     * changed elsewhere meanwhile refuses the save instead of being overwritten. Save waits until
     * the list is valid under its schema and its own rules (LIST_RULES); a refused save keeps the draft.
     */
    function ListField({ ctx, t, scope, field, node, disabled, layout }) {
      const snapshot = useSnapshot(scope)
      const [draft, setDraft] = React.useState(null)
      const write = useWrite()
      const baseId = React.useId()
      const saved = Array.isArray(snapshot.value?.[field]) ? snapshot.value[field] : []
      const items = draft?.items ?? saved
      const itemFields = Object.entries(node.inner.dict ?? {})
      const stage = (change) => {
        write.clear()
        setDraft((current) => ({ items: change([...(current?.items ?? saved)]), revision: current?.revision ?? snapshot.revision }))
      }
      const problems = ruleProblems(field, items)
      const broken = [...new Set(Object.values(problems).flatMap((item) => Object.values(item)))]
      const invalid = draft !== null && (ctx.settingsSchema.validate(node, draft.items) !== undefined || broken.length > 0)
      const save = async () => {
        if (await write.run(() => scope.mutate([{ op: OP_SET, path: [field], value: draft.items }], draft.revision))) setDraft(null)
      }
      const off = disabled || write.busy
      const listButton = (variant, disabled, onClick, word) => h(Button, { type: BUTTON.type, size: BUTTON.size, variant, disabled, onClick }, t(word))
      const add = listButton(BUTTON.variant.add, off, () => stage((next) => [...next, Object.fromEntries(itemFields.map(([name]) => [name, '']))]), 'add')
      const discard = draft === null ? null : listButton(BUTTON.variant.discard, write.busy, () => { setDraft(null); write.clear() }, 'discard')
      const submit = draft === null ? null : listButton(BUTTON.variant.save, off || invalid, () => void save(), write.busy ? 'saving' : 'save')
      return h('section', { style: STYLE.list, 'data-amenities-list': field },
        h(layout.listTitle, { style: STYLE.title }, labelOf(t, [field])),
        caption(layout.hint(node)),
        ...items.map((item, index) => layout.item({ key: index, 'data-amenities-list-item': index },
          itemFields.map(([name, inner]) => {
            const label = labelOf(t, [field, name])
            return layout.itemField(name, label, h(Input, {
              id: baseId + index + name, 'aria-label': label, ...layout.inputHints(label, inner),
              value: typeof item?.[name] === 'string' ? item[name] : '', disabled: off, 'aria-invalid': problems[index]?.[name] !== undefined,
              onChange: (event) => stage((next) => { next[index] = { ...next[index], [name]: event.target.value }; return next }),
            }))
          }),
          listButton(BUTTON.variant.remove, off, () => stage((next) => { next.splice(index, 1); return next }), 'remove'))),
        layout.listActions(add, discard, submit),
        invalid ? alert(broken.length > 0 ? broken.map((word) => t(word)).join(' ') : t('invalid')) : null,
        write.failed ? alert(t('saveFailed')) : null)
    }

    function stableSchema({ uid, refs, ...rest }) {
      if (!refs) return rest
      // DSH rebuilds its Schemastery projection on every describe(). Follow the public
      // envelope's edges and number them by traversal, so a new transport uid is not a
      // schema change. Do not rewrite numbers in rule metadata (e.g. defaults or limits).
      const ids = new Map()
      const nodes = []
      const visit = (id) => {
        if (ids.has(id)) return ids.get(id)
        const index = nodes.length
        ids.set(id, index)
        nodes.push(null)
        const { dict, list, inner, sKey, ...node } = refs[id]
        nodes[index] = {
          ...node,
          dict: dict && Object.fromEntries(Object.entries(dict).map(([field, child]) => [field, visit(child)])),
          list: list?.map(visit),
          inner: inner === undefined ? undefined : visit(inner),
          sKey: sKey === undefined ? undefined : visit(sKey),
        }
        return index
      }
      const root = visit(uid)
      return { uid: root, refs: Object.fromEntries(nodes.entries()) }
    }

    function MemberEditor({ ctx, t, rowId, heading, layout }) {
      useSnapshot(ctx.locale)
      const mirrored = useSnapshot(ctx.configForms.describe())
      const titleId = React.useId()
      const served = mirrored.view?.namespaces.find((view) => view.ns === rowId)
      const schemaKey = served === undefined ? undefined : JSON.stringify(stableSchema(served.schema))
      const body = schemaKey === undefined ? caption(t('unavailable'), ROLE.status)
        : h(MountedForm, { key: schemaKey, ctx, t, rowId, schemaKey, layout })
      return layout.frame(body, t(heading), titleId)
    }

    function MountedForm({ ctx, t, rowId, schemaKey, layout }) {
      const [form, setForm] = React.useState(null)
      const baseId = React.useId()
      // Only the revisioned ConfigForms scope is shared. A mounted editor owns its drafts and
      // subscriptions, so closing one placement cannot carry edits into the other.
      React.useEffect(() => {
        const next = buildForm(ctx, rowId, ctx.settingsSchema.rehydrate(JSON.parse(schemaKey)))
        setForm(next)
        return () => next.model.dispose()
      }, [ctx, rowId, schemaKey])
      return form === null ? null : h(RowForm, { ctx, t, form, baseId, layout })
    }

    function RowSummary({ ctx, t, rowId }) {
      useSnapshot(ctx.locale)
      return t(SUMMARY_PREFIX + rowId)
    }

    function RowForm({ ctx, t, form, baseId, layout }) {
      const state = useSnapshot(form.store)
      const disabled = !state.writable || state.saving
      const labels = Object.fromEntries(FORM_WORDS.map((word) => [word, t(word)]))
      const available = state.available && form.scope.getSnapshot().status !== UNAVAILABLE
      // Model selectors and lists write on their own; DSH's form shows the unavailable line itself.
      const own = (Component) => ([field, node]) => h(Component, { key: field, ctx, t, scope: form.scope, field, node, disabled: !state.writable, layout })
      const fields = form.values.map(([field, node]) => h('div', { key: field, 'data-amenities-setting': field },
        h(SettingsValueField, {
          id: baseId + field, label: labelOf(t, [field]), hint: layout.hint(node), numeric: node.type === SCHEMA.number,
          ...state.fields[field], overriddenLabel: t('overridden'), resetLabel: t('reset'), invalidLabel: t('invalid'), disabled,
          onEdit: (text) => form.actions.edit(field, text), onReset: () => form.actions.resetField(field),
        })))
      return h('div', { style: layout.bodyStyle, 'data-amenities-settings': true },
        // Model fields sit above the form so Watchdog's enable/model choice is the first control.
        available ? form.models.map(own(ModelField)) : null,
        h(SettingsForm, { labels, state, onSave: form.actions.save, onDiscard: form.actions.discard }, ...layout.fields(fields)),
        available ? form.lists.map(own(ListField)) : null)
    }

    function amenitiesPart(bundleId) {
      const standalone = bundleId === STANDALONE
      const locale = standalone ? PART.standaloneLocale : PART.embeddedLocale
      return {
        name: bundleId + ': amenities settings',
        inject: [...PART.inject],
        apply(ctx) {
          const t = ctx.locale.bind(locale)
          /** Registers one entry in slot `name` while it is injected; returns its disposer. */
          const fill = (name, options, render) => ctx.slots.inject(name, () => ctx.slots.register({ name, locale, ...options }, render))
          ctx.effect(() => ctx.locale.register(locale, { en, zh }), bundleId + PART.effect.locale)
          for (const { id: rowId, order, heading } of PART.rows) {
            // Only the owning namespace gates an editor; either row can be installed on its own.
            ctx.effect(() => ctx.configForms.whileServed([rowId], () => {
              const editor = (layout) => h(MemberEditor, { ctx, t, rowId, heading, layout })
              const rowOff = fill(PART.slot.row, { key: bundleId + PART.rowKeySeparator + rowId },
                ({ view }) => (view === PART.summaryView ? h(RowSummary, { ctx, t, rowId }) : editor(LAYOUT.row)))
              const editorOff = fill(PART.slot.editor, {
                id: rowId, order, label: () => t(heading), priority: standalone ? PART.priority.standalone : PART.priority.embedded,
              }, () => editor(LAYOUT.card))
              return () => { editorOff(); rowOff() }
            }), bundleId + PART.effect.page + rowId)
          }
        },
      }
    }

    return { amenitiesPart }
  },
})
