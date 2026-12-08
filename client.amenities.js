// Generated from dsh-connector/packages/dsh-connector/client.amenities.js; run node scripts/client-stamps.mjs.
/**
 * The settings cards of the connector's bundled members, dsh-connector-adapter and dsh-connector-watchdog,
 * which have no browser code of their own (docs/design/settings-redesign: Connector → Watchdog and Advanced →
 * Adapter). One set of cards, drawn with the settings kit, serves both places: the connector's own settings page
 * (client.js asks `memberCards` for them) and each member's Plugins Configure page (`plugins.row.config`,
 * registered here). dsh-agent-connector's client starts this part; the root bundle ships a generated copy under
 * its own loader id (scripts/client-stamps.mjs).
 */
globalThis.__ModuleLoader__?.load({
  id: 'dsh-fishball-bundle',
  chunk: 'client.amenities.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const PART = Object.freeze({
      inject: Object.freeze(['slots', 'locale', 'configForms']),
      row: Object.freeze({ adapter: 'dsh-connector-adapter', watchdog: 'dsh-connector-watchdog' }),
      rowKeySeparator: '#',
      // No plugins.bundle.config entry: that key is the host bundle's own page.
      slot: 'plugins.row.config',
      summaryView: 'summary',
      // Own dictionaries and kit namespaces per origin, never the connector's or the bundle's page namespaces.
      locale: Object.freeze({ 'dsh-agent-connector': 'dsh-agent-connector-amenities', 'dsh-fishball-bundle': 'dsh-fishball-bundle-amenities' }),
      kitSuffix: '-kit',
      effect: Object.freeze({ locale: ': locale', page: ': settings page ' }),
    })
    const OP = Object.freeze({ set: 'set', unset: 'unset' })
    const FORM = Object.freeze({ loading: 'loading', unavailable: 'unavailable' })
    /** The design's empty choice of a model with no default (mockup.js sel(['—', …])). */
    const NO_MODEL = '—'
    /**
     * The members' settings as their rows serve them (amenities/watchdog src/config.js LIMITS and SUPERVISE_SETTING;
     * dsh-connector-adapter index.js Config and src/constants.js SERVER_NAME_PATTERN). A browser file cannot import
     * them: keep in step with those.
     */
    const WATCHDOG = Object.freeze({
      model: 'model', superviseAll: 'superviseAllStarts', defaultScope: 'defaultScope',
      limits: Object.freeze([
        Object.freeze({ field: 'minCheckIntervalSeconds', k: 'cn.wd.patrol', min: 60, max: 86400, defaultValue: 1740, unit: 's' }),
        Object.freeze({ field: 'checkTimeoutSeconds', k: 'cn.wd.judgeTime', min: 30, max: 900, defaultValue: 120, unit: 's' }),
        Object.freeze({ field: 'readMaxMessages', k: 'cn.wd.msgs', min: 1, max: 100, defaultValue: 8 }),
        Object.freeze({ field: 'readMaxBytes', k: 'cn.wd.bytes', min: 1024, max: 1048576, defaultValue: 8192 }),
        Object.freeze({ field: 'judgeReasonMaxChars', k: 'cn.wd.reasonChars', min: 100, max: 1500, defaultValue: 1000 }),
      ]),
    })
    const ADAPTER = Object.freeze({
      metadataUrl: 'clientMetadataUrl', servers: 'servers',
      item: Object.freeze({ name: 'serverName', url: 'url' }),
      namePattern: /^[A-Za-z0-9_-]{1,32}$/,
    })
    /** The shipped words these cards still use; every other word is the kit's copy. */
    const en = {
      'field.servers.serverName': 'Server name',
      'field.servers.url': 'MCP URL',
      'invalid.unique': 'Each entry needs its own name.',
      invalid: 'Not a valid value.',
      saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
      'summary.dsh-connector-adapter': 'Signs this DSH in to other DSHs\' connectors.',
      'summary.dsh-connector-watchdog': 'Supervises managed sessions for their managers.',
    }
    const zh = {
      'field.servers.serverName': '服务器名称',
      'field.servers.url': 'MCP 地址',
      'invalid.unique': '每个条目需要各自的名称。',
      invalid: '不是有效的值。',
      saveFailed: '本部署没有接受这些值，已保留供你修改。',
      'summary.dsh-connector-adapter': '让此 DSH 登录其他 DSH 的 connector。',
      'summary.dsh-connector-watchdog': '为管理者监督其管理的会话。',
    }

    const isObject = (node) => node !== null && typeof node === 'object'
    /** A complete saved model, or undefined (an incomplete one reads as unset, as the member does). */
    const storedModel = (value) => (isObject(value) && typeof value.provider === 'string' && value.provider !== '' && typeof value.model === 'string' && value.model !== ''
      ? { provider: value.provider, model: value.model, ...(typeof value.reasoningEffort === 'string' && value.reasoningEffort !== '' ? { reasoningEffort: value.reasoningEffort } : {}) }
      : undefined)
    /** One op for a field: '' or undefined clears it (the member's default comes back). */
    const op = (field, value) => (value === '' || value === undefined ? { op: OP.unset, path: [field] } : { op: OP.set, path: [field], value })

    /** A member row's form: its live snapshot, the card state it implies, and one revision-fenced write. */
    function useMemberForm(ctx, rowId) {
      const form = ctx.configForms.get(rowId)
      const snapshot = React.useSyncExternalStore((listener) => form.subscribe(listener), () => form.getSnapshot())
      const state = snapshot.status === FORM.unavailable ? 'unavailable' : snapshot.status === FORM.loading || snapshot.value === undefined ? 'loading'
        : snapshot.writable ? undefined : 'readonly'
      const write = async (ops) => {
        if (ops.length === 0) return true
        try { return Boolean(await form.mutate(ops, snapshot.revision)) } catch { return false }
      }
      return { value: snapshot.value ?? {}, state, disabled: state !== undefined, write }
    }

    /**
     * The cards, bound to one kit and one dictionary namespace (registered here, under `locale`): Watchdog
     * (judge model, supervise all starts, default scope; its limits) and Adapter (client metadata URL and the
     * connectors to sign in to). Each card is one staged card; Save writes its fields in one mutate.
     */
    function memberCards(ctx, kit, locale) {
      ctx.effect(() => ctx.locale.register(locale, { en, zh }), locale + PART.effect.locale)
      const t = ctx.locale.bind(locale)

      function WatchdogCard() {
        const member = useMemberForm(ctx, PART.row.watchdog)
        const saved = {
          model: JSON.stringify(storedModel(member.value[WATCHDOG.model]) ?? null),
          all: String(member.value[WATCHDOG.superviseAll] === true),
          scope: typeof member.value[WATCHDOG.defaultScope] === 'string' ? member.value[WATCHDOG.defaultScope] : '',
        }
        const staged = kit.useStaged({
          id: 'cn.card.watchdog', values: saved,
          save: async (draft) => {
            const ops = []
            if (draft.model !== saved.model) ops.push(op(WATCHDOG.model, JSON.parse(draft.model) ?? undefined))
            if (draft.all !== saved.all) ops.push(op(WATCHDOG.superviseAll, draft.all === String(true)))
            if (draft.scope !== saved.scope) ops.push(op(WATCHDOG.defaultScope, draft.scope))
            return (await member.write(ops)) || { scope: t('saveFailed') }
          },
        })
        return h(kit.Card, { k: 'cn.card.watchdog', state: member.state, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, 'data-dsh-connector-watchdog': true },
          h(kit.ModelRows, { k: 'cn.wd.model', effortKey: 'fb.effort', value: JSON.parse(staged.draft.model) ?? undefined, unsetLabel: NO_MODEL, disabled: member.disabled,
            onChange: (selection) => staged.edit('model', JSON.stringify(selection ?? null)) }),
          h(kit.Row, { k: 'cn.wd.superviseAll' }, h(kit.Line, null, h(kit.Switch, { checked: staged.draft.all === String(true), label: kit.copy.label('cn.wd.superviseAll'), disabled: member.disabled,
            onChange: (on) => staged.edit('all', String(on)) }))),
          h(kit.StagedRow, { k: 'cn.wd.defaultScope', staged, field: 'scope', inputProps: { placeholder: kit.copy.word('notSet'), disabled: member.disabled } }))
      }

      function WatchdogLimitsCard() {
        const member = useMemberForm(ctx, PART.row.watchdog)
        const text = (limit) => (Number.isSafeInteger(member.value[limit.field]) ? String(member.value[limit.field]) : String(limit.defaultValue))
        const saved = Object.fromEntries(WATCHDOG.limits.map((limit) => [limit.field, text(limit)]))
        const staged = kit.useStaged({
          id: 'cn.card.wdlimits', values: saved,
          rules: Object.fromEntries(WATCHDOG.limits.map((limit) => [limit.field, kit.rules.range(limit.min, limit.max)])),
          save: async (draft) => (await member.write(WATCHDOG.limits.filter((limit) => draft[limit.field] !== saved[limit.field])
            .map((limit) => op(limit.field, Number(draft[limit.field]))))) || { [WATCHDOG.limits[0].field]: t('saveFailed') },
        })
        return h(kit.Card, { k: 'cn.card.wdlimits', state: member.state, dirty: staged.dirty, saved: staged.saved, footer: staged.footer },
          h(kit.Grid, null, WATCHDOG.limits.map((limit) => h(kit.StagedField, { key: limit.field, k: limit.k, staged, field: limit.field, input: kit.NumberInput,
            inputProps: { unit: limit.unit, placeholder: String(limit.defaultValue), disabled: member.disabled, 'data-dsh-connector-watchdog-limit': limit.field } }))))
      }

      /** The adapter's list rules its schema cannot state (one entry per name; https, or http on loopback). */
      function serverProblem(items) {
        const names = new Set()
        for (const item of items) {
          if (!ADAPTER.namePattern.test(item[ADAPTER.item.name])) return t('invalid')
          if (names.has(item[ADAPTER.item.name])) return t('invalid.unique')
          names.add(item[ADAPTER.item.name])
          const failure = kit.rules.mcpUrl(item[ADAPTER.item.url])
          if (failure) return kit.copy.invalid(failure)
        }
        return null
      }

      function AdapterCard() {
        const member = useMemberForm(ctx, PART.row.adapter)
        const savedServers = (Array.isArray(member.value[ADAPTER.servers]) ? member.value[ADAPTER.servers] : [])
          .map((item) => ({ [ADAPTER.item.name]: String(item?.[ADAPTER.item.name] ?? ''), [ADAPTER.item.url]: String(item?.[ADAPTER.item.url] ?? '') }))
        const [servers, setServers] = React.useState(null)
        const [problem, setProblem] = React.useState(null)
        const list = servers ?? savedServers
        const listDirty = servers !== null && JSON.stringify(servers) !== JSON.stringify(savedServers)
        const savedUrl = typeof member.value[ADAPTER.metadataUrl] === 'string' ? member.value[ADAPTER.metadataUrl] : ''
        const staged = kit.useStaged({
          id: 'cn.card.adapter', values: { url: savedUrl }, rules: { url: kit.rules.httpsUrl }, extraDirty: listDirty,
          onDiscard: () => { setServers(null); setProblem(null) },
          save: async (draft) => {
            const trimmed = list.map((item) => ({ [ADAPTER.item.name]: item[ADAPTER.item.name].trim(), [ADAPTER.item.url]: item[ADAPTER.item.url].trim() }))
            const broken = serverProblem(trimmed)
            setProblem(broken)
            if (broken) return false
            const ops = [...(draft.url === savedUrl ? [] : [op(ADAPTER.metadataUrl, draft.url)]), ...(listDirty ? [{ op: OP.set, path: [ADAPTER.servers], value: trimmed }] : [])]
            if (!(await member.write(ops))) return { url: t('saveFailed') }
            setServers(null)
            return true
          },
        })
        const stage = (change) => { setProblem(null); setServers(change([...list])) }
        const field = (index, name, label) => h('div', { key: name, className: kit.css.grow }, h(kit.TextInput, {
          value: list[index][name], 'aria-label': label, disabled: member.disabled,
          onChange: (event) => stage((next) => { next[index] = { ...next[index], [name]: event.target.value }; return next }),
        }))
        return h(kit.Card, { k: 'cn.card.adapter', state: member.state, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, 'data-dsh-connector-adapter': true },
          h(kit.StagedRow, { k: 'cn.adapter.metadataUrl', staged, field: 'url', inputProps: { placeholder: kit.copy.word('notSet'), disabled: member.disabled } }),
          h(kit.Row, { k: 'cn.adapter.signIn' },
            list.length === 0 ? h('span', { className: kit.css.muted }, kit.copy.word('none')) : null,
            list.map((item, index) => h(kit.Line, { key: index, 'data-dsh-connector-adapter-server': index },
              field(index, ADAPTER.item.name, t('field.servers.serverName')),
              field(index, ADAPTER.item.url, t('field.servers.url')),
              h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', disabled: member.disabled, onClick: () => stage((next) => { next.splice(index, 1); return next }) }, kit.copy.word('remove')))),
            h(kit.Line, null, h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', disabled: member.disabled,
              onClick: () => stage((next) => [...next, { [ADAPTER.item.name]: '', [ADAPTER.item.url]: '' }]) }, kit.copy.word('add'))),
            h(kit.FieldError, { text: problem })))
      }

      const Watchdog = () => h(React.Fragment, null, h(WatchdogCard), h(WatchdogLimitsCard))
      return Object.freeze({ Watchdog, Adapter: AdapterCard, t })
    }

    /** The members' Plugins Configure pages, for the connector's own bundle or the root bundle. */
    function amenitiesPart(bundleId, kitModule) {
      const locale = PART.locale[bundleId] ?? bundleId + '-amenities'
      return {
        name: bundleId + ': amenities settings',
        inject: [...PART.inject],
        apply(ctx) {
          const kit = kitModule.settingsKit(ctx, locale + PART.kitSuffix)
          const cards = memberCards(ctx, kit, locale)
          const pages = { [PART.row.adapter]: cards.Adapter, [PART.row.watchdog]: cards.Watchdog }
          for (const [rowId, Cards] of Object.entries(pages)) {
            // Only the owning namespace gates a page; either row can be installed on its own.
            ctx.effect(() => ctx.configForms.whileServed([rowId], () => ctx.slots.inject(PART.slot, () => ctx.slots.register(
              { name: PART.slot, key: bundleId + PART.rowKeySeparator + rowId, locale },
              ({ view }) => (view === PART.summaryView ? cards.t('summary.' + rowId) : h('div', { className: kit.css.page }, h(Cards)))))),
            bundleId + PART.effect.page + rowId)
          }
        },
      }
    }

    return { amenitiesPart, memberCards }
  },
})
