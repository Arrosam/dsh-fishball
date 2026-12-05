/**
 * fishball-mail-triage's browser half: one staged settings card (docs/design/settings-redesign), drawn in
 * Fishball's settings Add-ons tab (core's add-on slots) and on this row's Plugins Configure page, both backed by
 * one revision-checked owner settings transaction (src/settings.js). The Configure page keeps what the design's
 * card does not show below it: the status details, quiet hours and always-wake senders, and the review.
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
      pollUnit: 's',
      /** Browser copy of src/config-values.js SETTINGS defaults, shown as placeholders. */
      defaults: Object.freeze({ pollIntervalSeconds: 30 }),
      /** The staged card's slot for a refusal that belongs to no single field (conflict, invalid, unavailable). */
      form: 'form',
      /** A staged switch or checkbox as text (the kit stages texts): on, or empty. */
      flag: Object.freeze({ on: 'on', off: '' }),
      effect: Object.freeze({ locale: ROW + ': locale', style: ROW + ': style', load: ROW + ': settings kit', page: ROW + ': settings pages', unavailable: ROW + ': settings page unavailable' }),
    })
    const SETTINGS_PATH = 'api/fishball/mail-triage/settings'
    // Periodic refreshes skip model discovery; the catalog is read on open, retry and conflict reload.
    const STATUS_VIEW = '?view=status'
    const MODE = Object.freeze({ off: 'off', shadow: 'shadow', live: 'live' })
    const POLL = Object.freeze({ min: 15, max: 600 })
    const TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
    const HOUR_MS = 3_600_000
    const STATUS_REFRESH_MS = 30_000
    const EMPTY = ''
    const DASH = '—'
    const ROUTE_SEP = ' / '
    const FACT_SEP = ' · '
    const ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone')]
    const REQUEST = Object.freeze({ credentials: 'same-origin', cache: 'no-store' })
    const JSON_HEADER = Object.freeze({ 'content-type': 'application/json' })
    /** The kit's state tones (its StateLine) for this page's states. */
    const TONE = Object.freeze({ ready: 'ok', warning: 'warn', idle: 'idle', error: 'bad' })
    const ERRORS = Object.freeze({ 'invalid-settings': 'invalid', 'settings-unavailable': 'unavailable', 'route-unavailable': 'routeUnavailable',
      'revision-conflict': 'conflict', 'excerpt-consent-required': 'required', 'wake-consent-required': 'wakeRequired' })
    /** The field a refusal word is shown under; any other word is the card's own (MAIL.form). */
    const REFUSAL_FIELD = Object.freeze({ required: 'excerptConsent', wakeRequired: 'wakeConsent', modelRequired: 'route', routeUnavailable: 'route' })
    /** The route's catalog status as the kit's model rows read it; notes for a catalog that was read but is short. */
    const CATALOG = Object.freeze({ status: Object.freeze({ error: 'failed' }), ready: 'ready', note: Object.freeze({ empty: 'catalogEmpty', partial: 'catalogPartial' }) })
    const HEALTH = Object.freeze({ ready: 'connected', idle: 'notConnected', auth: 'auth', tls: 'tls', 'rate-limited': 'cooldown',
      'epoch-changed': 'epochChanged', 'storage-pressure': 'storagePressure' })
    const en = {
      status: 'Status', monitoring: 'Monitoring', model: 'Triage model', privacy: 'Wake privacy', digest: 'Daily digest', advanced: 'Advanced', review: 'Review',
      mode: 'Mode', off: 'Off', shadow: 'Shadow', live: 'Live', holding: 'Holding', watch: 'Inbox watch', notConfigured: 'Not configured',
      notConnected: 'Not connected', connected: 'Connected', auth: 'Authentication failed', tls: 'TLS failed', cooldown: 'Cooldown',
      epochChanged: 'Mailbox identity changed', storagePressure: 'Storage pressure', lastScan: 'Last scan', lastClassification: 'Last classification',
      nextProbe: 'Next probe', nextCheck: 'Next check', held: 'Held', oldest: 'Oldest held', overdue: 'Overdue', manual: 'Manual review',
      unconfirmed: 'Unconfirmed', poll: 'Check every (seconds)', account: 'Account', mailbox: 'Mailbox', inbox: 'Inbox', route: 'Provider / model',
      unset: 'Not set', ready: 'Ready', unavailable: 'Unavailable', routeUnavailable: 'Model unavailable', savedUnavailable: 'saved, unavailable',
      catalogEmpty: 'No models', catalogError: 'Catalog unavailable', catalogPartial: 'Catalog incomplete', loading: 'Loading…',
      disclose: 'Send sender, subject, excerpt and rules to {provider}, which may retain them', required: 'Required to save',
      wakeConsent: 'Allow Fishball to receive email headers', wakeCopy: 'Fishball’s model provider sees sender, subject and reason in chat history, never the body.',
      time: 'Time', zone: 'Time zone', quiet: 'Quiet hours', from: 'From', to: 'To', senders: 'Always-wake senders',
      open: 'Open review', close: 'Close review',
      noBatches: 'No batches', batch: 'Batch', delivery: 'Delivery', entries: 'Entries', important: 'Important', sealed: 'Sealed', accepted: 'Accepted',
      admitted: 'Admitted', unresolved: 'Unconfirmed', dismissed: 'Dismissed', expired: 'Expired', saved: 'Saved', unsaved: 'Unsaved changes',
      blocked: 'Unsaved changes · disclosure not confirmed', savedRoute: 'Saved: {route}', discard: 'Discard', save: 'Save', saving: 'Saving…',
      invalid: 'Invalid settings', conflict: 'Settings changed', wakeRequired: 'Wake privacy required', modelRequired: 'Model required', retry: 'Retry',
    }
    const zh = {
      status: '状态', monitoring: '监控', model: '分拣模型', privacy: '唤醒隐私', digest: '每日摘要', advanced: '高级', review: '审阅',
      mode: '模式', off: '关闭', shadow: '影子', live: '实时', holding: '暂存中', watch: '收件箱监控', notConfigured: '未配置',
      notConnected: '未连接', connected: '已连接', auth: '认证失败', tls: 'TLS 失败', cooldown: '冷却中', epochChanged: '邮箱标识已更改',
      storagePressure: '存储空间不足', lastScan: '最近扫描', lastClassification: '最近分拣', nextProbe: '下次探测', nextCheck: '下次检查',
      held: '暂存', oldest: '最久暂存', overdue: '逾期', manual: '人工审阅', unconfirmed: '未确认', poll: '检查间隔（秒）',
      account: '帐户', mailbox: '邮箱', inbox: '收件箱', route: '提供商 / 模型', unset: '未设置', ready: '就绪', unavailable: '不可用',
      routeUnavailable: '模型不可用', savedUnavailable: '已保存，不可用', catalogEmpty: '无模型', catalogError: '模型目录不可用',
      catalogPartial: '模型目录不完整', loading: '加载中…', disclose: '将发件人、主题、摘录及规则发送给 {provider}，对方可能保留这些信息',
      required: '确认后才能保存', wakeConsent: '允许 Fishball 接收邮件头', wakeCopy: 'Fishball 的模型提供商可以看到聊天记录中的发件人、主题及原因，但看不到正文。',
      time: '时间', zone: '时区', quiet: '免打扰时段', from: '开始', to: '结束', senders: '始终唤醒的发件人',
      open: '打开审阅', close: '关闭审阅', noBatches: '无批次',
      batch: '批次', delivery: '投递', entries: '条目数', important: '重要邮件', sealed: '已封存', accepted: '已接受', admitted: '已接纳',
      unresolved: '未确认', dismissed: '已忽略', expired: '已过期', saved: '已保存', unsaved: '未保存的更改', blocked: '未保存的更改 · 尚未确认披露',
      savedRoute: '已保存：{route}', discard: '放弃', save: '保存', saving: '保存中…', invalid: '设置无效', conflict: '设置已更改',
      wakeRequired: '需要确认唤醒隐私', modelRequired: '需要选择模型', retry: '重试',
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
      mode: settings?.mode ?? MODE.shadow, route: routeKey(settings?.route), excerptConsent: flag(settings?.excerptConsent),
      wakeConsent: flag(settings?.wakeConsent), pollIntervalSeconds: settings ? String(settings.pollIntervalSeconds) : EMPTY,
      digestTime: settings?.digestTime ?? EMPTY, digestEnabled: flag(settings?.digestEnabled), timeZone: settings?.timeZone ?? EMPTY,
    })
    const fallback = value => value ?? DASH
    const timestamp = (at, zone) => at == null ? DASH : new Intl.DateTimeFormat(undefined, {
      dateStyle: 'short', timeStyle: 'medium', timeZone: zone ?? 'UTC',
    }).format(at)

    /** The effective mode as one status line (the card's head and the status details). */
    function modeFact(data, t) {
      const { settings, effectiveMode, routeAvailable } = data
      const shown = t(effectiveMode)
      const holding = effectiveMode === MODE.live && settings.route && !routeAvailable
      const text = effectiveMode !== settings.mode ? shown + FACT_SEP + t('savedRoute', { route: t(settings.mode) }) :
        holding ? shown + FACT_SEP + t('holding') : shown
      return { text, tone: holding ? TONE.warning : effectiveMode === MODE.off ? TONE.idle : TONE.ready }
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

    /** A consent checkbox with its design label and tip, and the refusal under it. */
    function Consent({ kit, k, staged, field, disabled }) {
      return h(React.Fragment, null,
        h('div', { className: kit.css.check, 'data-mail-triage-consent': field },
          h(kit.Checkbox, { label: kit.copy.label(k), checked: staged.draft[field] === MAIL.flag.on, disabled, onChange: checked => staged.edit(field, flag(checked)) }),
          h(kit.InfoTip, { k })),
        h(kit.FieldError, { text: staged.errorOf(field) }))
    }

    /**
     * The design's card, one staged Save through the owner route. The consents appear only where Save needs them
     * (a newly picked model, Live) or where one is given and can be withdrawn; the server checks them again, and
     * its refusals show under the field they name.
     */
    function MailCard({ kit, t, mail }) {
      kit.useLanguage()
      const { data } = mail
      const settings = data?.settings
      const conflict = React.useRef(false)
      const staged = kit.useStaged({
        id: MAIL.card, values: textsOf(settings),
        rules: { pollIntervalSeconds: kit.rules.range(POLL.min, POLL.max) },
        // A discard after a conflict reads the other owner's settings, as the Discard of the earlier page did.
        onDiscard: () => { if (conflict.current) mail.retry(); conflict.current = false },
        save: draft => save(draft),
      })
      const state = settings ? undefined : mail.error ? 'unavailable' : 'loading'
      const draft = staged.draft
      const route = routeOf(draft.route)
      const savedKey = routeKey(settings?.route)
      const routeChanged = draft.route !== savedKey
      const live = draft.mode === MODE.live
      const enabling = live && settings?.mode !== MODE.live
      const restoringWake = live && draft.wakeConsent === MAIL.flag.on && !settings?.wakeConsent
      const excerptNeeded = Boolean(route) && (routeChanged || enabling || restoringWake)
      /** The client's own checks, the same as the owner route's (src/settings.js post), keyed by field. */
      const refusals = texts => {
        const zoneMissing = !texts.timeZone && (texts.digestEnabled === MAIL.flag.on || texts.mode !== MODE.off && data.status.configured)
        return Object.fromEntries([
          excerptNeeded && texts.excerptConsent !== MAIL.flag.on && ['required'],
          enabling && texts.wakeConsent !== MAIL.flag.on && ['wakeRequired'],
          enabling && !texts.route && ['modelRequired'],
          !TIME.test(texts.digestTime) && ['invalid', 'digestTime'],
          zoneMissing && ['invalid', 'timeZone'],
        ].filter(Boolean).map(([word, field]) => [field ?? REFUSAL_FIELD[word], t(word)]))
      }
      async function save(texts) {
        const local = refusals(texts)
        if (Object.keys(local).length) return local
        conflict.current = false
        try {
          const { settings: next } = await exchange({ method: 'POST', headers: JSON_HEADER, body: JSON.stringify({
            ...settings, mode: texts.mode, route: routeOf(texts.route), excerptConsent: texts.excerptConsent === MAIL.flag.on,
            wakeConsent: texts.wakeConsent === MAIL.flag.on, pollIntervalSeconds: Number(texts.pollIntervalSeconds), digestTime: texts.digestTime,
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
      // A newly picked model needs the excerpt consent again; going back to the saved one restores the saved consent.
      const pickRoute = selection => {
        const key = routeKey(selection)
        staged.edit('route', key)
        staged.edit('excerptConsent', flag(key === savedKey && settings.excerptConsent))
      }
      const disabled = staged.saving
      const modeId = React.useId()
      const fact = data ? modeFact(data, t) : null
      const catalogNote = CATALOG.note[data?.catalog?.status]
      return h(kit.Card, {
        k: MAIL.card, state, onRetry: mail.retry, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, 'data-fishball-addon': ROW,
        tags: settings && !settings.route ? h(kit.KitTag, { tone: 'warn' }, kit.copy.word('modelNotSet')) : null,
        end: fact ? h(kit.StateLine, { tone: fact.tone }, fact.text) : null,
      }, settings ? [
        h(kit.Row, { key: 'mode', k: 'fb.mail.mode' },
          h(kit.Segmented, { id: modeId, label: kit.copy.label('fb.mail.mode'), value: draft.mode, disabled, onChange: mode => staged.edit('mode', mode),
            options: Object.values(MODE).map(mode => ({ value: mode, label: t(mode), disabled: mode === MODE.live && !data.allowLive })) })),
        h(kit.ModelRows, { key: 'model', k: 'fb.mail.model', value: route ?? undefined, unsetLabel: DASH, disabled,
          groups: data.catalog?.providers ?? [], status: CATALOG.status[data.catalog?.status] ?? CATALOG.ready, onChange: pickRoute }),
        catalogNote ? h('p', { key: 'catalog', className: kit.css.purpose, role: 'status' }, t(catalogNote)) : null,
        h(kit.FieldError, { key: 'route', text: staged.errorOf('route') }),
        h(kit.Collapse, { key: 'excerpt', open: excerptNeeded || Boolean(route) && settings.excerptConsent },
          h(Consent, { kit, k: 'fb.mail.excerptConsent', staged, field: 'excerptConsent', disabled })),
        h(kit.Collapse, { key: 'wake', open: live || settings.wakeConsent },
          h(Consent, { kit, k: 'fb.mail.wakeConsent', staged, field: 'wakeConsent', disabled })),
        h(kit.Row, { key: 'mailbox', k: 'fb.mail.mailbox' },
          h('span', { className: kit.css.muted }, (data.status.account ?? t('unset')) + FACT_SEP + t('inbox'))),
        h(kit.StagedRow, { key: 'poll', k: 'fb.mail.poll', staged, field: 'pollIntervalSeconds', input: kit.NumberInput,
          inputProps: { unit: MAIL.pollUnit, placeholder: String(MAIL.defaults.pollIntervalSeconds), disabled } }),
        // The digest's own switch: the design's card has none, but the owner route saves it with the time.
        h(kit.StagedRow, { key: 'digest', k: 'fb.mail.digestTime', staged, field: 'digestTime', inputProps: { type: 'time', disabled } },
          h(kit.Switch, { label: t('digest'), checked: draft.digestEnabled === MAIL.flag.on, disabled, onChange: on => staged.edit('digestEnabled', flag(on)) })),
        h(kit.StagedRow, { key: 'zone', k: 'fb.mail.timeZone', staged, field: 'timeZone', input: ZoneSelect, inputProps: { kit, disabled } }),
        h(kit.FieldError, { key: 'form', text: staged.errorOf(MAIL.form) }),
      ] : null)
    }

    function StatusCard({ kit, t, data }) {
      const { status, settings, routeAvailable, catalog } = data
      const stamp = at => timestamp(at, settings.timeZone)
      const mode = modeFact(data, t)
      const watch = status.configured ? t(HEALTH[status.watch] ?? 'unavailable') : t('notConfigured')
      const modelState = !settings.route ? 'unset' : !routeAvailable ? 'unavailable' :
        !settings.excerptConsent || !['idle', 'ready'].includes(status.model) ? 'holding' : 'ready'
      const model = settings.route ? t(modelState) + FACT_SEP + displayRoute(settings.route, catalog?.providers ?? []) : t(modelState)
      const facts = [
        ['mode', mode.text, mode.tone],
        ['watch', watch, status.watch === 'ready' ? TONE.ready : status.watch === 'idle' ? TONE.idle : TONE.warning],
        ['model', model, { unset: TONE.idle, unavailable: TONE.error, holding: TONE.warning, ready: TONE.ready }[modelState]],
        ...(status.nextModelAt == null ? [] : [['nextProbe', stamp(status.nextModelAt)]]),
        ...(status.nextPollAt == null || status.watch === 'ready' ? [] : [['nextCheck', stamp(status.nextPollAt)]]),
        ['lastScan', stamp(status.lastScanAt)], ['lastClassification', stamp(status.lastClassificationAt)],
      ]
      const age = status.oldestHeldAt == null ? DASH : new Intl.NumberFormat(undefined, { style: 'unit', unit: 'hour', maximumFractionDigits: 1 })
        .format(Math.max(0, Date.now() - status.oldestHeldAt) / HOUR_MS)
      const counts = [['held', status.held], ['oldest', age], ['overdue', fallback(status.overdue)],
        ['manual', status.manualReview], ['unconfirmed', status.unconfirmed]]
      return h(kit.Card, { title: t('status'), purpose: null, 'data-mail-triage-status': true },
        h('dl', { className: 'mail-triage-facts' }, facts.map(([key, value, tone]) => h(React.Fragment, { key }, h('dt', null, t(key)),
          h('dd', null, tone ? h(kit.StateLine, { tone }, value) : value)))),
        h('div', { className: 'mail-triage-counts' }, counts.map(([key, value]) => h('div', { className: 'mail-triage-count', key, 'data-warn': key === 'overdue' && value > 0 },
          h('b', null, value), h('span', null, t(key))))))
    }

    /** Quiet hours and always-wake senders: shown as the owner route serves them (they cannot be changed yet). */
    function AdvancedCard({ kit, t, settings }) {
      const quiet = settings.quietHours
      return h(kit.Card, { title: t('advanced'), purpose: null },
        h(kit.Row, { label: t('quiet') }, h(kit.Switch, { label: t('quiet'), checked: quiet.enabled, disabled: true })),
        [['from', quiet.from], ['to', quiet.to], ['zone', fallback(settings.timeZone)], ['senders', t('unavailable')]]
          .map(([key, value]) => h(kit.Row, { key, label: t(key) }, h('span', { className: kit.css.muted }, value))))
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
        data ? h(StatusCard, { kit, t, data }) : null,
        data ? h(AdvancedCard, { kit, t, settings: data.settings }) : null,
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
      '.mail-triage-review{width:100%;border-collapse:collapse;font:var(--dsw-font-xxs-12);text-align:start;overflow-wrap:anywhere}.mail-triage-review :is(td,th){padding:6px;text-align:start;border-top:.5px solid var(--dsw-alias-border-l3)}'
    return { default: { name: ROW, apply } }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 5ba00249321e7eb7 */
