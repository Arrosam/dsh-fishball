/**
 * The scripted model's vocabulary (./fake-llm): test values, not product values. Kept apart from
 * ./fake-llm so a test process can name the provider and models without creating the model state
 * (importing ./fake-llm puts `model` on globalThis and reads its environment switches).
 */
/** The scripted provider and its models (test data). */
export const FAKE = Object.freeze({ provider: 'fishball-test', model: 'test-model' })
/** Two more models: `b` with another window, `nowin` reporting none. */
export const FAKE_MODELS = Object.freeze({ b: 'test-model-b', nowin: 'test-model-nowin' })
export const FAKE_WINDOW = Object.freeze({ default: 128000, b: 300000, defaultMaxTokens: 4096 })
/** A scripted argument value replaced with the newest permission request id. */
export const REQUEST_PLACEHOLDER = '$fbtest:last-request-id'
/** Environment switches read once at load (a world passes them to its DSH child). */
export const FAKE_LLM_ENV = Object.freeze({
  /** The default model's window; 'none' makes it report none. */
  window: 'FBTEST_MODEL_WINDOW', noWindow: 'none',
  /** JSON `{window, at: 'apply' | 'lookup'}`: the default model's window changes once during boot. */
  windowFlip: 'FBTEST_WINDOW_FLIP',
  /** Milliseconds the first conversation call waits before it is prepared. */
  firstPrepareDelayMs: 'FBTEST_FIRST_PREPARE_DELAY_MS',
  /** Milliseconds the first conversation request is held open. */
  firstRequestDelayMs: 'FBTEST_FIRST_REQUEST_DELAY_MS',
})

export const FAKE_LLM = Object.freeze({
  row: 'fbtest-llm', name: 'fbtest-llm', inject: Object.freeze(['llm']), effectLabel: 'fbtest adapter',
  plainText: 'ok', summaryText: 'fbtest summary', titleText: 'fbtest title', compaction: 'compaction',
  providerName: 'fbtest provider', modelNamePrefix: 'fbtest model ', textModalities: Object.freeze(['text']),
  failureMessage: 'fbtest model failure', lookupFailure: 'fbtest lookup failure for ', lookupHung: 'fbtest lookup hung for ',
  lookupThrow: 'throw', lookupHang: 'hang', lookupHangMs: 60000, maxTokensFinish: 'max-tokens',
  usage: Object.freeze({ inputTokens: 10, outputTokens: 5 }),
  callPrefix: 'call_', approvalPlanPrefix: 'call_plan_', questionPlanPrefix: 'call_qplan_', randomRadix: 36, randomCallChars: 8, randomPlanChars: 6,
  approvalTool: 'answer_approval', questionTool: 'answer_question',
  permissionRequest: /\[permission request (apr_[0-9a-f]+)\]/, questionId: /qst_[\w-]+/, requestId: /apr_[0-9a-f]+/g, noRequest: 'apr_none',
  /** Digest bounds: message-text tail per request, last messages kept one by one, their text tail, an aux call's last user text. */
  textsTail: 60000, lastMessages: 8, lastTextChars: 4000, auxUserChars: 20000,
  roles: Object.freeze({ user: 'user', system: 'system' }),
})
