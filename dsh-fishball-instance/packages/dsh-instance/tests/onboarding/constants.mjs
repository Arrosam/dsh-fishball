/**
 * Vocabulary for the Onboarding test suites (Parts 2, 3, and 4) in `dsh-fishball-instance`.
 * Every product constant comes strictly from the public requirements and contracts; no
 * implementation source was inspected.
 */

export const CHILD_MODEL_CONTRACT = Object.freeze({
  channel: 'child-model',
  /** The child DSH's default-model row (FOLLOWMODEL: onboarding reads/writes the DSH default, not fishball-core.model). */
  settingsNamespace: 'agent-default-model',
  defaultModelService: 'agentDefaultModel',
  catalogService: 'modelController',
  op: Object.freeze({
    read: 'read',
    set: 'set',
  }),
  code: Object.freeze({
    unavailable: 'CHILD_MODEL_CHANNEL_UNAVAILABLE',
    notReady: 'not-ready',
    namespaceMissing: 'namespace-missing',
    invalidModel: 'invalid-model',
    writeFailed: 'write-failed',
  }),
  errorCode: 'CHILD_MODEL_CHANNEL_UNAVAILABLE',
})

export const ONBOARDING_CONTRACT = Object.freeze({
  file: 'onboarding.json',
  format: 1,
  outcome: Object.freeze({
    completed: 'completed',
    skipped: 'skipped',
    preconfigured: 'preconfigured',
    inProgress: 'in_progress',
  }),
})

export const ONBOARDING_ROUTES = Object.freeze({
  state: '/api/dsh-instance/onboarding/state',
  model: '/api/dsh-instance/onboarding/model',
  complete: '/api/dsh-instance/onboarding/complete',
})

export const INSTANCE_ROUTES = Object.freeze({
  status: '/api/dsh-instance/status',
  modelsCheck: '/api/dsh-instance/models/check',
  modelsAdd: '/api/dsh-instance/models/add',
  pluginsList: '/api/dsh-instance/plugins',
  pluginsInspect: '/api/dsh-instance/plugins/inspect',
  pluginsInstall: '/api/dsh-instance/plugins/install',
})

export const HTTP = Object.freeze({
  ok: 200,
  badRequest: 400,
  forbidden: 403,
  maxBodyBytes: 16384,
  operationFailed: 'operation-failed',
  foreignOrigin: 'https://evil.example',
  host: '127.0.0.1:47011',
  origin: 'http://127.0.0.1:47011',
})

export const PORTAL = Object.freeze({
  serviceName: 'dshConnectorUiPortal',
  apiVersion: 1,
})

export const WATCHDOG_NS = 'dsh-connector-watchdog'

/**
 * The Watchdog step's carrier bundle and copy (the owner decision of 2026-12-05, relayed by the lead):
 * Watchdog ships inside dsh-agent-connector, which the step checks by name; the deleted
 * dsh-connector-amenities umbrella is no carrier any more and no string mentions it.
 */
export const WATCHDOG_CARRIER = Object.freeze({
  name: 'dsh-agent-connector',
  retired: 'dsh-connector-amenities',
  copy: Object.freeze({
    en: Object.freeze({
      tip: 'A fast, lightweight model works great for Watchdog checks. You can change or disable this anytime in Plugins, under dsh-connector-watchdog.',
      missingHint: "Continue without it for now. To add it later, install dsh-agent-connector (it includes Watchdog) from Plugins in this DSH, then choose Watchdog's model under dsh-connector-watchdog.",
      notEnabledHint: 'Continue for now. To use it, enable dsh-connector-watchdog in Plugins and choose its model there.',
    }),
    zh: Object.freeze({
      tip: '建议为 Watchdog 选择响应较快、性价比高的模型。之后随时可在“插件”中的 dsh-connector-watchdog 下修改或停用。',
      missingHint: '可以先继续。之后需要时，在当前 DSH 的插件页安装 dsh-agent-connector（包含 Watchdog），再在 dsh-connector-watchdog 下选择它的模型。',
      notEnabledHint: '可以先继续。需要时在插件页启用 dsh-connector-watchdog，再在那里选择模型。',
    }),
  }),
})

export const MEMORY_PLUGINS = Object.freeze([
  'meow-memory',
  '@a9i5k4/dsh-auto-memory',
  '@zilliz/memsearch-dsh',
  'billion-context',
])

export const BILLION_CONTEXT = 'billion-context'

export const UI_ATTR = Object.freeze({
  root: 'data-fishball-onboarding',
  step: 'data-onboarding-step',
  syncButton: 'data-onboarding-sync-button',
  modelPicker: 'data-onboarding-model-picker',
  modelSelect: 'data-onboarding-model-select',
  modelSaved: 'data-onboarding-model-saved',
  effortSelect: 'data-onboarding-effort-select',
  effortModel: 'data-onboarding-effort-model',
  effortHint: 'data-onboarding-effort-hint',
  next: 'data-onboarding-next',
  back: 'data-onboarding-back',
  skipAll: 'data-onboarding-skip-all',
  watchdogState: 'data-onboarding-watchdog-state',
  watchdogSelect: 'data-onboarding-watchdog-select',
  watchdogSaved: 'data-onboarding-watchdog-saved',
  memoryItem: 'data-onboarding-memory-item',
  memoryPkg: 'data-onboarding-memory-pkg',
  memoryInstall: 'data-onboarding-memory-install',
  welcome: 'data-onboarding-welcome',
  start: 'data-onboarding-start',
  testFrame: 'data-fbtest-onboarding-frame',
})

export const MODEL_PICKER_COPY = Object.freeze({
  modelLabel: Object.freeze({ en: 'Model', zh: '模型' }),
  modelPlaceholder: Object.freeze({ en: 'Select a model', zh: '请选择模型' }),
  effortLabel: Object.freeze({ en: 'Reasoning effort', zh: '思考强度' }),
  effortSelectModelFirst: Object.freeze({ en: 'Select a model first', zh: '请先选择模型' }),
  effortNotApplicable: Object.freeze({ en: 'Not applicable', zh: '不支持调整' }),
  effortPlaceholder: Object.freeze({ en: 'Select effort', zh: '请选择思考强度' }),
})

export const UI_STEP = Object.freeze({
  fishballModel: 'fishball-model',
  watchdog: 'watchdog',
  memory: 'memory',
  welcome: 'welcome',
})

export const WATCHDOG_STATE = Object.freeze({
  ready: 'ready',
  missing: 'missing',
  disabled: 'disabled',
  error: 'error',
  unsupported: 'unsupported',
})

export const TERMINAL_INSTANCE_STATES = Object.freeze(['failed', 'disabled', 'stopped'])

export const LANGS = Object.freeze(['en', 'zh'])

export const FIXTURE = Object.freeze({
  tempPrefix: 'fbtest-onboarding-',
  replyBoundMs: 2000,
  pageBase: 'http://127.0.0.1:47011/',
  rowId: 'dsh-instance',
  entryFile: 'client.js',
  windowTitle: 'Fishball',
  modelA: Object.freeze({ provider: 'deepseek', model: 'deepseek-chat' }),
  modelB: Object.freeze({ provider: 'openai', model: 'gpt-5', reasoningEffort: 'high' }),
  catalog: Object.freeze({
    groups: Object.freeze([
      Object.freeze({
        id: 'deepseek',
        name: 'DeepSeek',
        models: Object.freeze([
          Object.freeze({ id: 'deepseek-chat', name: 'DeepSeek Chat' }),
          Object.freeze({
            id: 'deepseek-reasoner',
            name: 'DeepSeek Reasoner',
            reasoning: Object.freeze({
              efforts: Object.freeze([
                Object.freeze({ id: 'medium', name: 'Medium' }),
                Object.freeze({ id: 'high', name: 'High' }),
              ]),
            }),
          }),
        ]),
      }),
      Object.freeze({
        id: 'openai',
        name: 'OpenAI',
        models: Object.freeze([
          Object.freeze({
            id: 'gpt-5',
            name: 'GPT-5',
            reasoning: Object.freeze({
              efforts: Object.freeze([
                Object.freeze({ id: 'low', name: 'Low' }),
                Object.freeze({ id: 'high', name: 'High' }),
              ]),
            }),
          }),
        ]),
      }),
    ]),
  }),
  syncedCatalog: Object.freeze({
    groups: Object.freeze([
      Object.freeze({
        id: 'anthropic',
        name: 'Anthropic',
        models: Object.freeze([
          Object.freeze({ id: 'claude-sonnet-4', name: 'Claude Sonnet 4' }),
        ]),
      }),
    ]),
  }),
  missingProviders: Object.freeze([
    Object.freeze({ id: 'anthropic-main', name: 'Anthropic' }),
    Object.freeze({ id: 'openai-main', name: 'OpenAI' }),
  ]),
  checkId: 'fbtest-check-1',
})

export const MODEL_FIXTURE = Object.freeze({
  providers: Object.freeze({
    deepseek: 'DeepSeek',
    openai: 'OpenAI',
  }),
  plain: Object.freeze({
    provider: 'deepseek',
    model: 'deepseek-chat',
    name: 'DeepSeek Chat',
  }),
  reasoner: Object.freeze({
    provider: 'deepseek',
    model: 'deepseek-reasoner',
    name: 'DeepSeek Reasoner',
    efforts: Object.freeze({
      medium: Object.freeze({ id: 'medium', name: 'Medium' }),
      high: Object.freeze({ id: 'high', name: 'High' }),
    }),
  }),
  gpt5: Object.freeze({
    provider: 'openai',
    model: 'gpt-5',
    name: 'GPT-5',
    highSummaryLabel: 'OpenAI / GPT-5 · High',
    customEffortId: 'ultra-custom',
    efforts: Object.freeze({
      low: Object.freeze({ id: 'low', name: 'Low' }),
      high: Object.freeze({ id: 'high', name: 'High' }),
    }),
  }),
  unlisted: Object.freeze({
    provider: 'legacy',
    model: 'legacy-1',
    fallbackLabel: 'legacy / legacy-1',
  }),
  invalidKeys: Object.freeze(['not-valid-json', '["unknown","missing"]']),
  syncedName: 'Claude Sonnet 4',
  deepseekOnlyCatalog: Object.freeze({
    groups: Object.freeze([FIXTURE.catalog.groups[0]]),
  }),
})
