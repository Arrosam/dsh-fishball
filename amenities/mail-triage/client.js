/**
 * fishball-mail-triage's browser half: one staged settings card (docs/design/settings-redesign), drawn in
 * Fishball's settings Add-ons tab (core's add-on slots) and on this row's Plugins Configure page, both backed by
 * one revision-checked owner settings transaction (src/settings.js). The Configure page keeps what the design's
 * card does not show below it: the status details and the review.
 *
 * The card uses the settings kit (client.settings-kit.js, a generated copy of fishball-core's; never edit it here),
 * loaded as a chunk and started as a sub-plugin, as core's own page does.
 */
window.__ModuleLoader__.load({
  id: 'fishball-mail-triage',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ROW = 'fishball-mail-triage'
    const MAIL = Object.freeze({
      kit: './client.settings-kit.js',
      kitNamespace: 'fishball-mail-triage-settings-kit',
      slot: Object.freeze({ row: 'plugins.row.config', addons: Object.freeze(['fishball.settings.addon', 'fishball.plugins.addon']) }),
      /** The design's add-on order: heartbeat, consultant, task board, mail triage. */
      addonOrder: 40,
      pageView: 'page',
      button: Object.freeze({ size: 'sm', variant: 'outline' }),
      card: 'fb.card.mail',
      /** The design's unit symbol for seconds. */
      secondsUnit: 's',
      /** Browser copy of src/config-values.js SETTINGS defaults, shown as placeholders. */
      defaults: Object.freeze({ modelTimeoutSeconds: 120 }),
      /** The staged card's slot for a refusal that belongs to no single field (conflict, invalid, unavailable). */
      form: 'form',
      /** A staged switch or checkbox as text (the kit stages texts): on, or empty. */
      flag: Object.freeze({ on: 'on', off: '' }),
      effect: Object.freeze({ locale: ROW + ': locale', style: ROW + ': style', load: ROW + ': settings kit', page: ROW + ': settings pages', unavailable: ROW + ': settings page unavailable' }),
    })
    const SETTINGS_PATH = 'api/fishball/mail-triage/settings'
    /** src/settings.js RESUME_ROUTE: clears core's owner Stop for mail wakes; its body is an empty object. */
    const RESUME_PATH = 'api/fishball/mail-triage/resume'
    const RESUME_BODY = '{}'
    /** The row config's limits (src/config-values.js LIMIT_FIELDS), in the order shown; the server sends value and default. */
    const LIMIT_ORDER = Object.freeze(['bodyTokens', 'heldRetries', 'dailyCalls', 'dailyRetryCalls'])
    // Periodic refreshes skip model discovery; the catalog is read on open, retry and conflict reload.
    const STATUS_VIEW = '?view=status'
    /** Browser copy of src/config-values.js's range (the owner route checks it again). */
    const MODEL_TIMEOUT = Object.freeze({ min: 5, max: 25_535 })
    const TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
    const HOUR_MS = 3_600_000
    const STATUS_REFRESH_MS = 30_000
    const EMPTY = ''
    const DASH = '—'
    const ROUTE_SEP = ' / '
    const FACT_SEP = ' · '
    const ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone')]
    /** An empty time zone is prefilled with the browser's, saved with the next Save; a zone the list lacks (Etc/Unknown) is not offered. */
    const BROWSER_ZONE = ZONES.find(zone => zone === Intl.DateTimeFormat().resolvedOptions().timeZone) ?? EMPTY
    const REQUEST = Object.freeze({ credentials: 'same-origin', cache: 'no-store' })
    const JSON_HEADER = Object.freeze({ 'content-type': 'application/json' })
    /** The kit's state tones (its StateLine) for this page's states. */
    const TONE = Object.freeze({ ready: 'ok', warning: 'warn', idle: 'idle', error: 'bad' })
    const ERRORS = Object.freeze({ 'invalid-settings': 'invalid', 'settings-unavailable': 'unavailable', 'route-unavailable': 'routeUnavailable',
      'revision-conflict': 'conflict' })
    /** The field a refusal word is shown under; any other word is the card's own (MAIL.form). */
    const REFUSAL_FIELD = Object.freeze({ modelRequired: 'route', routeUnavailable: 'route' })
    /** Model health that still lets the switch run (src/shadow.js); any other is held. */
    const MODEL_OK = Object.freeze(['idle', 'ready'])
    /** The route's catalog status as the kit's model rows read it; notes for a catalog that was read but is short. */
    const CATALOG = Object.freeze({ status: Object.freeze({ error: 'failed' }), ready: 'ready', note: Object.freeze({ empty: 'catalogEmpty', partial: 'catalogPartial' }) })
    const HEALTH = Object.freeze({ ready: 'connected', idle: 'notConnected', auth: 'auth', tls: 'tls', 'rate-limited': 'cooldown',
      'epoch-changed': 'epochChanged', 'storage-pressure': 'storagePressure', 'no-idle': 'noIdle' })
    const en = {
      status: 'Status', monitoring: 'Monitoring', model: 'Triage model', digest: 'Daily digest', review: 'Review',
      mode: 'Mode', off: 'Off', holding: 'Holding', watch: 'Inbox watch', notConfigured: 'Not configured',
      notConnected: 'Not connected', connected: 'Connected', auth: 'Authentication failed', tls: 'TLS failed', cooldown: 'Cooldown',
      epochChanged: 'Mailbox identity changed', storagePressure: 'Storage pressure', lastScan: 'Last scan', lastClassification: 'Last classification',
      nextProbe: 'Next probe', nextCheck: 'Next check', held: 'Held', oldest: 'Oldest held', overdue: 'Overdue', manual: 'Manual review',
      unconfirmed: 'Unconfirmed', noIdle: 'Connected · no push (IDLE), checked every few minutes', account: 'Account', mailbox: 'Mailbox', inbox: 'Inbox', route: 'Provider / model',
      unset: 'Not set', ready: 'Ready', unavailable: 'Unavailable', routeUnavailable: 'Model unavailable', savedUnavailable: 'saved, unavailable',
      catalogEmpty: 'No models', catalogError: 'Catalog unavailable', catalogPartial: 'Catalog incomplete', loading: 'Loading…',
      time: 'Time',
      open: 'Open review', close: 'Close review',
      noBatches: 'No batches', batch: 'Batch', delivery: 'Delivery', entries: 'Entries', important: 'Important', sealed: 'Sealed', accepted: 'Accepted',
      admitted: 'Admitted', unresolved: 'Unconfirmed', dismissed: 'Dismissed', expired: 'Expired', saved: 'Saved', unsaved: 'Unsaved changes',
      discard: 'Discard', save: 'Save', saving: 'Saving…',
      invalid: 'Invalid settings', conflict: 'Settings changed', modelRequired: 'Model required', retry: 'Retry',
      wakes: 'Mail wakes', stopHeld: 'Held by Stop', wakesAllowed: 'Allowed', resume: 'Resume', resuming: 'Resuming…', resumed: 'Resumed', resumeFailed: 'Resume failed',
      parked: 'Parked', callsFresh: 'New-mail requests today', callsRetry: 'Retry requests today',
      limits: 'Limits', defaultValue: 'default', bodyTokens: 'Body excerpt (tokens)', heldRetries: 'Retries of held mail',
      dailyCalls: 'New-mail requests per day', dailyRetryCalls: 'Retry requests per day',
    }
    const zh = {
      status: '状态', monitoring: '监控', model: '分拣模型', digest: '每日摘要', review: '审阅',
      mode: '模式', off: '关闭', holding: '暂存中', watch: '收件箱监控', notConfigured: '未配置',
      notConnected: '未连接', connected: '已连接', auth: '认证失败', tls: 'TLS 失败', cooldown: '冷却中', epochChanged: '邮箱标识已更改',
      storagePressure: '存储空间不足', lastScan: '最近扫描', lastClassification: '最近分拣', nextProbe: '下次探测', nextCheck: '下次检查',
      held: '暂存', oldest: '最久暂存', overdue: '逾期', manual: '人工审阅', unconfirmed: '未确认', noIdle: '已连接 · 不支持推送（IDLE），每隔几分钟检查',
      account: '帐户', mailbox: '邮箱', inbox: '收件箱', route: '提供商 / 模型', unset: '未设置', ready: '就绪', unavailable: '不可用',
      routeUnavailable: '模型不可用', savedUnavailable: '已保存，不可用', catalogEmpty: '无模型', catalogError: '模型目录不可用',
      catalogPartial: '模型目录不完整', loading: '加载中…',
      time: '时间',
      open: '打开审阅', close: '关闭审阅', noBatches: '无批次',
      batch: '批次', delivery: '投递', entries: '条目数', important: '重要邮件', sealed: '已封存', accepted: '已接受', admitted: '已接纳',
      unresolved: '未确认', dismissed: '已忽略', expired: '已过期', saved: '已保存', unsaved: '未保存的更改',
      discard: '放弃', save: '保存', saving: '保存中…', invalid: '设置无效', conflict: '设置已更改', modelRequired: '需要选择模型', retry: '重试',
      wakes: '邮件唤醒', stopHeld: '已被停止暂挂', wakesAllowed: '允许', resume: '恢复', resuming: '恢复中…', resumed: '已恢复', resumeFailed: '恢复失败',
      parked: '已搁置', callsFresh: '今日新邮件请求', callsRetry: '今日重试请求',
      limits: '限制', defaultValue: '默认', bodyTokens: '正文摘录（token）', heldRetries: '暂存邮件重试次数',
      dailyCalls: '每日新邮件请求数', dailyRetryCalls: '每日重试请求数',
    }

    const routeKey = route => route ? JSON.stringify([route.provider, route.model]) : EMPTY
    const routeOf = key => {
      if (!key) return null
      const [provider, model] = JSON.parse(key)
      return { provider, model }
    }
    const displayRoute = (route, groups) => {
      const group = groups.find(item => item.id === route.provider)
      const model = group?.models.find(item => item.id === route.model)
      return [group?.name ?? route.provider, model?.name ?? route.model].join(ROUTE_SEP)
    }
    const flag = on => (on ? MAIL.flag.on : MAIL.flag.off)
    /** The saved settings as the card's staged texts (the kit stages texts; booleans and the route are encoded). */
    const textsOf = settings => ({
      enabled: flag(settings?.enabled), route: routeKey(settings?.route),
      modelTimeoutSeconds: settings ? String(settings.modelTimeoutSeconds) : EMPTY,
      digestTime: settings?.digestTime ?? EMPTY, digestEnabled: flag(settings?.digestEnabled),
      timeZone: settings ? settings.timeZone ?? BROWSER_ZONE : EMPTY,
    })
    const fallback = value => value ?? DASH
    const timestamp = (at, zone) => at == null ? DASH : new Intl.DateTimeFormat(undefined, {
      dateStyle: 'short', timeStyle: 'medium', timeZone: zone ?? 'UTC',
    }).format(at)

    /** The saved switch as one status line (the card's head and the Monitoring fact): ON holds while it cannot run. */
    function stateOf({ settings, status, routeAvailable }, kit, t) {
      if (!settings.enabled) return { text: t('off'), tone: TONE.idle }
      return !status.configured || !routeAvailable || !MODEL_OK.includes(status.model) ? { text: t('holding'), tone: TONE.warning }
        : { text: kit.copy.word('running'), tone: TONE.ready }
    }

    async function exchange(options, view = EMPTY) {
      const response = await fetch(new URL(SETTINGS_PATH + view, document.baseURI), { ...REQUEST, ...options })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(ERRORS[result.code] ?? 'unavailable')
      return result
    }

    /** The owner settings and status: read on open and retry, status refreshed while the page is visible. */
    function useMailTriage() {
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [reload, setReload] = React.useState(0)
      React.useEffect(() => {
        const controller = new AbortController()
        exchange({ signal: controller.signal }).then(value => {
          if (!controller.signal.aborted) setData(value)
        }, () => { if (!controller.signal.aborted) setError('unavailable') })
        return () => controller.abort()
      }, [reload])
      const refresh = React.useCallback(async signal => {
        try {
          const value = await exchange({ signal }, STATUS_VIEW)
          // Status refreshes must never rebase a draft onto another owner's revision.
          if (!signal?.aborted) setData(current => value.settings.revision === current?.settings.revision ? { ...value, catalog: current.catalog } : current)
        } catch { /* Keep the last confirmed state. */ }
      }, [])
      React.useEffect(() => {
        let timer, active = true
        const controller = new AbortController()
        async function update() {
          if (!document.hidden) await refresh(controller.signal)
          if (active) timer = setTimeout(update, STATUS_REFRESH_MS)
        }
        timer = setTimeout(update, STATUS_REFRESH_MS)
        return () => { active = false; clearTimeout(timer); controller.abort() }
      }, [refresh])
      const retry = React.useCallback(() => { setError(null); setReload(value => value + 1) }, [])
      /** A save the owner route accepted: its settings become the saved state at once, then the status follows. */
      const commit = React.useCallback((settings, routeChanged) => {
        setData(current => ({ ...current, settings, routeAvailable: routeChanged ? Boolean(settings.route) : current.routeAvailable }))
        void refresh()
      }, [refresh])
      return { data, error, retry, refresh, commit }
    }

    /** The time zone select, bound like a staged text input (the kit's StagedRow hands it its ref). */
    const ZoneSelect = React.forwardRef(function ZoneSelect({ kit, invalid, errorId, value, ...props }, ref) {
      const zones = value && !ZONES.includes(value) ? [value, ...ZONES] : ZONES
      return h('select', { ref, className: kit.css.select, value, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? errorId : undefined, ...props },
        [EMPTY, ...zones].map(zone => h('option', { key: zone, value: zone }, zone || DASH)))
    })

    /**
     * The design's card, one staged Save through the owner route. The server checks every field again, and its
     * refusals show under the field they name.
     */
    function MailCard({ kit, t, mail }) {
      kit.useLanguage()
      const { data } = mail
      const settings = data?.settings
      const conflict = React.useRef(false)
      const staged = kit.useStaged({
        id: MAIL.card, values: textsOf(settings),
        rules: { modelTimeoutSeconds: kit.rules.range(MODEL_TIMEOUT.min, MODEL_TIMEOUT.max) },
        // A discard after a conflict reads the other owner's settings, as the Discard of the earlier page did.
        onDiscard: () => { if (conflict.current) mail.retry(); conflict.current = false },
        save: draft => save(draft),
      })
      const state = settings ? undefined : mail.error ? 'unavailable' : 'loading'
      const draft = staged.draft
      const route = routeOf(draft.route)
      const savedKey = routeKey(settings?.route)
      const routeChanged = draft.route !== savedKey
      /** The client's own checks, the same as the owner route's (src/settings-fields.js), keyed by field. */
      const refusals = texts => Object.fromEntries([
        texts.enabled === MAIL.flag.on && !texts.route && ['modelRequired'],
        !TIME.test(texts.digestTime) && ['invalid', 'digestTime'],
        texts.digestEnabled === MAIL.flag.on && !texts.timeZone && ['invalid', 'timeZone'],
      ].filter(Boolean).map(([word, field]) => [field ?? REFUSAL_FIELD[word], t(word)]))
      async function save(texts) {
        const local = refusals(texts)
        if (Object.keys(local).length) return local
        conflict.current = false
        try {
          const { settings: next } = await exchange({ method: 'POST', headers: JSON_HEADER, body: JSON.stringify({
            ...settings, enabled: texts.enabled === MAIL.flag.on, route: routeOf(texts.route),
            modelTimeoutSeconds: Number(texts.modelTimeoutSeconds), digestTime: texts.digestTime,
            digestEnabled: texts.digestEnabled === MAIL.flag.on, timeZone: texts.timeZone || null,
          }) })
          mail.commit(next, routeChanged)
          return true
        } catch (failure) {
          const word = failure.message in en ? failure.message : 'unavailable'
          conflict.current = word === 'conflict'
          return { [REFUSAL_FIELD[word] ?? MAIL.form]: t(word) }
        }
      }
      const disabled = staged.saving
      const fact = data ? stateOf(data, kit, t) : null
      const catalogNote = CATALOG.note[data?.catalog?.status]
      return h(kit.Card, {
        k: MAIL.card, state, onRetry: mail.retry, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, 'data-fishball-addon': ROW,
        tags: settings && !settings.route ? h(kit.KitTag, { tone: 'warn' }, kit.copy.word('modelNotSet')) : null,
        end: fact ? h(kit.StateLine, { tone: fact.tone }, fact.text) : null,
      }, settings ? [
        h(kit.Row, { key: 'enabled', k: 'fb.mail.enabled' },
          h(kit.Switch, { label: kit.copy.label('fb.mail.enabled'), checked: draft.enabled === MAIL.flag.on, disabled, onChange: on => staged.edit('enabled', flag(on)) })),
        h(kit.ModelRows, { key: 'model', k: 'fb.mail.model', value: route ?? undefined, unsetLabel: DASH, disabled,
          groups: data.catalog?.providers ?? [], status: CATALOG.status[data.catalog?.status] ?? CATALOG.ready, onChange: selection => staged.edit('route', routeKey(selection)) }),
        catalogNote ? h('p', { key: 'catalog', className: kit.css.purpose, role: 'status' }, t(catalogNote)) : null,
        h(kit.FieldError, { key: 'route', text: staged.errorOf('route') }),
        h(kit.StagedRow, { key: 'timeout', k: 'fb.mail.modelTimeout', staged, field: 'modelTimeoutSeconds', input: kit.NumberInput,
          inputProps: { unit: MAIL.secondsUnit, placeholder: String(MAIL.defaults.modelTimeoutSeconds), disabled } }),
        h(kit.Row, { key: 'mailbox', k: 'fb.mail.mailbox' },
          h('span', { className: kit.css.muted }, (data.status.account ?? t('unset')) + FACT_SEP + t('inbox'))),
        // The digest's own switch: the design's card has none, but the owner route saves it with the time.
        h(kit.StagedRow, { key: 'digest', k: 'fb.mail.digestTime', staged, field: 'digestTime', inputProps: { type: 'time', disabled } },
          h(kit.Switch, { label: t('digest'), checked: draft.digestEnabled === MAIL.flag.on, disabled, onChange: on => staged.edit('digestEnabled', flag(on)) })),
        h(kit.StagedRow, { key: 'zone', k: 'fb.mail.timeZone', staged, field: 'timeZone', input: ZoneSelect, inputProps: { kit, disabled } }),
        h(kit.FieldError, { key: 'form', text: staged.errorOf(MAIL.form) }),
      ] : null)
    }

    /**
     * Core's owner Stop for mail wakes (status.wakeStopped: true, false, or null when this core cannot say) and the
     * Resume control, which posts the owner-only resume route. Shown while a Stop holds or its state is unknown.
     */
    function WakeControl({ kit, t, status, refresh }) {
      const [phase, setPhase] = React.useState(null)
      if (!status.resumable || status.wakeStopped === false) return null
      async function resume() {
        setPhase('resuming')
        try {
          const response = await fetch(new URL(RESUME_PATH, document.baseURI), { ...REQUEST, method: 'POST', headers: JSON_HEADER, body: RESUME_BODY })
          const result = await response.json()
          if (!response.ok || !result.ok) throw new Error(result.code)
          // Shown until the next status says whether the Stop still holds (it stays unknown on a core without the accessor).
          setPhase('resumed')
          void refresh()
        } catch { setPhase('resumeFailed') }
      }
      return h('div', { className: 'mail-triage-resume', 'data-mail-triage-resume': true },
        h(kit.Button, { type: 'button', ...MAIL.button, disabled: phase === 'resuming', onClick: resume }, t(phase === 'resuming' ? 'resuming' : 'resume')),
        phase === 'resumeFailed' || phase === 'resumed' ? h('span', { role: 'status', className: kit.css.muted }, t(phase)) : null)
    }

    function StatusCard({ kit, t, data, refresh }) {
      const { status, settings, routeAvailable, catalog } = data
      const stamp = at => timestamp(at, settings.timeZone)
      const monitoring = stateOf(data, kit, t)
      const watch = status.configured ? t(HEALTH[status.watch] ?? 'unavailable') : t('notConfigured')
      const modelState = !settings.route ? 'unset' : !routeAvailable ? 'unavailable' :
        !MODEL_OK.includes(status.model) ? 'holding' : 'ready'
      const model = settings.route ? t(modelState) + FACT_SEP + displayRoute(settings.route, catalog?.providers ?? []) : t(modelState)
      const facts = [
        ['monitoring', monitoring.text, monitoring.tone],
        ['watch', watch, status.watch === 'ready' ? TONE.ready : status.watch === 'idle' ? TONE.idle : TONE.warning],
        ['model', model, { unset: TONE.idle, unavailable: TONE.error, holding: TONE.warning, ready: TONE.ready }[modelState]],
        ...(status.nextModelAt == null ? [] : [['nextProbe', stamp(status.nextModelAt)]]),
        ...(status.nextPollAt == null || status.watch === 'ready' ? [] : [['nextCheck', stamp(status.nextPollAt)]]),
        ...(status.wakeStopped == null ? [] : [['wakes', t(status.wakeStopped ? 'stopHeld' : 'wakesAllowed'), status.wakeStopped ? TONE.warning : TONE.ready]]),
        ['lastScan', stamp(status.lastScanAt)], ['lastClassification', stamp(status.lastClassificationAt)],
      ]
      const age = status.oldestHeldAt == null ? DASH : new Intl.NumberFormat(undefined, { style: 'unit', unit: 'hour', maximumFractionDigits: 1 })
        .format(Math.max(0, Date.now() - status.oldestHeldAt) / HOUR_MS)
      const counts = [['held', status.held], ['parked', status.parked], ['oldest', age], ['overdue', fallback(status.overdue)],
        ['manual', status.manualReview], ['unconfirmed', status.unconfirmed], ['callsFresh', status.calls.fresh], ['callsRetry', status.calls.retry]]
      return h(kit.Card, { title: t('status'), purpose: null, 'data-mail-triage-status': true },
        h('dl', { className: 'mail-triage-facts' }, facts.map(([key, value, tone]) => h(React.Fragment, { key }, h('dt', null, t(key)),
          h('dd', null, tone ? h(kit.StateLine, { tone }, value) : value)))),
        h(WakeControl, { kit, t, status, refresh }),
        h('div', { className: 'mail-triage-counts' }, counts.map(([key, value]) => h('div', { className: 'mail-triage-count', key, 'data-warn': key === 'overdue' && value > 0 },
          h('b', null, value), h('span', null, t(key))))))
    }

    /** The row config's limits, read-only: they are set in the row's config, like the mailbox binding. */
    function LimitsCard({ kit, t, data }) {
      const { limits } = data.status
      return h(kit.Card, { title: t('limits'), purpose: null, 'data-mail-triage-limits': true },
        h('dl', { className: 'mail-triage-facts' }, LIMIT_ORDER.map(field => h(React.Fragment, { key: field }, h('dt', null, t(field)),
          h('dd', null, String(limits[field].value) + FACT_SEP + t('defaultValue') + ' ' + String(limits[field].defaultValue))))))
    }

    function ReviewCard({ kit, t, data, refresh }) {
      const [open, setOpen] = React.useState(false)
      const batches = data.status.review
      return h(kit.Card, {
        title: t('review'), purpose: null,
        end: h(kit.Button, { type: 'button', ...MAIL.button, 'aria-expanded': open, onClick: () => { if (!open) refresh(); setOpen(!open) } }, t(open ? 'close' : 'open')),
      }, !open ? null : !batches.length ? h('p', { className: kit.css.muted, role: 'status' }, t('noBatches')) : h('table', { className: 'mail-triage-review' },
        h('thead', null, h('tr', null, ['batch', 'time', 'mode', 'entries', 'delivery'].map(key => h('th', { key, scope: 'col' }, t(key))))),
        h('tbody', null, batches.map(batch => h('tr', { key: batch.id }, h('td', null, h('code', null, batch.id)),
          h('td', null, timestamp(batch.at, data.settings.timeZone)), h('td', null, t(batch.kind)), h('td', null, batch.count),
          h('td', null, t(batch.delivery)))))))
    }

    /** The Configure page: the shared card, then what the design's card does not show. */
    function ConfigurePage({ kit, t }) {
      const mail = useMailTriage()
      const { data } = mail
      return h('div', { className: kit.css.page, 'data-mail-triage-page': true },
        h(MailCard, { kit, t, mail }),
        data ? h(StatusCard, { kit, t, data, refresh: mail.refresh }) : null,
        data ? h(LimitsCard, { kit, t, data }) : null,
        data ? h(ReviewCard, { kit, t, data, refresh: mail.refresh }) : null)
    }

    /** The add-on card alone, with its own read of the owner route. */
    function AddonCard({ kit, t }) {
      return h(MailCard, { kit, t, mail: useMailTriage() })
    }

    /** The page plugin, started once the kit chunk is loaded. */
    const pagePlugin = ({ settingsKit }) => Object.freeze({
      name: ROW + '-settings-page',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ROW, { en, zh }), MAIL.effect.locale)
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = css
          document.head.appendChild(style)
          return () => style.remove()
        }, MAIL.effect.style)
        const t = ctx.locale.bind(ROW)
        const kit = settingsKit(ctx, MAIL.kitNamespace)
        const register = (name, options, render) => ctx.slots.inject(name, () => ctx.slots.register({ name, locale: ROW, ...options }, render))
        // Only its own bundle inserts the row: no other package depends on this opt-in pilot. The add-on card
        // registers itself, so it shows only where this package is installed. Core's page passes its dirty registry.
        ctx.effect(() => {
          const offs = [
            register(MAIL.slot.row, { key: ROW + '#' + ROW }, ({ view }) => (view === MAIL.pageView ? h(ConfigurePage, { kit, t }) : null)),
            ...MAIL.slot.addons.map(name => register(name, { id: ROW, order: MAIL.addonOrder },
              ({ registry }) => h(kit.DirtyBridge, { registry }, h(AddonCard, { kit, t })))),
          ]
          return () => { for (const off of offs) off() }
        }, MAIL.effect.page)
      },
    })

    // The same load-then-start shape as fishball-core's client.js: a chunk that fails to load loses only the
    // settings page, logged once; a chunk that arrives after this plugin stopped is not started.
    function apply(ctx) {
      ctx.effect(() => {
        let live = true
        require.async(MAIL.kit).then(kit => { if (live) ctx.plugin(pagePlugin(kit)) })
          .catch(error => { ctx.logger?.warn?.(MAIL.effect.unavailable, error) })
        return () => { live = false }
      }, MAIL.effect.load)
    }

    // The status details and the review table: the kit draws the cards and rows, these only their insides.
    const css = '.mail-triage-facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 24px;margin:0;font:var(--dsw-font-xs-13)}' +
      '.mail-triage-facts dt,.mail-triage-count span{color:var(--dsw-alias-label-tertiary)}.mail-triage-facts dd{margin:0;display:flex;align-items:center;gap:6px;overflow-wrap:anywhere}' +
      '.mail-triage-counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,96px),1fr));gap:12px}.mail-triage-count{display:grid;gap:2px;padding:10px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}' +
      '.mail-triage-count b{font-size:18px;line-height:26px;font-weight:500}.mail-triage-count span{font:var(--dsw-font-xxs-12)}.mail-triage-count[data-warn=true] b{color:var(--dsw-alias-state-warn-primary)}' +
      '.mail-triage-resume{display:flex;align-items:center;gap:8px;margin-block:8px}' +
      '.mail-triage-review{width:100%;border-collapse:collapse;font:var(--dsw-font-xxs-12);text-align:start;overflow-wrap:anywhere}.mail-triage-review :is(td,th){padding:6px;text-align:start;border-top:.5px solid var(--dsw-alias-border-l3)}'
    return { default: { name: ROW, apply } }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 69b5a60150996821 */
