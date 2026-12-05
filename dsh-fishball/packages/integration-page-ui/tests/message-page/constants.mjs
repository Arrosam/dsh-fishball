import { FAKE, FAKE_MODELS } from 'fishball-test-helpers/fake-llm'
import { FISHBALL_MODEL } from 'fishball-core/contracts'

export const SESSION_ROUTE = '/api/fishball/session'

// These scenarios use a native, read-only tool to obtain a second scripted model request.
export const PAGE_CORE_PATCH = Object.freeze({ id: FISHBALL_MODEL.settingsNamespace, config: Object.freeze({
  model: Object.freeze({ provider: FAKE.provider, model: FAKE_MODELS.b }),
  ptc: false,
}) })
export const READ_ONLY_TOOL = Object.freeze({ tool: 'private_skill_list' })

export const PAGE = Object.freeze({
  root: '/',
  selectors: Object.freeze({
    row: '[data-chat-flow-kind]',
    kind: 'data-chat-flow-kind',
    part: 'data-chat-group-part',
    turn: 'data-chat-turn',
    conversation: '[data-slot="main.conversation"]',
    bubble: '[data-fishball-message]',
    // DSH's ordinary assistant reply seat (also a turn's tool-calling draft).
    response: '[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]',
    control: 'button[data-turn-process]',
    controlAttr: 'data-turn-process',
    pageMark: 'data-fishball-page',
    scroller: '[data-conversation-scroll]',
    messageKind: 'fishball-message',
    // DSH can leave the button enabled while its label is “Loading earlier” or “Processing”.
    loadOlder: Object.freeze(['Load earlier']),
  }),
})

const marker = 'fbtest-direct-live'
const bold = 'answer'
// Stay within the snapshot text limit; slow the deltas so the browser can sample mid-stream.
const streamed = 'fbtest-direct-live **answer**: this deliberately slow final reply should appear only after the turn closes.'
export const LIVE = Object.freeze({
  marker,
  owner: 'fbtest-owner-complete',
  draft: marker + ' DRAFT',
  final: streamed,
  finalText: streamed.replace('**' + bold + '**', bold),
  bold,
  deltas: 100,
  delayMs: 50,
  minDistinctLengths: 2,
})
export const STOPPED = Object.freeze({ owner: 'fbtest-owner-stop', draft: 'fbtest-direct-stop DRAFT' })
// A delivered current-format send, then terminal prose that must not also show (docs/design/direct-reply.md).
const sentBold = 'delivered'
export const SENT = Object.freeze({
  owner: 'fbtest-owner-send',
  tool: 'message_user',
  marker: 'fbtest-direct-sent',
  message: 'fbtest-direct-sent **' + sentBold + '** once',
  messageText: 'fbtest-direct-sent ' + sentBold + ' once',
  bold: sentBold,
  after: 'fbtest-direct-after terminal prose',
})

// DSH opens a Turn-aligned window of at least 50 messages. Each scripted turn adds the owner's
// input, a tool-calling step, a tool result and a final, so this history spans more than one window.
export const PAGING = Object.freeze({
  turns: 40,
  prefix: 'fbtest-history',
  owner: (i) => 'fbtest-owner-history ' + i,
  draft: (i) => 'fbtest-history draft ' + i,
  final: (i) => 'fbtest-history final ' + i,
  maxPages: 6,
  wheelSteps: 80,
  settleMs: 2000,
  sampleMs: 100,
  arriveMs: 20000,
  anchorTolerancePx: 2,
})

export const BUDGET = Object.freeze({ heldMs: 30000, pollMs: 100, streamPollMs: 50, streamMs: 30000, caseMs: 900000 })
export const HOME = Object.freeze({ page: 'fbpui-msg', paging: 'fbpui-paging' })
export const HOLD_AFTER_TOOL = 2
export const SKIP_NO_CHROME = 'no Chromium on this machine (set FBTEST_CHROME, or install the Playwright headless shell)'
