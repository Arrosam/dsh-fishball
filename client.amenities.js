// Generated from dsh-connector/packages/dsh-connector/client.amenities.js; run node scripts/client-stamps.mjs.
/**
 * The settings card of the connector's bundled member, dsh-connector-adapter, which has no browser code of
 * its own (docs/design/settings-redesign: Advanced → Adapter). One card, drawn with the settings kit, serves
 * both places: the connector's own settings page (client.js asks `memberCards` for it) and the member's
 * Plugins Configure page (`plugins.row.config`, registered here). dsh-connector-watchdog and its cards were
 * removed (the owner, PS1-ADVISOR, 2026-12-22). dsh-agent-connector's client starts this part; the root bundle ships a generated copy under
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
      row: Object.freeze({ adapter: 'dsh-connector-adapter' }),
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
    /**
     * The member's settings as its row serves them (dsh-connector-adapter index.js Config and src/constants.js
     * SERVER_NAME_PATTERN). A browser file cannot import them: keep in step with those.
     */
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
    }
    const zh = {
      'field.servers.serverName': '服务器名称',
      'field.servers.url': 'MCP 地址',
      'invalid.unique': '每个条目需要各自的名称。',
      invalid: '不是有效的值。',
      saveFailed: '本部署没有接受这些值，已保留供你修改。',
      'summary.dsh-connector-adapter': '让此 DSH 登录其他 DSH 的 connector。',
    }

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
     * The card, bound to one kit and one dictionary namespace (registered here, under `locale`): Adapter
     * (client metadata URL and the connectors to sign in to). It is one staged card; Save writes its
     * fields in one mutate.
     */
    function memberCards(ctx, kit, locale) {
      ctx.effect(() => ctx.locale.register(locale, { en, zh }), locale + PART.effect.locale)
      const t = ctx.locale.bind(locale)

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

      return Object.freeze({ Adapter: AdapterCard, t })
    }

    /** The member's Plugins Configure page, for the connector's own bundle or the root bundle. */
    function amenitiesPart(bundleId, kitModule) {
      const locale = PART.locale[bundleId] ?? bundleId + '-amenities'
      return {
        name: bundleId + ': amenities settings',
        inject: [...PART.inject],
        apply(ctx) {
          const kit = kitModule.settingsKit(ctx, locale + PART.kitSuffix)
          const cards = memberCards(ctx, kit, locale)
          const pages = { [PART.row.adapter]: cards.Adapter }
          for (const [rowId, Cards] of Object.entries(pages)) {
            // Only the owning namespace gates a page; the member can be installed on its own.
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
