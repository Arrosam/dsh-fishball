/**
 * Values of the ask-card rows: core's question-card contract (ask-card.d.ts FishballQuestionCard /
 * AskCardFrame), fishball-ui's question deck (docs/design/question-card-redesign v9, approved by the owner
 * 2026-12-10) as its closed pile draws it in DSH's slot (the waiting count, the front card's kind tag and
 * its title: the header, else the question), the chunk's DSH module loader global.
 * Since fe73df66 (the user, 2026-11-30: "Only Fishball may ask the user") the dock holds Fishball's own
 * question cards only; the target permission AskCard (arguments, reason, Allow / Reject) is removed, and
 * a frame that still carries its shape draws nothing. Card data is test data.
 */
export const ASK = Object.freeze({
  slot: 'conversation.input.dock', clientExport: './client', pageMark: 'data-fishball-page', mountKey: 'fbtest-cu-ask-dock-', button: 'button',
  /**
   * The closed pile's stable test hooks (client.asks-resources.js ASKS_UI.hook): the pile line, its button and
   * its waiting count (the hook's value is the count).
   */
  pile: 'data-fishball-asks', pileToggle: 'data-fishball-asks-toggle', pileCount: 'data-fishball-asks-count',
  /** The pile's kind tag of a question card in English (the deck's copy 'kind.ask'). */
  questionTag: 'Question',
  label: Object.freeze({ allow: /^allow\b/i, reject: /^reject\b/i }),
  /** Inert custom tag names, one per field: no dock draws them, so any element of these names was created from markup. */
  markupTags: Object.freeze(['fbtest-markup-q', 'fbtest-markup-h', 'fbtest-markup-o']),
  kind: 'question',
  state: Object.freeze({ open: 'open' }),
  chunk: 'client.asks.js', loaderGlobal: '__ModuleLoader__',
  fixture: Object.freeze({
    manager: 'fbtest-fishball', session: 'fbtest-s1', title: 'FBTEST-T staging migration', question: 'FBTEST-Q Use the staging database? #',
    header: 'FBTEST-H Database', options: Object.freeze(['FBTEST-O staging', 'FBTEST-O production']),
    askedAt: 1_800_000_000_000, cardPrefix: 'fbtest-card-', questionPrefix: 'fbtest-q-',
    /** Markup in a question, a header and an option label (EP: markup is text). */
    markupQuestion: 'FBTEST-Q <fbtest-markup-q src=x onerror=alert(1)> & <fbtest-markup-q>alert(2)</fbtest-markup-q>',
    markupHeader: 'FBTEST-H <fbtest-markup-h>bold</fbtest-markup-h>', markupOption: 'FBTEST-O <fbtest-markup-o>italic</fbtest-markup-o>',
    /** The removed permission AskCard's shape (MULTI-0 / F-FIX, deleted in fe73df66). */
    removed: Object.freeze({
      handlePrefix: 'fbtest-handle-', approvalPrefix: 'fbtest-ask-', offerSuffix: '.r1', reason: 'FBTEST-R the session asked',
      source: Object.freeze({ targetId: 't-fbtestaaaaaaaaaaaa', endpointEpoch: 'e-fbtestaaaaaa' }),
      argumentsText: '{"command":"rm -rf build","cwd":"/tmp/fbtest"}',
      argumentsStatus: Object.freeze(['complete', 'truncated', 'unavailable']),
      choices: Object.freeze({ complete: Object.freeze(['allow', 'reject']), incomplete: Object.freeze(['reject']) }),
    }),
  }),
})
