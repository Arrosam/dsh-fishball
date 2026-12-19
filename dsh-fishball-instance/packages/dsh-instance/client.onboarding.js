/**
 * Multi-step, multi-page first-run onboarding for the hosted Fishball instance.
 *
 * Mounted into `dsh-connector-ui`'s portal view through the generic `dshConnectorUiPortal`
 * client service (`registerGate`): `dsh-connector-ui` owns no onboarding state or UI.
 *
 * Trigger & flow:
 * - On portal open, reads `GET api/dsh-instance/onboarding/state`. If onboarding was already
 *   completed/skipped or Fishball's DSH default model was already configured before onboarding started,
 *   the gate immediately yields to `renderFrame()`.
 * - While the child is starting/warming up (`needed === null`), waits cleanly (with a Skip escape
 *   hatch) unless the child is `failed`, `disabled`, or `stopped` (in which case it yields to
 *   `renderFrame()` so DSH's normal error/Retry view is never blocked).
 * - When `needed === true`, walks the user through four skippable pages:
 *   1. Fishball default model: one-click sync of main DSH providers into Fishball (`models/check` +
 *      `models/add`), then pick the child DSH default model Fishball follows (`POST onboarding/model`);
 *   2. Watchdog model: inline model selector writing `dsh-connector-watchdog`'s `model` field
 *      via `configForms` when ready, or distinct status callouts when not installed, disabled,
 *      in error, or on an older schema;
 *   3. Memory & long-context plugins: shows recommended plugins (`meow-memory`,
 *      `@a9i5k4/dsh-auto-memory`, `@zilliz/memsearch-dsh`, `billion-context`) with concise plugin
 *      descriptions, live installed state, and the shared Fishball install dialog;
 *   4. Warm welcome: recaps what was configured and starts Fishball (`POST onboarding/complete`).
 */
window.__ModuleLoader__.load({
  id: 'dsh-instance',
  chunk: 'client.onboarding.js',
  factory(require) {
    const module = { exports: {} }
    const React = require('react')
    const {
      Button, StateDot, Tag, IconChevronDownOutlineRegular, IconRefreshOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    const FEATURE = Object.freeze({
      name: 'dsh-instance-onboarding',
      ns: 'dshInstanceOnboarding',
      styleId: 'dsh-instance-onboarding-style',
      portalService: 'dshConnectorUiPortal',
      portalVersion: 1,
      remoteModels: 'remote.models',
      settingsSchema: 'settingsSchema',
      pluginNavigation: 'pluginNavigation',
      watchdogNs: 'dsh-connector-watchdog',
      watchdogField: 'model',
      pluginsPanelId: 'plugins',
      layoutService: 'layout',
    })

    const WATCHDOG_PLUGIN = Object.freeze({
      standalone: 'dsh-connector-watchdog',
      // The bundle that carries Watchdog's row besides its own: the connector depends on and bundles it.
      carrier: 'dsh-agent-connector',
      rowId: 'dsh-connector-watchdog',
      phaseFailed: 'failed',
      phasePending: 'pending',
      phaseLoading: 'loading',
      missingAvailability: 'missing',
      changedEvent: 'plugin-manager/changed',
      resetEvent: 'connection/reset',
    })

    const NPM_PAGE = 'https://www.npmjs.com/package/'
    const RECOMMENDED_PLUGINS = Object.freeze([
      Object.freeze({ packageName: 'meow-memory', spec: 'meow-memory', source: NPM_PAGE + 'meow-memory', descKey: 'memory.desc.meowMemory' }),
      Object.freeze({ packageName: '@a9i5k4/dsh-auto-memory', spec: '@a9i5k4/dsh-auto-memory', source: NPM_PAGE + '@a9i5k4/dsh-auto-memory', descKey: 'memory.desc.autoMemory' }),
      Object.freeze({ packageName: '@zilliz/memsearch-dsh', spec: '@zilliz/memsearch-dsh', source: NPM_PAGE + '@zilliz/memsearch-dsh', descKey: 'memory.desc.memsearch' }),
      Object.freeze({ packageName: 'billion-context', spec: 'billion-context', source: NPM_PAGE + 'billion-context', descKey: 'memory.desc.billionContext' }),
    ])

    const API = Object.freeze({
      state: 'api/dsh-instance/onboarding/state',
      model: 'api/dsh-instance/onboarding/model',
      complete: 'api/dsh-instance/onboarding/complete',
      read: Object.freeze({ method: 'GET', cache: 'no-store', credentials: 'same-origin' }),
      post: Object.freeze({ method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: Object.freeze({ 'content-type': 'application/json' }) }),
      unreadable: 'request-failed',
      pollMs: 1000,
    })

    const OUTCOME = Object.freeze({ completed: 'completed', skipped: 'skipped' })
    const GATE = Object.freeze({ loading: 'loading', waiting: 'waiting', active: 'active', done: 'done' })
    const BLOCKED_CHILD_STATES = Object.freeze(['failed', 'disabled', 'stopped'])
    const READY_STATE = 'ready'

    const STEP = Object.freeze({
      fishballModel: 'fishball-model',
      watchdog: 'watchdog',
      memory: 'memory',
      welcome: 'welcome',
    })
    const STEPS = Object.freeze([STEP.fishballModel, STEP.watchdog, STEP.memory, STEP.welcome])
    const STEP_STATE = Object.freeze({ done: 'done', current: 'current', upcoming: 'upcoming' })
    const WATCHDOG_STATE = Object.freeze({
      loading: 'loading',
      missing: 'missing',
      disabled: 'disabled',
      error: 'error',
      unsupported: 'unsupported',
      ready: 'ready',
    })
    /**
     * Watchdog states with nothing to configure in this step: its footer offers "Continue", not
     * "Skip for now" (the user, 2026-11-28: skipping was the only way forward when Watchdog was
     * not installed). `loading` is not one of them: it may still become `ready`.
     */
    const WATCHDOG_UNCONFIGURABLE = Object.freeze([WATCHDOG_STATE.missing, WATCHDOG_STATE.disabled, WATCHDOG_STATE.error, WATCHDOG_STATE.unsupported])
    const SEP = Object.freeze({ reason: ' — ', list: ', ' })

    const MODEL = Object.freeze({
      unset: '',
      effortless: null,
      providerField: 'provider',
      modelField: 'model',
      effortField: 'reasoningEffort',
      routeSeparator: ' / ',
      catalog: Object.freeze({ loading: 'loading', ready: 'ready', failed: 'failed' }),
      configReady: 'ready',
      configUnavailable: 'unavailable',
      schemaObject: 'object',
      schemaString: 'string',
    })

    const SYNC = Object.freeze({
      idle: 'idle',
      syncing: 'syncing',
      done: 'done',
      error: 'error',
    })

    const STATE_DOT = Object.freeze({ ongoing: 'ongoing', done: 'done', error: 'error', idle: 'idle' })
    const TONE = Object.freeze({ info: 'info' })
    const ICON_PX = Object.freeze({ header: 18, button: 14, welcome: 156, dot: 8, spinner: 18 })

    /** Stable singleton snapshot for `useSyncExternalStore` fallbacks (Object.is-identical across renders). */
    const EMPTY_SNAPSHOT = Object.freeze({})
    const EMPTY_STORE = Object.freeze({ subscribe: () => () => {}, getSnapshot: () => EMPTY_SNAPSHOT })

    const FISH_MARK = Object.freeze({
      viewBox: '0 0 24 24',
      // Tightly centered around the fish body (`x: 2.6..18.4`, `y: 5.6..21.4`) for the welcome hero.
      heroViewBox: '1.6 4.6 17.8 17.8',
      body: 'M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z',
      eye: 'M14.6 7.4 h2 v2 h-2 Z',
      // Two 90°-joined rectangles rotated 45° (`^` with every corner an exact right angle).
      smileEye: 'M15.0 6.9 L17.0 8.9 L16.4 9.5 L15.0 8.1 L13.6 9.5 L13.0 8.9 Z',
      accent: '#EC0A6E',
    })

    const CLS = Object.freeze({
      root: 'fb-onb',
      header: 'fb-onb-header',
      titleGroup: 'fb-onb-title-group',
      title: 'fb-onb-title',
      headerActions: 'fb-onb-header-actions',
      scroll: 'fb-onb-scroll',
      shell: 'fb-onb-shell',
      stepper: 'fb-onb-stepper',
      stepItem: 'fb-onb-step',
      stepNum: 'fb-onb-step-num',
      stepLabel: 'fb-onb-step-label',
      card: 'fb-onb-card',
      pageHead: 'fb-onb-page-head',
      heading: 'fb-onb-heading',
      lead: 'fb-onb-lead',
      section: 'fb-onb-section',
      sectionHead: 'fb-onb-section-head',
      sectionTitle: 'fb-onb-section-title',
      hint: 'fb-onb-hint',
      status: 'fb-onb-status',
      tagRow: 'fb-onb-tag-row',
      error: 'fb-onb-error',
      callout: 'fb-onb-callout',
      calloutError: 'fb-onb-callout-error',
      pickerRow: 'fb-onb-picker-row',
      pickerField: 'fb-onb-picker-field',
      pickerLabel: 'fb-onb-picker-label',
      selectWrap: 'fb-onb-select-wrap',
      select: 'fb-onb-select',
      selectIcon: 'fb-onb-select-icon',
      pluginList: 'fb-onb-plugin-list',
      pluginRow: 'fb-onb-plugin-row',
      pluginMain: 'fb-onb-plugin-main',
      pluginName: 'fb-onb-plugin-name',
      pluginActions: 'fb-onb-plugin-actions',
      link: 'fb-onb-link',
      welcome: 'fb-onb-welcome',
      welcomeBadge: 'fb-onb-welcome-badge',
      welcomeTitle: 'fb-onb-welcome-title',
      welcomeText: 'fb-onb-welcome-text',
      summary: 'fb-onb-summary',
      summaryRow: 'fb-onb-summary-row',
      summaryKey: 'fb-onb-summary-key',
      summaryVal: 'fb-onb-summary-val',
      footer: 'fb-onb-footer',
      footerRight: 'fb-onb-footer-right',
      center: 'fb-onb-center',
      details: 'fb-onb-details',
      notOfferedList: 'fb-onb-not-offered',
    })

    const CSS_TOKENS = Object.freeze({
      headerMinHeight: '52px',
      headerPadding: '10px 28px',
      headerStart: '20px',
      shellMaxWidth: '640px',
      cardPadding: '24px',
      selectHeight: '36px',
      selectLineHeight: '20px',
      selectPadY: '7px',
    })

    const css = [
      `.${CLS.root}{display:flex;flex-direction:column;flex:1;width:100%;height:100%;min-width:0;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13);line-height:1.5}`,
      `.${CLS.header}{box-sizing:border-box;flex:none;display:flex;align-items:center;gap:8px;min-height:${CSS_TOKENS.headerMinHeight};padding:${CSS_TOKENS.headerPadding};padding-inline-start:max(${CSS_TOKENS.headerStart}, var(--dsh-frame-leading-clearance,0px));border-bottom:.5px solid var(--dsw-alias-border-l3)}`,
      `.${CLS.titleGroup}{display:inline-flex;align-items:center;gap:8px;min-width:0}`,
      `.${CLS.title}{font-size:14px;line-height:20px;font-weight:500;white-space:nowrap}`,
      `.${CLS.headerActions}{display:flex;align-items:center;gap:8px;margin-inline-start:auto;-webkit-app-region:no-drag}`,
      `.${CLS.scroll}{flex:1;min-height:0;overflow:auto;padding:28px 20px 36px;display:flex;justify-content:center;align-items:flex-start}`,
      `.${CLS.shell}{width:100%;max-width:${CSS_TOKENS.shellMaxWidth};display:grid;gap:20px}`,
      `.${CLS.stepper}{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;list-style:none;margin:0;padding:0}`,
      `.${CLS.stepItem}{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);font-size:12px;min-width:0}`,
      `.${CLS.stepItem}[data-step-state="${STEP_STATE.current}"]{border-color:color-mix(in srgb, var(--fb-accent,${FISH_MARK.accent}) 55%, var(--dsw-alias-border-l3));color:var(--dsw-alias-label-primary);font-weight:500}`,
      `.${CLS.stepItem}[data-step-state="${STEP_STATE.done}"]{color:var(--dsw-alias-label-secondary)}`,
      `.${CLS.stepNum}{flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;font-size:11px;font-weight:600;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}`,
      `.${CLS.stepItem}[data-step-state="${STEP_STATE.current}"] .${CLS.stepNum}{background:var(--fb-accent,${FISH_MARK.accent});color:#fff}`,
      `.${CLS.stepItem}[data-step-state="${STEP_STATE.done}"] .${CLS.stepNum}{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent);color:var(--dsw-alias-state-success-primary)}`,
      `.${CLS.stepLabel}{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
      `.${CLS.card}{display:grid;gap:20px;padding:${CSS_TOKENS.cardPadding};border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}`,
      `.${CLS.pageHead}{display:grid;gap:6px}`,
      `.${CLS.heading}{margin:0;font-size:18px;line-height:26px;font-weight:600;color:var(--dsw-alias-label-primary)}`,
      `.${CLS.lead}{margin:0;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary)}`,
      `.${CLS.section}{display:grid;gap:10px}`,
      `.${CLS.sectionHead}{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}`,
      `.${CLS.sectionTitle}{margin:0;font:var(--dsw-font-s-strong-14);color:var(--dsw-alias-label-primary)}`,
      `.${CLS.hint}{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}`,
      `.${CLS.status}{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}`,
      `.${CLS.tagRow}{display:inline-flex;align-items:center;gap:6px;color:inherit}`,
      `.${CLS.error}{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}`,
      `.${CLS.callout}{display:grid;gap:8px;padding:12px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}`,
      `.${CLS.callout} .${CLS.hint}{overflow-wrap:anywhere}`,
      `.${CLS.calloutError}{background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-module-platform));border:.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 28%, transparent)}`,
      `.${CLS.pickerRow}{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:12px;align-items:end}`,
      `@media (max-width:480px){.${CLS.pickerRow}{grid-template-columns:minmax(0,1fr)}}`,
      `.${CLS.pickerField}{display:grid;gap:6px;min-width:0}`,
      `.${CLS.pickerLabel}{margin:0;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary)}`,
      `.${CLS.selectWrap}{position:relative;display:flex;align-items:center;width:100%;min-width:0}`,
      // Keep native `<select>` inline-block layout (avoid `display:block`, which lets Chromium's
      // shadow-DOM picker arrow wrap) and hide `::picker-icon` so only our custom chevron renders.
      // Symmetric vertical padding (`7px` + `20px` line-height + `7px` + `1px` border) centers text cleanly.
      `.${CLS.select}{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:100%;min-width:0;min-height:${CSS_TOKENS.selectHeight};line-height:${CSS_TOKENS.selectLineHeight};padding-block:${CSS_TOKENS.selectPadY};padding-inline:12px 36px;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:.5px solid var(--dsw-alias-border-l4,var(--dsw-alias-border-l3));border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-base));font-family:var(--dsw-font-family);font-size:13px;color:var(--dsw-alias-label-primary);cursor:pointer}`,
      `.${CLS.select}::picker-icon{display:none}`,
      `.${CLS.select}::-ms-expand{display:none}`,
      `.${CLS.select}:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}`,
      `.${CLS.select}:disabled{opacity:.55;cursor:not-allowed}`,
      `.${CLS.selectIcon}{position:absolute;inset-inline-end:12px;top:50%;transform:translateY(-50%);pointer-events:none;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary)}`,
      `.${CLS.select}:disabled+.${CLS.selectIcon}{opacity:.55}`,
      `.${CLS.pluginList}{display:grid;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);overflow:hidden}`,
      `.${CLS.pluginRow}{display:flex;align-items:center;gap:12px;padding:12px 14px}`,
      `.${CLS.pluginRow}+.${CLS.pluginRow}{border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.${CLS.pluginMain}{flex:1;min-width:0;display:grid;gap:3px}`,
      `.${CLS.pluginName}{font-family:var(--dsw-font-markdown-code-font-family);font-weight:500;overflow-wrap:anywhere}`,
      `.${CLS.pluginActions}{display:flex;align-items:center;gap:8px;flex-shrink:0}`,
      `.${CLS.link}{color:var(--dsw-alias-link,var(--fb-accent,${FISH_MARK.accent}));font-size:12px;text-decoration:none;justify-self:start}`,
      `.${CLS.welcome}{display:grid;justify-items:center;text-align:center;gap:14px;padding:12px 4px 4px}`,
      `.${CLS.welcomeBadge}{display:inline-flex;align-items:center;justify-content:center;padding:16px 0 8px;color:var(--dsw-alias-label-primary)}`,
      `.${CLS.welcomeTitle}{margin:0;font-size:20px;line-height:28px;font-weight:600;color:var(--dsw-alias-label-primary)}`,
      `.${CLS.welcomeText}{margin:0;max-width:460px;font-size:13px;line-height:1.7;color:var(--dsw-alias-label-secondary)}`,
      `.${CLS.summary}{width:100%;display:grid;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);text-align:start;overflow:hidden}`,
      `.${CLS.summaryRow}{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;font-size:12px}`,
      `.${CLS.summaryRow}+.${CLS.summaryRow}{border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.${CLS.summaryKey}{color:var(--dsw-alias-label-tertiary);flex-shrink:0}`,
      `.${CLS.summaryVal}{color:var(--dsw-alias-label-primary);font-weight:500;text-align:end;overflow-wrap:anywhere}`,
      `.${CLS.footer}{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding-top:4px;border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.${CLS.footerRight}{display:flex;align-items:center;gap:8px;margin-inline-start:auto}`,
      `.${CLS.center}{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:48px 20px;text-align:center;color:var(--dsw-alias-label-tertiary)}`,
      `.${CLS.details}{font-size:12px;color:var(--dsw-alias-label-tertiary)}`,
      `.${CLS.notOfferedList}{margin:6px 0 0;padding-inline-start:18px;display:grid;gap:4px}`,
    ].join('')

    const en = {
      defaultTitle: 'Fishball',
      preparing: 'Preparing Fishball…',
      skipAll: 'Skip setup',
      back: 'Back',
      next: 'Next',
      skipStep: 'Skip for now',
      continue: 'Continue',
      'step.fishball-model': 'Fishball default model',
      'step.watchdog': 'Watchdog',
      'step.memory': 'Memory & Context',
      'step.welcome': 'Welcome',
      'model.title': 'Set the default model Fishball follows',
      'model.lead': 'Fishball runs in its own private DSH instance and always follows that DSH\'s default model. Sync your model providers from this DSH to Fishball, then choose the default model and reasoning effort Fishball should use.',
      'model.syncSection': '1. Sync providers to Fishball',
      'model.syncButton': 'Sync models from DSH',
      'model.syncing': 'Syncing models…',
      'model.syncDoneAdded': 'Synced {count} provider(s) to Fishball.',
      'model.syncDoneAlready': 'Providers are already up to date ({count} available in Fishball).',
      'model.syncDoneEmpty': 'No API-key providers were found to sync from this DSH. Add a provider in DSH Settings → Models, or log in inside Fishball later.',
      'model.syncPartialFailed': '{count} provider(s) could not be synced.',
      'model.syncNotOffered': 'Not synced automatically ({count})',
      'model.syncNotReady': 'Waiting for Fishball to finish starting…',
      'model.syncFailed': 'Could not sync models ({code}).',
      'model.pickSection': '2. Choose Fishball\'s DSH default model',
      'model.refresh': 'Refresh models',
      'model.modelLabel': 'Model',
      'model.modelPlaceholder': 'Select a model',
      'model.effortLabel': 'Reasoning effort',
      'model.effortPlaceholder': 'Select effort',
      'model.effortSelectModelFirst': 'Select a model first',
      'model.effortNotSupported': 'Not applicable',
      'model.effortHint': 'Pick a reasoning effort for this model to save your selection.',
      'model.saved': 'Fishball\'s DSH default model set to {model}.',
      'model.saveFailed': 'Could not save the selected model. Please try again.',
      'model.empty': 'No models are available in Fishball yet. Click "Sync models from DSH" above, or configure a model in DSH Settings first.',
      'model.effort': '{model} · {effort}',
      'watchdog.title': 'Configure Watchdog model',
      'watchdog.lead': 'Watchdog supervises sessions you hand over to Fishball and can automatically handle in-scope permission approvals using its own dedicated model.',
      'watchdog.label': 'Watchdog model',
      'watchdog.disabled': 'Disabled (no model selected)',
      'watchdog.tip': 'A fast, lightweight model works great for Watchdog checks. You can change or disable this anytime in Plugins, under dsh-connector-watchdog.',
      'watchdog.checking': 'Checking Watchdog status…',
      'watchdog.loading': 'Loading models from this DSH…',
      'watchdog.none': 'No models are configured in this DSH yet.',
      'watchdog.failed': 'Could not read available models from this DSH.',
      'watchdog.saved': 'Watchdog model saved.',
      'watchdog.saveFailed': 'Could not save the Watchdog model. Please try again.',
      'watchdog.missing': 'Watchdog (dsh-connector-watchdog) is not installed in this DSH.',
      'watchdog.missingHint': 'Continue without it for now. To add it later, install dsh-agent-connector (it includes Watchdog) from Plugins in this DSH, then choose Watchdog\'s model under dsh-connector-watchdog.',
      'watchdog.notEnabled': 'Watchdog is installed, but currently disabled.',
      'watchdog.notEnabledHint': 'Continue for now. To use it, enable dsh-connector-watchdog in Plugins and choose its model there.',
      'watchdog.error': 'Watchdog encountered a loading error and is currently unavailable.',
      'watchdog.errorHint': 'Continue for now, and check Watchdog\'s status in Plugins to resolve the issue and configure it later.',
      'watchdog.schemaOld': 'The currently loaded Watchdog version does not expose a dedicated model setting yet. Continue for now and configure it once updated.',
      'watchdog.openPlugins': 'Open Plugins',
      'memory.title': 'Add a memory or context plugin (recommended)',
      'memory.lead': 'Fishball has no built-in long-term memory. Installing a memory or long-context plugin helps Fishball remember your preferences, project context, and long-running work.',
      'memory.installed': 'Installed',
      'memory.install': 'Install',
      'memory.source': 'Source',
      'memory.desc.meowMemory': 'Lightweight 7-layer SQLite cross-session memory with BM25 retrieval for preferences, rules, and lessons.',
      'memory.desc.autoMemory': 'Local-first automatic memory with per-turn consolidation, smart recall, and cross-tool memory import.',
      'memory.desc.memsearch': 'Persistent memory backed by human-readable Markdown files and Milvus hybrid vector + BM25 search.',
      'memory.desc.billionContext': 'Model-driven context compression for ultra-long sessions that lowers window overflow risk and token usage.',
      'memory.readyNote': 'Nice! Fishball has recommended plugin(s) installed ({names}).',
      'memory.skipNote': 'Installing a plugin restarts Fishball automatically in the background. You can also skip this step and install plugins later in Plugins → Fishball.',
      'memory.loading': 'Checking installed Fishball plugins…',
      'memory.loadFailed': 'Could not check installed Fishball plugins right now.',
      'welcome.title': 'Welcome to Fishball',
      'welcome.body': '{lead} {handover}',
      'welcome.ready': 'Everything is ready for you.',
      'welcome.readyOptional': 'Fishball is ready. Optional, and can be set up later in Plugins: {items}.',
      'welcome.notReady': 'Almost ready. Not set up yet: {items}.',
      'welcome.handover': 'Hand over any session whenever you want an extra pair of hands, and Fishball will keep watch, coordinate tasks, and nudge you only when it truly needs you.',
      'welcome.item.fishball': 'Fishball default model',
      'welcome.item.watchdog': 'Watchdog',
      'welcome.item.memory': 'memory',
      'welcome.itemSeparator': ', ',
      'welcome.start': 'Start using Fishball',
      'welcome.starting': 'Opening Fishball…',
      'welcome.summaryFishball': 'Fishball default model',
      'welcome.summaryWatchdog': 'Watchdog model',
      'welcome.summaryMemory': 'Memory & context plugin',
      'welcome.notSet': 'Not configured yet (can be set later)',
      'welcome.notInstalled': 'None installed yet (optional)',
    }

    const zh = {
      defaultTitle: 'Fishball',
      preparing: '正在准备 Fishball…',
      skipAll: '跳过引导',
      back: '上一步',
      next: '下一步',
      skipStep: '暂不配置',
      continue: '继续',
      'step.fishball-model': 'Fishball 默认模型',
      'step.watchdog': 'Watchdog 模型',
      'step.memory': '记忆与上下文',
      'step.welcome': '开始使用',
      'model.title': '配置 Fishball 跟随的默认模型',
      'model.lead': 'Fishball 运行在独立的私有 DSH 子实例中，并始终跟随该 DSH 的默认模型。先一键把当前 DSH 的模型提供商同步过去，再选择 Fishball 要使用的默认模型与思考强度。',
      'model.syncSection': '1. 同步模型到 Fishball',
      'model.syncButton': '从当前 DSH 同步模型',
      'model.syncing': '正在同步模型…',
      'model.syncDoneAdded': '已同步 {count} 个模型提供商到 Fishball。',
      'model.syncDoneAlready': '模型提供商已同步（Fishball 中已有 {count} 个可用）。',
      'model.syncDoneEmpty': '当前 DSH 中没有可同步的 API Key 提供商。请先在 DSH 设置 → 模型中添加，或稍后在 Fishball 内登录。',
      'model.syncPartialFailed': '有 {count} 个提供商未能同步。',
      'model.syncNotOffered': '未自动同步（{count} 个）',
      'model.syncNotReady': '正在等待 Fishball 启动完成…',
      'model.syncFailed': '同步模型失败（{code}）。',
      'model.pickSection': '2. 选择 Fishball 所在 DSH 的默认模型',
      'model.refresh': '刷新模型列表',
      'model.modelLabel': '模型',
      'model.modelPlaceholder': '请选择模型',
      'model.effortLabel': '思考强度',
      'model.effortPlaceholder': '请选择思考强度',
      'model.effortSelectModelFirst': '请先选择模型',
      'model.effortNotSupported': '不支持调整',
      'model.effortHint': '请为所选模型选择一个思考强度以保存配置。',
      'model.saved': '已将 Fishball 所在 DSH 的默认模型设为 {model}。',
      'model.saveFailed': '未能保存所选模型，请重试。',
      'model.empty': 'Fishball 中暂时还没有可用模型。请点击上方“从当前 DSH 同步模型”，或先在 DSH 设置中配置模型。',
      'model.effort': '{model} · {effort}',
      'watchdog.title': '配置 Watchdog 模型',
      'watchdog.lead': 'Watchdog 会在后台监督交由 Fishball 托管的会话，并使用独立模型自动判断并处理授权范围内的权限请求。',
      'watchdog.label': 'Watchdog 模型',
      'watchdog.disabled': '未配置（暂不启用 Watchdog）',
      'watchdog.tip': '建议为 Watchdog 选择响应较快、性价比高的模型。之后随时可在“插件”中的 dsh-connector-watchdog 下修改或停用。',
      'watchdog.checking': '正在检查 Watchdog 状态…',
      'watchdog.loading': '正在读取当前 DSH 的可用模型…',
      'watchdog.none': '当前 DSH 还没有配置模型。',
      'watchdog.failed': '无法读取当前 DSH 的可用模型。',
      'watchdog.saved': 'Watchdog 模型已保存。',
      'watchdog.saveFailed': '未能保存 Watchdog 模型，请重试。',
      'watchdog.missing': '当前 DSH 尚未安装 Watchdog（dsh-connector-watchdog）。',
      'watchdog.missingHint': '可以先继续。之后需要时，在当前 DSH 的插件页安装 dsh-agent-connector（包含 Watchdog），再在 dsh-connector-watchdog 下选择它的模型。',
      'watchdog.notEnabled': 'Watchdog 已安装，但当前未启用。',
      'watchdog.notEnabledHint': '可以先继续。需要时在插件页启用 dsh-connector-watchdog，再在那里选择模型。',
      'watchdog.error': 'Watchdog 插件加载出错，当前不可用。',
      'watchdog.errorHint': '可以先继续，之后在插件页查看并修复 Watchdog 错误后再配置。',
      'watchdog.schemaOld': '当前加载的 Watchdog 版本尚未包含独立模型配置项。可以先继续，更新后再来配置。',
      'watchdog.openPlugins': '打开插件页',
      'memory.title': '推荐配置记忆或上下文插件',
      'memory.lead': 'Fishball 本身不内置长期记忆。建议安装一个记忆或长上下文插件，帮助 Fishball 在跨会话与超长任务中记住偏好与项目背景。',
      'memory.installed': '已安装',
      'memory.install': '安装',
      'memory.source': '来源',
      'memory.desc.meowMemory': '轻量跨会话长期记忆插件，基于七层 SQLite 存储与 BM25 检索，自动沉淀偏好、规则与经验。',
      'memory.desc.autoMemory': '本地优先的自动记忆插件，支持每轮自动整理与召回上下文，并可导入其他工具的历史记忆。',
      'memory.desc.memsearch': '基于可读 Markdown 文件与 Milvus 向量 + BM25 混合检索的持久化记忆插件。',
      'memory.desc.billionContext': '长对话主动上下文压缩插件，降低上下文溢出风险与 token 消耗，支撑超长会话运行。',
      'memory.readyNote': '太棒了！已为 Fishball 安装推荐插件（{names}）。',
      'memory.skipNote': '安装插件后 Fishball 会在后台自动重启加载。你也可以先跳过，随时在“插件 → Fishball”中管理插件。',
      'memory.loading': '正在检查 Fishball 已安装的插件…',
      'memory.loadFailed': '暂时无法读取 Fishball 已安装的插件列表。',
      'welcome.title': '欢迎来到 Fishball',
      'welcome.body': '{lead}{handover}',
      'welcome.ready': '一切都已为你准备妥当。',
      'welcome.readyOptional': 'Fishball 已就绪。以下为可选项，之后可在插件页设置：{items}。',
      'welcome.notReady': '即将就绪。尚未设置：{items}。',
      'welcome.handover': '随时把需要推进的会话交给 Fishball，它会默默帮你盯住进度、理顺任务，只在真正需要你拍板时轻轻提醒你。',
      'welcome.item.fishball': 'Fishball 默认模型',
      'welcome.item.watchdog': 'Watchdog',
      'welcome.item.memory': '记忆插件',
      'welcome.itemSeparator': '、',
      'welcome.start': '开始使用 Fishball',
      'welcome.starting': '正在进入 Fishball…',
      'welcome.summaryFishball': 'Fishball 默认模型',
      'welcome.summaryWatchdog': 'Watchdog 模型',
      'welcome.summaryMemory': '记忆与上下文插件',
      'welcome.notSet': '暂未配置（进入后可随时设置）',
      'welcome.notInstalled': '暂未安装（可选）',
    }

    function FishMark({ size, smiling = false }) {
      return h('svg', { width: size, height: size, viewBox: smiling ? FISH_MARK.heroViewBox : FISH_MARK.viewBox, 'aria-hidden': true },
        h('path', { d: FISH_MARK.body, fill: 'currentColor' }),
        h('path', { d: smiling ? FISH_MARK.smileEye : FISH_MARK.eye, fill: FISH_MARK.accent }))
    }

    /** Shared portal header drawn for both the preparing screen and the active wizard. */
    function PortalHeader({ title, skipLabel, skipDisabled, onSkip }) {
      return h('header', { className: CLS.header, 'data-window-drag': true },
        h('span', { className: CLS.titleGroup },
          h(FishMark, { size: ICON_PX.header }),
          h('span', { className: CLS.title }, title)),
        onSkip
          ? h('div', { className: CLS.headerActions },
            h(Button, {
              type: 'button', size: 'sm', variant: 'ghost', disabled: skipDisabled,
              'data-onboarding-skip-all': true,
              onClick: onSkip,
            }, skipLabel))
          : null)
    }

    /** Native select wrapped with the DSH chevron alignment styles used across onboarding steps. */
    function StyledSelect({ id, value, disabled, onChange, children, ...rest }) {
      return h('div', { className: CLS.selectWrap },
        h('select', {
          id,
          className: CLS.select,
          value,
          disabled,
          onChange: (event) => onChange(event.target.value),
          ...rest,
        }, children),
        h('span', { className: CLS.selectIcon, 'aria-hidden': true },
          h(IconChevronDownOutlineRegular, { size: ICON_PX.button })))
    }

    async function readJson(path, init, signal) {
      try {
        const response = await fetch(new URL(path, document.baseURI).toString(), signal === undefined ? init : { ...init, signal })
        const value = await response.json()
        if (typeof value?.ok === 'boolean') return value
      } catch { /* unreachable, aborted, or unreadable */ }
      return { ok: false, code: API.unreadable }
    }

    const fetchOnboardingState = (signal) => readJson(API.state, API.read, signal)
    const postOnboarding = (path, payload, signal) => readJson(path, { ...API.post, body: JSON.stringify(payload ?? {}) }, signal)

    const normalizeSelection = (value) => {
      if (value === null || typeof value !== 'object') return null
      const provider = typeof value[MODEL.providerField] === 'string' ? value[MODEL.providerField].trim() : ''
      const model = typeof value[MODEL.modelField] === 'string' ? value[MODEL.modelField].trim() : ''
      if (provider === '' || model === '') return null
      const effort = typeof value[MODEL.effortField] === 'string' ? value[MODEL.effortField].trim() : ''
      return effort === '' ? { provider, model } : { provider, model, reasoningEffort: effort }
    }

    const selectionKey = (selection) => (selection === null ? MODEL.unset
      : JSON.stringify([selection.provider, selection.model, selection.reasoningEffort ?? MODEL.effortless]))

    const sameSelection = (a, b) => a !== null && b !== null
      && a.provider === b.provider && a.model === b.model && (a.reasoningEffort ?? null) === (b.reasoningEffort ?? null)

    function formatSelectionLabel(selection, catalog, t) {
      if (selection === null) return null
      for (const group of catalog?.groups ?? []) {
        if (group.id !== selection.provider) continue
        for (const entry of group.models ?? []) {
          if (entry.id !== selection.model) continue
          const base = group.name + MODEL.routeSeparator + entry.name
          if (!selection.reasoningEffort) return base
          const effort = (entry.reasoning?.efforts ?? []).find((item) => item.id === selection.reasoningEffort)
          return t('model.effort', { model: base, effort: effort?.name ?? selection.reasoningEffort })
        }
      }
      const fallback = selection.provider + MODEL.routeSeparator + selection.model
      return selection.reasoningEffort ? t('model.effort', { model: fallback, effort: selection.reasoningEffort }) : fallback
    }

    const modelKey = (provider, model) => JSON.stringify([provider, model])

    const sameModel = (a, b) => a !== null && b !== null && a.provider === b.provider && a.model === b.model

    function groupedModels(catalog) {
      return (catalog?.groups ?? []).map((group) => ({
        id: group.id,
        name: group.name,
        models: (group.models ?? []).map((entry) => ({
          key: modelKey(group.id, entry.id),
          provider: group.id,
          model: entry.id,
          name: entry.name,
          full: group.name + MODEL.routeSeparator + entry.name,
          efforts: entry.reasoning?.efforts ?? [],
        })),
      })).filter((group) => group.models.length > 0)
    }

    function groupedChoices(catalog, t) {
      return groupedModels(catalog).map((group) => ({
        id: group.id,
        name: group.name,
        choices: group.models.flatMap((entry) => {
          const base = { provider: entry.provider, model: entry.model }
          const build = (selection, label, effort) => ({ key: selectionKey(selection), label, name: entry.name, effort, selection })
          return entry.efforts.length === 0
            ? [build(base, entry.full, null)]
            : entry.efforts.map((effort) => build({ ...base, reasoningEffort: effort.id }, t('model.effort', { model: entry.full, effort: effort.name }), effort.name))
        }),
      })).filter((group) => group.choices.length > 0)
    }

    /** Checks whether a node matches `{provider: string, model: string}` (rehydrated or serialized schemastery). */
    function isModelSchemaNode(node, refs) {
      const resolve = (entry) => (typeof entry === 'number' || typeof entry === 'string' ? refs?.[entry] : entry)
      const target = resolve(node)
      if (!target || target.type !== MODEL.schemaObject) return false
      const provider = resolve(target.dict?.[MODEL.providerField])
      const model = resolve(target.dict?.[MODEL.modelField])
      return provider?.type === MODEL.schemaString && model?.type === MODEL.schemaString
    }

    /** Checks whether a served schema object exposes a `{provider, model}` `model` field. */
    function hasWatchdogModelField(ctx, served) {
      if (served === undefined) return false
      const schemaService = ctx.get?.(FEATURE.settingsSchema)
      if (typeof schemaService?.rehydrate === 'function' && served.schema !== undefined) {
        try {
          const root = schemaService.rehydrate(served.schema)
          return isModelSchemaNode(root?.dict?.[FEATURE.watchdogField], undefined)
        } catch { /* fall through to raw schema inspection */ }
      }
      const raw = served.schema
      const rootNode = raw?.refs?.[raw?.uid] ?? raw
      return isModelSchemaNode(rootNode?.dict?.[FEATURE.watchdogField], raw?.refs)
    }

    /** Stable `useSyncExternalStore` subscription wrapper for a `{subscribe, getSnapshot}` source. */
    function useExternalStore(source) {
      const target = source ?? EMPTY_STORE
      const subscribe = React.useCallback((listener) => target.subscribe(listener), [target])
      const getSnapshot = React.useCallback(() => target.getSnapshot(), [target])
      return React.useSyncExternalStore(subscribe, getSnapshot)
    }

    /**
     * Classifies why Watchdog is absent from `configForms.describe()` using DSH's plugin manager
     * inventory (`listBundles` + `listPlugins`): distinguishes `error`, `loading`, `disabled`, and `missing`.
     */
    function diagnoseAbsentWatchdog(bundles, plugins) {
      const row = plugins.find((entry) => entry?.moduleName === WATCHDOG_PLUGIN.standalone || entry?.entryId === WATCHDOG_PLUGIN.rowId)
      const matchingBundles = bundles.filter((entry) => {
        if (!entry) return false
        if (entry.name === WATCHDOG_PLUGIN.standalone) return true
        const hasWatchdogRow = Array.isArray(entry.rows) && entry.rows.some((r) => r?.rowId === WATCHDOG_PLUGIN.rowId || r?.moduleName === WATCHDOG_PLUGIN.standalone)
        if (hasWatchdogRow) return true
        // Match the carrier bundle by name only when its rows are absent/empty (e.g. load failure
        // or disabled bundle whose rows were not expanded), avoiding false positives on older
        // connector versions whose non-empty rows do not include Watchdog.
        return entry.name === WATCHDOG_PLUGIN.carrier && (!Array.isArray(entry.rows) || entry.rows.length === 0)
      })
      if (row?.fiberPhase === WATCHDOG_PLUGIN.phaseFailed) {
        return { state: WATCHDOG_STATE.error, diagnostic: typeof row.diagnostic === 'string' && row.diagnostic.trim() !== '' ? row.diagnostic.trim() : null }
      }
      const erroredBundle = matchingBundles.find((entry) => entry.error !== undefined && entry.error !== null)
      if (erroredBundle !== undefined) {
        const detail = typeof erroredBundle.error.diagnostic === 'string' && erroredBundle.error.diagnostic.trim() !== ''
          ? erroredBundle.error.diagnostic.trim()
          : typeof erroredBundle.error.code === 'string' ? erroredBundle.error.code : null
        return { state: WATCHDOG_STATE.error, diagnostic: detail }
      }
      if (row?.fiberPhase === WATCHDOG_PLUGIN.phasePending || row?.fiberPhase === WATCHDOG_PLUGIN.phaseLoading) {
        return { state: WATCHDOG_STATE.loading, diagnostic: null }
      }
      const installedBundles = matchingBundles.filter(
        (entry) => entry.installed !== false && !(entry.availability === WATCHDOG_PLUGIN.missingAvailability && !entry.installed),
      )
      if (row !== undefined && row.enabled === false) return { state: WATCHDOG_STATE.disabled, diagnostic: null }
      if (installedBundles.length > 0 && installedBundles.every((entry) => entry.enabled === false)) {
        return { state: WATCHDOG_STATE.disabled, diagnostic: null }
      }
      if (row?.enabled === true || installedBundles.some((entry) => entry.enabled === true && entry.availability !== WATCHDOG_PLUGIN.missingAvailability)) {
        return { state: WATCHDOG_STATE.error, diagnostic: null }
      }
      return { state: WATCHDOG_STATE.missing, diagnostic: null }
    }

    /** Subscribes to Watchdog's served status, plugin-manager health & live `model` selection. */
    function useWatchdogModel(ctx, active, resolvePm) {
      const describe = React.useMemo(
        () => (typeof ctx.configForms?.describe === 'function' ? ctx.configForms.describe() : null),
        [ctx.configForms],
      )
      const mirrored = useExternalStore(describe)
      const scope = React.useMemo(
        () => (typeof ctx.configForms?.get === 'function' ? ctx.configForms.get(FEATURE.watchdogNs) : null),
        [ctx.configForms],
      )
      const snapshot = useExternalStore(scope)
      const [pmInfo, setPmInfo] = React.useState({ loaded: false, bundles: [], plugins: [] })

      React.useEffect(() => {
        if (!active) return undefined
        let live = true
        let seq = 0
        const read = () => {
          const ticket = ++seq
          const pm = resolvePm(ctx, ctx.remote)
          const hasPm = typeof pm?.listBundles === 'function' || typeof pm?.listPlugins === 'function'
          if (!hasPm) {
            setPmInfo({ loaded: true, bundles: [], plugins: [] })
            return
          }
          const readBundles = typeof pm?.listBundles === 'function'
            ? Promise.resolve().then(() => pm.listBundles()).then((res) => (res?.ok && Array.isArray(res.value) ? res.value : []), () => [])
            : Promise.resolve([])
          const readPlugins = typeof pm?.listPlugins === 'function'
            ? Promise.resolve().then(() => pm.listPlugins()).then((res) => (res?.ok && Array.isArray(res.value) ? res.value : []), () => [])
            : Promise.resolve([])
          void Promise.all([readBundles, readPlugins]).then(([bundles, plugins]) => {
            if (live && ticket === seq) setPmInfo({ loaded: true, bundles, plugins })
          })
        }
        read()
        // Keep listeners attached even if `remote.pluginManager` mounts asynchronously after activation.
        const offChanged = typeof ctx.remote?.$on === 'function' ? ctx.remote.$on(WATCHDOG_PLUGIN.changedEvent, read) : undefined
        const offReset = typeof ctx.on === 'function' ? ctx.on(WATCHDOG_PLUGIN.resetEvent, read) : undefined
        return () => { live = false; offChanged?.(); offReset?.() }
      }, [ctx, active, resolvePm])

      const describeLoading = describe !== null && mirrored?.view === undefined && snapshot?.status !== MODEL.configReady
      const served = Array.isArray(mirrored?.view?.namespaces)
        ? mirrored.view.namespaces.find((entry) => entry.ns === FEATURE.watchdogNs)
        : undefined
      const available = served !== undefined || (describe === null && snapshot?.status === MODEL.configReady)
      const supportsModel = served !== undefined ? hasWatchdogModelField(ctx, served) : available
      const saved = normalizeSelection(snapshot?.value?.[FEATURE.watchdogField])
      const writable = snapshot?.writable !== false && snapshot?.status !== MODEL.configUnavailable

      let state
      let diagnostic = null
      if (describeLoading || (active && !available && !pmInfo.loaded)) {
        state = WATCHDOG_STATE.loading
      } else if (!available) {
        const diagnosed = diagnoseAbsentWatchdog(pmInfo.bundles, pmInfo.plugins)
        state = diagnosed.state
        diagnostic = diagnosed.diagnostic
      } else if (!supportsModel) {
        state = WATCHDOG_STATE.unsupported
      } else {
        state = WATCHDOG_STATE.ready
      }
      return { state, diagnostic, saved, scope, writable }
    }

    function makeOnboardingGate({ ctx, t, statusT, shared, syncKit, fishballKit, holdPortal, localState }) {
      const resolvePm = fishballKit.resolvePluginManager
      const inventory = fishballKit.getInventory(ctx.remote, () => resolvePm(ctx, ctx.remote))
      // Once this browser session knows onboarding is finished, subsequent portal opens yield to
      // the frame synchronously with zero loading flash and zero background polling.
      const sessionState = localState ?? { completedLocally: false }

      /** Page 1: Sync models from DSH + choose Fishball's DSH default model and reasoning effort via side-by-side dropdowns. */
      function FishballModelStep({ childReady, canRefresh, model, catalog, onRefreshState, onModelSaved }) {
        const [syncView, setSyncView] = React.useState({ phase: SYNC.idle })
        const [selectedModelKey, setSelectedModelKey] = React.useState(null)
        const [savingKey, setSavingKey] = React.useState(null)
        const [saveState, setSaveState] = React.useState({ status: null, label: null })
        const [refreshing, setRefreshing] = React.useState(false)
        const modelSelectId = React.useId()
        const effortSelectId = React.useId()
        const mounted = React.useRef(true)
        const savingRef = React.useRef(false)
        React.useEffect(() => {
          mounted.current = true
          return () => { mounted.current = false }
        }, [])

        const reasonText = (code) => (syncKit.paths.reasons.includes(code) ? statusT('syncReason.' + code) : code)
        const syncErrorText = (code) => {
          if (code === syncKit.paths.busy) return statusT('sync.busy')
          if (syncKit.paths.restarted.includes(code)) return statusT('sync.restarted')
          return t('model.syncFailed', { code })
        }

        const handleSync = async () => {
          if (!childReady || syncView.phase === SYNC.syncing) return
          setSyncView({ phase: SYNC.syncing })
          const checked = await syncKit.request(syncKit.paths.check)
          if (!mounted.current) return
          if (!checked.ok) {
            setSyncView({ phase: SYNC.error, code: checked.error.code })
            return
          }
          const { checkId, missing, notOffered, present } = checked.result
          let addedCount = 0
          let failedCount = 0
          if (missing.length > 0) {
            const added = await syncKit.request(syncKit.paths.add, { checkId, ids: missing.map((entry) => entry.id) })
            if (!mounted.current) return
            if (!added.ok) {
              setSyncView({ phase: SYNC.error, code: added.error.code })
              return
            }
            addedCount = added.result.items.filter((item) => item.outcome === syncKit.paths.outcome.added).length
            failedCount = added.result.items.filter((item) => item.outcome === syncKit.paths.outcome.failed).length
          }
          setSyncView({ phase: SYNC.done, addedCount, failedCount, present: present + addedCount, notOffered })
          await onRefreshState()
        }

        const saveSelection = async (selection, label) => {
          if (!childReady || savingRef.current || savingKey !== null) return false
          savingRef.current = true
          setSavingKey(selectionKey(selection))
          setSaveState({ status: null, label: null })
          let answer
          try {
            answer = await postOnboarding(API.model, selection)
          } finally {
            savingRef.current = false
          }
          if (!mounted.current) return false
          setSavingKey(null)
          if (answer.ok) {
            const saved = normalizeSelection(answer.model) ?? selection
            setSelectedModelKey(null)
            onModelSaved(saved)
            setSaveState({ status: STATE_DOT.done, label })
            return true
          }
          setSaveState({ status: STATE_DOT.error, label: null })
          return false
        }

        const handleRefresh = async () => {
          if (!canRefresh || refreshing) return
          setRefreshing(true)
          await onRefreshState()
          if (mounted.current) setRefreshing(false)
        }

        const groups = groupedModels(catalog)
        const allModels = groups.flatMap((group) => group.models)
        const selectedEntry = selectedModelKey !== null ? (allModels.find((entry) => entry.key === selectedModelKey) ?? null) : null
        const hasSelectedEntry = selectedEntry !== null
        React.useEffect(() => {
          if (selectedModelKey !== null && !hasSelectedEntry) setSelectedModelKey(null)
        }, [selectedModelKey, hasSelectedEntry])
        const activeModel = selectedEntry ?? (model !== null ? (allModels.find((entry) => sameModel(entry, model)) ?? null) : null)

        const handleSelectModel = (nextKey) => {
          if (!childReady || savingRef.current || savingKey !== null || nextKey === MODEL.unset) return
          const entry = allModels.find((item) => item.key === nextKey)
          if (entry === undefined) return
          if (entry.efforts.length === 0) {
            void saveSelection({ provider: entry.provider, model: entry.model }, entry.full)
          } else {
            setSelectedModelKey(entry.key)
            setSaveState({ status: null, label: null })
          }
        }

        const handleSelectEffort = (nextEffortId) => {
          if (!childReady || savingRef.current || savingKey !== null || activeModel === null || nextEffortId === MODEL.unset) return
          const effort = activeModel.efforts.find((item) => item.id === nextEffortId)
          if (effort === undefined) return
          void saveSelection(
            { provider: activeModel.provider, model: activeModel.model, reasoningEffort: effort.id },
            t('model.effort', { model: activeModel.full, effort: effort.name }),
          )
        }

        const savedKey = model !== null ? modelKey(model.provider, model.model) : MODEL.unset
        const modelSelectValue = activeModel !== null ? activeModel.key : savedKey
        const hasUnlistedSavedModel = activeModel === null && model !== null
        const hasEfforts = activeModel !== null && activeModel.efforts.length > 0
        const isActiveSaved = activeModel !== null && sameModel(activeModel, model)
        const savedEffortId = isActiveSaved && model?.reasoningEffort ? model.reasoningEffort : MODEL.unset
        const effortValue = hasEfforts ? savedEffortId : MODEL.unset
        const effortDisabled = !childReady || savingKey !== null || !hasEfforts
        const hasUnlistedSavedEffort = hasEfforts && effortValue !== MODEL.unset && !activeModel.efforts.some((item) => item.id === effortValue)

        const syncing = syncView.phase === SYNC.syncing
        const allFailed = syncView.phase === SYNC.done && syncView.addedCount === 0 && syncView.failedCount > 0

        return h(React.Fragment, null,
          h('div', { className: CLS.pageHead },
            h('h2', { className: CLS.heading }, t('model.title')),
            h('p', { className: CLS.lead }, t('model.lead'))),
          h('section', { className: CLS.section, 'data-onboarding-sync': syncView.phase },
            h('div', { className: CLS.sectionHead },
              h('h3', { className: CLS.sectionTitle }, t('model.syncSection')),
              h(Button, {
                type: 'button', size: 'sm', variant: 'primary',
                disabled: !childReady || syncing, 'aria-busy': syncing,
                'data-onboarding-sync-button': true,
                onClick: () => void handleSync(),
              }, syncing ? t('model.syncing') : t('model.syncButton'))),
            !childReady ? h('p', { className: CLS.status, role: 'status' }, h(StateDot, { state: STATE_DOT.ongoing, size: ICON_PX.dot }), t('model.syncNotReady')) : null,
            syncView.phase === SYNC.error ? h('p', { className: CLS.error, role: 'alert' }, h(StateDot, { state: STATE_DOT.error, size: ICON_PX.dot }), syncErrorText(syncView.code)) : null,
            syncView.phase === SYNC.done ? h('div', { className: CLS.callout, role: 'status' },
              allFailed
                ? h('p', { className: CLS.error }, h(StateDot, { state: STATE_DOT.error, size: ICON_PX.dot }), t('model.syncPartialFailed', { count: syncView.failedCount }))
                : h('p', { className: CLS.status },
                  h(StateDot, { state: syncView.failedCount > 0 ? STATE_DOT.error : STATE_DOT.done, size: ICON_PX.dot }),
                  syncView.addedCount > 0 ? t('model.syncDoneAdded', { count: syncView.addedCount })
                    : syncView.present > 0 ? t('model.syncDoneAlready', { count: syncView.present })
                      : t('model.syncDoneEmpty')),
              !allFailed && syncView.failedCount > 0 ? h('p', { className: CLS.error }, t('model.syncPartialFailed', { count: syncView.failedCount })) : null,
              syncView.notOffered.length > 0 ? h('details', { className: CLS.details },
                h('summary', null, t('model.syncNotOffered', { count: syncView.notOffered.length })),
                h('ul', { className: CLS.notOfferedList }, syncView.notOffered.map((entry) => h('li', { key: entry.id },
                  h('strong', null, entry.name), SEP.reason, reasonText(entry.reason))))) : null) : null),
          h('section', { className: CLS.section, 'data-onboarding-model-picker': true },
            h('div', { className: CLS.sectionHead },
              h('h3', { className: CLS.sectionTitle }, t('model.pickSection')),
              h(Button, {
                type: 'button', size: 'sm', variant: 'ghost',
                icon: h(IconRefreshOutlineRegular, { size: ICON_PX.button }),
                disabled: refreshing || !canRefresh,
                'data-onboarding-model-refresh': true,
                onClick: () => void handleRefresh(),
              }, t('model.refresh'))),
            groups.length === 0
              ? h('div', { className: CLS.callout, 'data-onboarding-model-empty': true }, h('p', { className: CLS.hint }, t('model.empty')))
              : h('div', { className: CLS.pickerRow },
                h('div', { className: CLS.pickerField },
                  h('label', { className: CLS.pickerLabel, htmlFor: modelSelectId }, t('model.modelLabel')),
                  h(StyledSelect, {
                    id: modelSelectId,
                    value: modelSelectValue,
                    disabled: !childReady || savingKey !== null,
                    'data-onboarding-model-select': true,
                    onChange: handleSelectModel,
                  },
                    h('option', { value: MODEL.unset, disabled: modelSelectValue !== MODEL.unset }, t('model.modelPlaceholder')),
                    hasUnlistedSavedModel
                      ? h('option', { value: savedKey }, model.provider + MODEL.routeSeparator + model.model)
                      : null,
                    groups.map((group) => h('optgroup', { key: group.id, label: group.name },
                      group.models.map((entry) => h('option', { key: entry.key, value: entry.key }, entry.name)))))),
                h('div', { className: CLS.pickerField },
                  h('label', { className: CLS.pickerLabel, htmlFor: effortSelectId }, t('model.effortLabel')),
                  h(StyledSelect, {
                    id: effortSelectId,
                    value: effortValue,
                    disabled: effortDisabled,
                    'data-onboarding-effort-select': true,
                    'data-onboarding-effort-model': modelSelectValue,
                    onChange: handleSelectEffort,
                  },
                    modelSelectValue === MODEL.unset
                      ? h('option', { value: MODEL.unset }, t('model.effortSelectModelFirst'))
                      : !hasEfforts
                        ? h('option', { value: MODEL.unset }, t('model.effortNotSupported'))
                        : h(React.Fragment, null,
                          h('option', { value: MODEL.unset, disabled: effortValue !== MODEL.unset }, t('model.effortPlaceholder')),
                          hasUnlistedSavedEffort ? h('option', { value: effortValue }, effortValue) : null,
                          activeModel.efforts.map((effort) => h('option', { key: effort.id, value: effort.id }, effort.name)))))),
            hasEfforts && (!isActiveSaved || !model?.reasoningEffort)
              ? h('p', { className: CLS.hint, 'data-onboarding-effort-hint': true }, t('model.effortHint'))
              : null,
            saveState.status === STATE_DOT.done && saveState.label
              ? h('p', { className: CLS.status, role: 'status', 'data-onboarding-model-saved': true }, h(StateDot, { state: STATE_DOT.done, size: ICON_PX.dot }), t('model.saved', { model: saveState.label }))
              : null,
            saveState.status === STATE_DOT.error
              ? h('p', { className: CLS.error, role: 'alert' }, h(StateDot, { state: STATE_DOT.error, size: ICON_PX.dot }), t('model.saveFailed'))
              : null))
      }

      /** Page 2: Guide & inline model selector for Watchdog (`dsh-connector-watchdog.model`). */
      function WatchdogStep({ watchdog, mainCatalog }) {
        const [busy, setBusy] = React.useState(false)
        const [feedback, setFeedback] = React.useState(null)
        const selectId = React.useId()
        const mounted = React.useRef(true)
        React.useEffect(() => {
          mounted.current = true
          return () => { mounted.current = false }
        }, [])

        const choices = mainCatalog.status === MODEL.catalog.ready
          ? groupedChoices(mainCatalog.value, t).flatMap((group) => group.choices)
          : []
        const currentValue = selectionKey(watchdog.saved)

        const handlePick = async (value) => {
          if (busy || !watchdog.scope) return
          const choice = choices.find((entry) => entry.key === value)
          if (value !== MODEL.unset && choice === undefined) return
          setBusy(true)
          setFeedback(null)
          let accepted = false
          try {
            accepted = await (choice === undefined
              ? watchdog.scope.unset(FEATURE.watchdogField)
              : watchdog.scope.set(FEATURE.watchdogField, choice.selection))
          } catch { accepted = false }
          if (!mounted.current) return
          setBusy(false)
          setFeedback(accepted ? STATE_DOT.done : STATE_DOT.error)
        }

        const openPlugins = () => {
          const navigation = ctx.get?.(FEATURE.pluginNavigation)
          if (typeof navigation?.openList === 'function') navigation.openList()
          else ctx.get?.(FEATURE.layoutService)?.selectPanel?.(FEATURE.pluginsPanelId)
        }

        const renderUnavailableCallout = (state, dot, leadKey, hintKey, isError = false, diagnostic = null) => h(
          'div',
          { className: [CLS.callout, isError ? CLS.calloutError : ''].filter(Boolean).join(' '), 'data-onboarding-watchdog-state': state },
          h('p', { className: isError ? CLS.error : CLS.status, role: isError ? 'alert' : 'status' },
            h(StateDot, { state: dot, size: ICON_PX.dot }),
            t(leadKey)),
          diagnostic ? h('p', { className: CLS.hint }, diagnostic) : null,
          hintKey ? h('p', { className: CLS.hint }, t(hintKey)) : null,
          h('div', null, h(Button, { type: 'button', size: 'sm', variant: 'outline', onClick: openPlugins }, t('watchdog.openPlugins'))),
        )

        let body
        if (watchdog.state === WATCHDOG_STATE.loading) {
          body = h('p', { className: CLS.status, role: 'status', 'data-onboarding-watchdog-state': WATCHDOG_STATE.loading },
            h(StateDot, { state: STATE_DOT.ongoing, size: ICON_PX.dot }), t('watchdog.checking'))
        } else if (watchdog.state === WATCHDOG_STATE.missing) {
          body = renderUnavailableCallout(WATCHDOG_STATE.missing, STATE_DOT.idle, 'watchdog.missing', 'watchdog.missingHint')
        } else if (watchdog.state === WATCHDOG_STATE.disabled) {
          body = renderUnavailableCallout(WATCHDOG_STATE.disabled, STATE_DOT.idle, 'watchdog.notEnabled', 'watchdog.notEnabledHint')
        } else if (watchdog.state === WATCHDOG_STATE.error) {
          body = renderUnavailableCallout(WATCHDOG_STATE.error, STATE_DOT.error, 'watchdog.error', 'watchdog.errorHint', true, watchdog.diagnostic)
        } else if (watchdog.state === WATCHDOG_STATE.unsupported) {
          body = h('div', { className: CLS.callout, 'data-onboarding-watchdog-state': WATCHDOG_STATE.unsupported },
            h('p', { className: CLS.status }, h(StateDot, { state: STATE_DOT.idle, size: ICON_PX.dot }), t('watchdog.schemaOld')))
        } else {
          body = h('section', { className: CLS.section, 'data-onboarding-watchdog-state': WATCHDOG_STATE.ready },
            h('label', { className: CLS.sectionTitle, htmlFor: selectId }, t('watchdog.label')),
            h(StyledSelect, {
              id: selectId,
              value: currentValue,
              disabled: !watchdog.writable || busy,
              'data-onboarding-watchdog-select': true,
              onChange: (value) => void handlePick(value),
            },
              h('option', { value: MODEL.unset }, t('watchdog.disabled')),
              watchdog.saved !== null && !choices.some((entry) => entry.key === currentValue)
                ? h('option', { value: currentValue }, formatSelectionLabel(watchdog.saved, mainCatalog.value, t))
                : null,
              choices.map((choice) => h('option', { key: choice.key, value: choice.key }, choice.label))),
            mainCatalog.status === MODEL.catalog.loading ? h('p', { className: CLS.hint, role: 'status' }, t('watchdog.loading'))
              : mainCatalog.status === MODEL.catalog.failed ? h('p', { className: CLS.error, role: 'alert' }, t('watchdog.failed'))
                : choices.length === 0 ? h('p', { className: CLS.hint }, t('watchdog.none'))
                  : null,
            h('p', { className: CLS.hint }, t('watchdog.tip')),
            feedback === STATE_DOT.done ? h('p', { className: CLS.status, role: 'status', 'data-onboarding-watchdog-saved': true }, h(StateDot, { state: STATE_DOT.done, size: ICON_PX.dot }), t('watchdog.saved')) : null,
            feedback === STATE_DOT.error ? h('p', { className: CLS.error, role: 'alert' }, h(StateDot, { state: STATE_DOT.error, size: ICON_PX.dot }), t('watchdog.saveFailed')) : null)
        }

        return h(React.Fragment, null,
          h('div', { className: CLS.pageHead },
            h('h2', { className: CLS.heading }, t('watchdog.title')),
            h('p', { className: CLS.lead }, t('watchdog.lead'))),
          body)
      }

      /** Page 3: Recommended memory & long-context plugins with concise descriptions & shared install dialog. */
      function MemoryStep({ childPlugins, installedMemoryNames }) {
        React.useEffect(() => { void inventory.refresh() }, [])
        const installedSet = new Set(installedMemoryNames)
        const loading = childPlugins.status === STATE_DOT.ongoing

        return h(React.Fragment, null,
          h('div', { className: CLS.pageHead },
            h('h2', { className: CLS.heading }, t('memory.title')),
            h('p', { className: CLS.lead }, t('memory.lead'))),
          loading
            ? h('p', { className: CLS.status, role: 'status' }, h(StateDot, { state: STATE_DOT.ongoing, size: ICON_PX.dot }), t('memory.loading'))
            : null,
          childPlugins.status === STATE_DOT.error
            ? h('p', { className: CLS.error, role: 'alert' }, h(StateDot, { state: STATE_DOT.error, size: ICON_PX.dot }), t('memory.loadFailed'))
            : null,
          h('div', { className: CLS.pluginList, 'data-onboarding-memory-list': true },
            RECOMMENDED_PLUGINS.map((item) => {
              const present = installedSet.has(item.packageName)
              return h('div', { key: item.packageName, className: CLS.pluginRow, 'data-onboarding-memory-item': item.packageName },
                h('div', { className: CLS.pluginMain },
                  h('span', { className: CLS.pluginName }, item.packageName),
                  h('span', { className: CLS.hint }, t(item.descKey)),
                  h('a', { href: item.source, target: fishballKit.link.target, rel: fishballKit.link.rel, className: CLS.link }, t('memory.source'))),
                h('div', { className: CLS.pluginActions },
                  loading ? null
                    : present
                      ? h(Tag, { tone: TONE.info }, h('span', { className: CLS.tagRow }, h(StateDot, { state: STATE_DOT.done, size: ICON_PX.dot }), t('memory.installed')))
                      : h(Button, {
                        type: 'button', size: 'sm', variant: 'outline',
                        'data-onboarding-memory-install': item.packageName,
                        onClick: () => fishballKit.openDialog(item.spec),
                      }, t('memory.install'))))
            })),
          installedMemoryNames.length > 0
            ? h('div', { className: CLS.callout, role: 'status', 'data-onboarding-memory-ready': true },
              h('p', { className: CLS.status }, h(StateDot, { state: STATE_DOT.done, size: ICON_PX.dot }), t('memory.readyNote', { names: installedMemoryNames.join(SEP.list) })))
            : h('p', { className: CLS.hint }, t('memory.skipNote')))
      }

      /**
       * The welcome's lead sentence, from what is actually set (the user, 2026-11-28: it said
       * "Everything is ready" with two of three items unset). Watchdog and memory are optional, so
       * with Fishball's model set the page is ready and names them as optional; without it, the
       * page lists every unset item.
       */
      function welcomeLead({ fishballLabel, watchdogLabel, installedMemoryNames }) {
        const unset = [
          [fishballLabel === null, 'welcome.item.fishball'],
          [watchdogLabel === null, 'welcome.item.watchdog'],
          [installedMemoryNames.length === 0, 'welcome.item.memory'],
        ].filter(([missing]) => missing).map(([, key]) => t(key))
        const items = unset.join(t('welcome.itemSeparator'))
        if (unset.length === 0) return t('welcome.ready')
        return fishballLabel === null ? t('welcome.notReady', { items }) : t('welcome.readyOptional', { items })
      }

      /** Page 4: Warm welcome screen with concise setup summary and Start CTA. */
      function WelcomeStep({ fishballLabel, watchdogLabel, installedMemoryNames }) {
        return h('div', { className: CLS.welcome, 'data-onboarding-welcome': true },
          h('div', { className: CLS.welcomeBadge, 'aria-hidden': true }, h(FishMark, { size: ICON_PX.welcome, smiling: true })),
          h('h2', { className: CLS.welcomeTitle }, t('welcome.title')),
          h('p', { className: CLS.welcomeText }, t('welcome.body', { lead: welcomeLead({ fishballLabel, watchdogLabel, installedMemoryNames }), handover: t('welcome.handover') })),
          h('div', { className: CLS.summary },
            h('div', { className: CLS.summaryRow },
              h('span', { className: CLS.summaryKey }, t('welcome.summaryFishball')),
              h('span', { className: CLS.summaryVal }, fishballLabel ?? t('welcome.notSet'))),
            h('div', { className: CLS.summaryRow },
              h('span', { className: CLS.summaryKey }, t('welcome.summaryWatchdog')),
              h('span', { className: CLS.summaryVal }, watchdogLabel ?? t('welcome.notSet'))),
            h('div', { className: CLS.summaryRow },
              h('span', { className: CLS.summaryKey }, t('welcome.summaryMemory')),
              h('span', { className: CLS.summaryVal }, installedMemoryNames.length > 0 ? installedMemoryNames.join(SEP.list) : t('welcome.notInstalled')))))
      }

      /**
       * Active onboarding flow: owns status polling, Watchdog form subscription, child plugin list
       * and main catalog read ONLY while onboarding is checking or active. Once `onDone` fires,
       * this component unmounts so zero polls or subscriptions linger behind the live Fishball frame.
       */
      function OnboardingFlow({ title, renderFrame, onDone }) {
        useExternalStore(ctx.locale)
        const [instanceStatus] = shared.useInstanceStatus()
        const [gate, setGate] = React.useState({ status: GATE.loading, model: null, catalog: null, childReady: false })
        const watchdog = useWatchdogModel(ctx, gate.status === GATE.active, resolvePm)
        const childPlugins = fishballKit.useStore(inventory.child)
        const activeRef = React.useRef(false)
        const mountedRef = React.useRef(true)
        const finishingRef = React.useRef(false)
        const [stepIndex, setStepIndex] = React.useState(0)
        const [finishing, setFinishing] = React.useState(false)
        const [mainCatalog, setMainCatalog] = React.useState({ status: MODEL.catalog.loading, value: null })

        React.useEffect(() => {
          mountedRef.current = true
          return () => { mountedRef.current = false }
        }, [])

        // Keep the open portal panel mounted across transient child restarts or host reloads while onboarding is active.
        React.useEffect(() => {
          if (gate.status !== GATE.active) return undefined
          const release = holdPortal?.()
          return typeof release === 'function' ? release : undefined
        }, [gate.status])

        // Load main DSH's model catalog once onboarding becomes active (used by Watchdog & summary).
        React.useEffect(() => {
          if (gate.status !== GATE.active) return undefined
          let live = true
          Promise.resolve()
            .then(() => ctx.get?.(FEATURE.remoteModels)?.catalog?.())
            .then((answer) => {
              if (!live) return
              setMainCatalog(answer?.ok === true ? { status: MODEL.catalog.ready, value: answer.value } : { status: MODEL.catalog.failed, value: null })
            }, () => {
              if (live) setMainCatalog({ status: MODEL.catalog.failed, value: null })
            })
          return () => { live = false }
        }, [gate.status])

        const refreshState = React.useCallback(async (signal) => {
          const answer = await fetchOnboardingState(signal)
          if (!mountedRef.current || signal?.aborted || finishingRef.current) return
          if (!answer.ok) {
            if (!activeRef.current) onDone(false)
            return
          }
          if (answer.completed || answer.needed === false) {
            onDone(true)
            return
          }
          if (answer.needed === true) {
            activeRef.current = true
            setGate({ status: GATE.active, model: answer.model ?? null, catalog: answer.catalog ?? null, childReady: Boolean(answer.childReady) })
            return
          }
          setGate((current) => (current.status === GATE.active
            ? { ...current, childReady: Boolean(answer.childReady) }
            : { status: GATE.waiting, model: null, catalog: answer.catalog ?? null, childReady: false }))
        }, [onDone])

        // Serialized, abortable polling while probing initial onboarding state (paused if the child is blocked).
        const blockedBeforeStart = gate.status !== GATE.active && BLOCKED_CHILD_STATES.includes(instanceStatus?.state)
        const probing = (gate.status === GATE.loading || gate.status === GATE.waiting) && !blockedBeforeStart
        React.useEffect(() => {
          if (!probing) return undefined
          const abort = new AbortController()
          let inFlight = false
          const probe = () => {
            if (inFlight || document.hidden || abort.signal.aborted) return
            inFlight = true
            void refreshState(abort.signal).finally(() => { inFlight = false })
          }
          probe()
          const timer = setInterval(probe, API.pollMs)
          return () => { clearInterval(timer); abort.abort() }
        }, [probing, refreshState])

        // Recover `gate.childReady` automatically after an in-wizard child restart (e.g., Step 3
        // memory plugin install) once `instanceStatus` returns to `ready`.
        const needsRecoveryProbe = gate.status === GATE.active && !gate.childReady && instanceStatus?.state === READY_STATE
        React.useEffect(() => {
          if (!needsRecoveryProbe) return undefined
          const abort = new AbortController()
          void refreshState(abort.signal)
          return () => abort.abort()
        }, [needsRecoveryProbe, refreshState])

        const finish = async (outcome) => {
          if (finishingRef.current) return
          finishingRef.current = true
          setFinishing(true)
          const res = await postOnboarding(API.complete, { outcome })
          if (!mountedRef.current) return
          finishingRef.current = false
          setFinishing(false)
          onDone(res.ok === true)
        }

        // Done, or child failed/disabled/stopped before onboarding started: never block normal recovery UI.
        if (gate.status === GATE.done || blockedBeforeStart) return renderFrame()

        const portalTitle = title || t('defaultTitle')

        if (gate.status !== GATE.active) {
          return h('section', { className: CLS.root, 'aria-label': portalTitle, 'data-fishball-onboarding': gate.status },
            h(PortalHeader, {
              title: portalTitle,
              skipLabel: t('skipAll'),
              skipDisabled: finishing,
              onSkip: () => void finish(OUTCOME.skipped),
            }),
            h('div', { className: CLS.center },
              h(StateDot, { state: STATE_DOT.ongoing, size: ICON_PX.spinner }),
              h('p', { role: 'status' }, t('preparing'))))
        }

        const currentStep = STEPS[stepIndex]
        const instanceIsReady = instanceStatus === undefined || instanceStatus.state === READY_STATE
        const childReady = gate.childReady && instanceIsReady
        const canRefresh = childReady || instanceStatus?.state === READY_STATE
        const installedMemoryNames = RECOMMENDED_PLUGINS
          .filter((item) => childPlugins.bundles.some((bundle) => bundle.name === item.packageName))
          .map((item) => item.packageName)

        const fishballLabel = formatSelectionLabel(gate.model, gate.catalog, t)
        const watchdogLabel = formatSelectionLabel(watchdog.saved, mainCatalog.value, t)

        const stepHasValue = currentStep === STEP.fishballModel ? gate.model !== null
          : currentStep === STEP.watchdog ? watchdog.saved !== null
            : currentStep === STEP.memory ? installedMemoryNames.length > 0
              : true

        const pageBody = currentStep === STEP.fishballModel
          ? h(FishballModelStep, {
            childReady,
            canRefresh,
            model: gate.model,
            catalog: gate.catalog,
            onRefreshState: () => refreshState(),
            onModelSaved: (saved) => setGate((current) => ({ ...current, model: saved })),
          })
          : currentStep === STEP.watchdog
            ? h(WatchdogStep, { watchdog, mainCatalog })
            : currentStep === STEP.memory
              ? h(MemoryStep, { childPlugins, installedMemoryNames })
              : h(WelcomeStep, { fishballLabel, watchdogLabel, installedMemoryNames })

        const lastStep = stepIndex === STEPS.length - 1
        // Nothing to set here: "Continue" says moving on is the normal path, not a skip.
        const nothingToSet = currentStep === STEP.watchdog && WATCHDOG_UNCONFIGURABLE.includes(watchdog.state)
        const forward = stepHasValue ? { label: t('next'), primary: true }
          : nothingToSet ? { label: t('continue'), primary: true }
            : { label: t('skipStep'), primary: false }

        return h('section', { className: CLS.root, 'aria-label': portalTitle, 'data-fishball-onboarding': GATE.active, 'data-onboarding-step': currentStep },
          h(PortalHeader, {
            title: portalTitle,
            skipLabel: t('skipAll'),
            skipDisabled: finishing,
            onSkip: () => void finish(OUTCOME.skipped),
          }),
          h('div', { className: CLS.scroll },
            h('div', { className: CLS.shell },
              h('ol', { className: CLS.stepper, 'aria-label': portalTitle },
                STEPS.map((step, index) => {
                  const state = index < stepIndex ? STEP_STATE.done : index === stepIndex ? STEP_STATE.current : STEP_STATE.upcoming
                  return h('li', { key: step, className: CLS.stepItem, 'data-step-state': state },
                    h('span', { className: CLS.stepNum, 'aria-hidden': true }, index + 1),
                    h('span', { className: CLS.stepLabel }, t('step.' + step)))
                })),
              h('div', { className: CLS.card },
                pageBody,
                h('footer', { className: CLS.footer },
                  stepIndex > 0
                    ? h(Button, {
                      type: 'button', size: 'sm', variant: 'outline', disabled: finishing,
                      'data-onboarding-back': true,
                      onClick: () => setStepIndex((index) => Math.max(0, index - 1)),
                    }, t('back'))
                    : h('span'),
                  h('div', { className: CLS.footerRight },
                    lastStep
                      ? h(Button, {
                        type: 'button', size: 'sm', variant: 'primary', disabled: finishing,
                        'data-onboarding-start': true,
                        onClick: () => void finish(OUTCOME.completed),
                      }, finishing ? t('welcome.starting') : t('welcome.start'))
                      : h(Button, {
                        type: 'button', size: 'sm', variant: forward.primary ? 'primary' : 'outline',
                        'data-onboarding-next': true,
                        onClick: () => setStepIndex((index) => Math.min(STEPS.length - 1, index + 1)),
                      }, forward.label)))))))
      }

      /**
       * Thin portal gate registered with `dshConnectorUiPortal`. Yields straight to `renderFrame()`
       * with zero extra hooks or timers as soon as onboarding is completed or skipped.
       */
      return function OnboardingGate({ title, renderFrame }) {
        const [done, setDone] = React.useState(() => sessionState.completedLocally)
        const handleDone = React.useCallback((persistLocally) => {
          if (persistLocally) sessionState.completedLocally = true
          setDone(true)
        }, [])
        return done ? renderFrame() : h(OnboardingFlow, { title, renderFrame, onDone: handleDone })
      }
    }

    /**
     * Onboarding client sub-plugin started by `client.js` beside `instancePlugin` and `fishballPlugin`.
     * Registers its gate into `dshConnectorUiPortal` whenever that service is available (regardless
     * of plugin load order).
     */
    module.exports.onboardingPlugin = (shared, syncKit, fishballKit) => ({
      name: FEATURE.name,
      inject: ['locale', 'configForms', 'remote'],
      apply(ctx) {
        const t = ctx.locale.bind(FEATURE.ns)
        const statusT = ctx.locale.bind(shared.locale)
        ctx.effect(() => ctx.locale.register(FEATURE.ns, { en, zh }), FEATURE.name + ': dictionaries')
        ctx.effect(() => shared.mountStyle(FEATURE.styleId, css), FEATURE.name + ': styles')
        const localState = { completedLocally: false }
        ctx.inject([FEATURE.portalService], (scope) => {
          const portal = scope[FEATURE.portalService]
          if (portal?.apiVersion !== FEATURE.portalVersion || typeof portal.registerGate !== 'function') return
          const holdPortal = typeof portal.holdPortal === 'function' ? () => portal.holdPortal() : undefined
          const Gate = makeOnboardingGate({ ctx, t, statusT, shared, syncKit, fishballKit, holdPortal, localState })
          scope.effect(() => portal.registerGate(Gate), FEATURE.name + ': portal gate')
        })
      },
    })
    return module.exports
  },
})
