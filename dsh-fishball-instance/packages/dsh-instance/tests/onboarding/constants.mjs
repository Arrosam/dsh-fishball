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
  retry: '/api/dsh-instance/retry',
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
  memory: 'memory',
  welcome: 'welcome',
})

export const TERMINAL_INSTANCE_STATES = Object.freeze(['failed', 'disabled', 'stopped'])

/** The shared instance status element (README "Instance"), its Retry, and what the wizard says beside it. */
export const INSTANCE_STATUS = Object.freeze({
  attr: Object.freeze({ state: 'data-fishball-instance-state', retry: 'data-fishball-instance-retry' }),
  ready: 'ready', starting: 'starting', failed: 'failed',
  code: 'CHILD_PORT_BUSY',
  reason: /The saved Fishball port is in use by another program/,
  waiting: /Waiting for Fishball to finish starting/,
})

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
