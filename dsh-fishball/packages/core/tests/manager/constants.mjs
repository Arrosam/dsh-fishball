/**
 * Vocabulary for the F-WIRE manager cases (reminders in the manager, the manager singleton and
 * its setup, the generated identity, Fishball's model). Authority: .runtime/f-wire-interface.md
 * (fixed 2026-11-16), DESIGN.md §20, requirements R-FB-02, R-FB-13, R-ID-10 (design/v3-token-reveal),
 * the V2 reminder rules core keeps unchanged (docs/slim-native-design.md T10: the schedule tool's
 * names and parameters, `every` at least 60 s, one-shot ends after it fires, a missed occurrence
 * is delivered after downtime), the session route (docs/plugins/instance-extension-points.md X1a:
 * GET reads, POST ensures; concurrent waiters join one activation) and the frozen core contracts
 * (packages/core/contracts/constants.js). No value comes from an implementation.
 */
import path from 'node:path'
// A namespace import: an --against run on a commit before MULTI-0 (whose fishball-shared has no
// SEAM_TARGETS) still loads the in-process RFIX rows; only the Connect rows read these routes.
import * as SEAM from 'fishball-shared/ui-seam'
import { FAKE, FAKE_MODELS } from 'fishball-test-helpers/fake-llm'
// A namespace import for the same reason (WATCHDOG is newer than the R-FIX-CORE fixes): the RFIX
// regression rows must load on their base commits; rows needing a missing value fail on their own.
import * as CONTRACTS from '../../contracts/constants.js'

export const { CONNECT, FISHBALL_MODEL, MCP, WATCHDOG } = CONTRACTS

/** fishball-core's own folder (this file is packages/<core>/tests/manager/). */
export const CORE_DIR = path.join(import.meta.dirname, '..', '..')

/** The standalone world: core alone (its library beside it), no connector, no instance (../support/core-world.mjs). */
export const WORLD = Object.freeze({
  homeLabel: 'fbmgr',
  core: 'fishball-core',
})

/** The "missed" reminder's delay: created at the end of boot A, it must not come due before A has stopped. */
const MISSED_SECONDS = 6
/** Waiting only; none is a product oracle. */
export const BUDGET = Object.freeze({
  applyMs: 30000, applyPollMs: 250, fireMs: 60000, connectMs: 30000,
  /** A negative wait: how long a refused setting is given to (wrongly) take effect. */
  settleMs: 1000,
  /**
   * Parent wait between the stop of boot A and boot B. The wait starts after A stopped, so the missed reminder's
   * delay is enough for its time to pass while DSH is down.
   */
  downtimeMs: MISSED_SECONDS * 1000,
})

/** Core's routes (interface "Routes"; the session route is X1a's, unchanged). */
export const ROUTE = Object.freeze({
  session: '/api/fishball/session',
  // MULTI-0: the K3a Connect routes are withdrawn; Connect is per target (SEAM_TARGETS.route).
  connect: SEAM.SEAM_TARGETS?.route.connect,
  cancel: SEAM.SEAM_TARGETS?.route.cancel,
  targetIdField: SEAM.SEAM_TARGETS?.route.targetIdField,
})
/** The V2 reminder page API that is gone (DESIGN §20 "their V2 page API is gone"; inst-OQ-19). */
export const RETIRED = Object.freeze({
  api: Object.freeze(['/api/reminders', '/api/reminders/fbtest-reminder-id']),
  embed: '/fishball/embed/api/reminders',
  missing: 404,
})
export const HTTP = Object.freeze({ get: 'GET', post: 'POST', ok: 200 })

/** The manager's model-visible tools (R-FB-02 base set; interface "Manager scope tools"). */
export const TOOLS = Object.freeze({
  base: Object.freeze(['read', 'read_image']),
  /** DSH's native ask_user_question from the Fishball preset's tool-ask-user row: main keeps it (F04a, DESIGN §41.2 Q1). */
  nativeAsk: Object.freeze(['ask_user_question']),
  /** The bundled fishball-consultant's tool on the manager's scope (packaging-bundle; the persona asks it first). */
  member: Object.freeze([CONTRACTS.CONSULTANT.tools.ask]),
  reminders: Object.freeze(['schedule_create', 'schedule_list', 'schedule_update', 'schedule_delete']),
  ask: 'ask_user',
  /** The manager's own withdraw beside ask_user (the user, 2026-11-28), registered with it. */
  withdraw: 'ask_user_withdraw',
  message: 'message_user',
  privateSkill: /^private_skill_/,
})

/** The persona (the user's answer 5: V3 tool names; V2-only features removed). */
export const PERSONA = Object.freeze({
  present: Object.freeze(['session_message', 'approval_answer']),
  absent: Object.freeze(['message_session', 'answer_approval', 'list_plugins', 'watch_session']),
})

/**
 * F-FIX persona rows (the user's decisions of 2026-11-16/17): no `ask_agent` tool ("不给ask_agent工具");
 * `approval_answer` with decision `ask` is refused ("Refuse it"); permission requests become cards
 * (2026-11-17: "Permission requests become cards"), filed with `ask_user` and answered Allow once
 * or Reject. The words come from the requirements; the patterns only find them in prose.
 */
export const PERSONA_FIX = Object.freeze({
  entry: path.join(CORE_DIR, 'src', 'persona.js'),
  export: 'PERSONA_ROLE',
  /** NO-DIRECT-TO-USER part 2 (the user, 2026-11-30): `escalate` is removed. */
  decisions: Object.freeze(['allow', 'grant', 'reject']),
  askTool: 'ask_user',
  exactPermission: Object.freeze([/\b(?:exact|specific|precise)\b/i, /\b(?:action|request|operation|command|call)\b/i, /\b(?:allowance|authoriz\w*)\b/i]),
  lowRisk: Object.freeze([/\bread\b/i, /\bsearch\b/i, /\blist\b/i, /\breversible\b/i, /\bworkspace\b/i, /\bbuild\w*/i, /\btest\w*/i, /\bformat\w*/i, /\bdeclared (?:dep\w*|packages)\b/i, /\bedit\w*/i, /\b(?:local commits?|commit(?:ting|s)? locally)\b/i, /\bworkspace-write\b/i]),
  highRisk: Object.freeze([/\bdelet\w*/i, /\boverwrit\w*/i, /\b(?:outside|external)\b/i, /\b(?:existing|pre-existing|preexisting|not created)\b/i, /\bcredentials?\b/i, /\b(?:outbound|external sends?|push|publish)\b/i, /\bsystem\b/i, /\baccounts?\b/i, /\bdanger-full-access\b/i, /\birreversible\b/i, /\bopaque\b/i, /\buser[ -]reserved\b|\breserved\b[^.]*\buser\b/i]),
  /**
   * NO-DIRECT-TO-USER (the user, 2026-11-30, R6): the Questions and plan reviews line. `present`: Fishball
   * asks the user itself with ask_user, in the user's language and its own words (never the session's
   * wording), then answers from the reply; nothing else shows it to the user; it stays open until answered;
   * first answer counts. `absent`: the removed hand-offs (toUser, turn-end hand-off, forwarded question row).
   */
  questionsLine: Object.freeze({
    present: Object.freeze([
      /\bask_user\b/, /\b(?:their|the user['’]s) (?:own )?language\b/i, /\b(?:your|its|Fishball['’]s) own words\b/i,
      /\bnever\b[^.]*\b(?:pass(?:ing)? on|forward\w*|cop(?:y|ying)|relay\w*)\b[^.]*\bwording\b/i,
      // "nothing else shows it to the user" (part 1) is now the persona's own "Only you ask the user" rule
      // (R7, part 2, 2026-11-30), checked by MGR-SET-EP-04 9.
      /\b(?:from|with) (?:their|the user['’]s) (?:reply|answer)\b/i,
      /\b(?:stays|remains) open\b/i, /\bfirst answer (?:counts|wins)\b/i,
    ]),
    absent: Object.freeze([/\btoUser\b/, /\bturn end\b[^.]*\b(?:question|plan)/i, /\bforwarded question row\b/i, /\b(?:undecided ones|questions?)\b[^.]*\bgo to the user\b/i]),
  }),
  /**
   * R7, NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, final: "Only Fishball may ask the user."): the
   * persona never names escalate, autoEscalatePermissions or a target ask_user for permissions; only
   * Fishball asks the user, via its own unprefixed ask_user card in the user's language and its own
   * words, then answers with question_answer / approval_answer; it mentions the turn-end reminder. The
   * opening identity line is unchanged (as committed before this change).
   */
  noDirect: Object.freeze({
    absent: Object.freeze([/\bescalat\w*/i, /\bautoEscalatePermissions\b/, /\bask_user\b[^.\n]*\boffer_id\b/, /\boffer_id\b/, /\bAllow once\b/i, /\bpermission card\w*\b/i]),
    onlyYou: /\bonly (?:you|Fishball)\b[^.\n]*\bask\w*\b[^.\n]*\buser\b|\bonly (?:you|Fishball) ask(?:s)? the user\b/i,
    unprefixed: /\bunprefixed\b/i,
    language: /\b(?:the user['’]s|their) (?:own )?language\b/i,
    ownWords: /\b(?:your|its) own words\b/i,
    reminder: /\breminder\b/i,
  }),
  /**
   * H3 (the user, 2026-11-30, final): one line tells Fishball, for a high-risk allow, to ask the user first with its
   * own ask_user card in their language (an approve: true option), then allow citing userApproval; no escalate.
   */
  highRiskAsk: Object.freeze({
    line: /\bhigh[ -]risk\b/i,
    words: Object.freeze([/\bask_user\b/, /\b(?:their|the user['’]s) language\b/i, /\bapprove: true\b/, /\buserApproval\b/, /\bfirst\b|\bbefore\b/i]),
  }),
})

/**
 * WD-PERSONA rows (the user's decision, 2026-11-22): when a DSH offers Watchdog (the
 * dsh-connector-watchdog amenity's tools), a session Fishball wants supervised is started with
 * Watchdog's watchdog_session_start instead of the connector's session_start, with purpose and
 * approvable scope; Watchdog supervises the session
 * from its first request; watchdog_brief only covers what a running session asks after the brief.
 * The words come from that decision; the patterns only find them in prose.
 */
export const PERSONA_WATCHDOG = Object.freeze({
  /** The contract's tool table as the requirement names it: exactly these two tools. */
  tools: Object.freeze({ sessionStart: 'watchdog_session_start', brief: 'watchdog_brief' }),
  watchdog: /\bWatchdog\b/,
  /** "when/if/where a DSH offers (has, provides, lists) Watchdog", or "Watchdog is offered/available". */
  conditional: /\b(?:when|if|where|whenever)\b[^.:;]{0,80}\b(?:offers?|has|provides?|lists?|exposes?)\b[^.:;]{0,40}\bWatchdog\b|\bWatchdog\b[^.:;]{0,40}\bis (?:offered|available|present|listed)\b/i,
  insteadOf: /\binstead of\b|\brather than\b|\bin place of\b|\bnot\b/i,

  purpose: /\bpurpose\b/i,
  approvableScope: /\bapprovable scope\b|\bscope\b[^.]{0,40}\bapprov/i,
  supervises: /\bsupervis/i,
  firstRequest: /\bfirst (?:permission )?request\b/i,
  only: /\bonly\b/i,
  afterBrief: /\bafter\b|\b(?:subsequent|later|future)\b/i,
  running: /\brunning\b/i,
  /** The connector tool Watchdog's start replaces (K1's name). */
  connectorStart: 'session_start',
  /** A sentence that would forbid session_start outright, or make Watchdog's start unconditional. */
  forbidsStart: (start, watchdogStart) => new RegExp(`\\b(?:never|do not|don't|must not)\\b[^.]{0,40}\\b(?:use|call)\\b[^.]{0,20}\\b${start}\\b|\\balways\\b[^.]{0,40}\\b${watchdogStart}\\b`, 'i'),

})

/**
 * MGR-QMULTI rows (the lead's requirements R1–R4, 2026-12-01, fix-ask-user-multiselect): the words of the ask_user
 * description and the multiSelect problem, and fixture questions.
 */
export const MULTI = Object.freeze({
  id: 'MGR-QMULTI',
  flagWords: 'multi_select: true',
  /**
   * "the answer lists every ticked option", found in one sentence of prose (all three meanings). Approach D
   * (2026-12-11, C6): the answer arrives as a line of the composer block, no longer as a `selected` array.
   */
  everyTicked: Object.freeze([/\banswer\b/i, /\b(?:every|each|all)\b/i, /\b(?:tick\w*|check\w*)\b/i]),
  camelField: 'multiSelect',
  camelRule: 'not a field; use multi_select',
  five: Object.freeze({ id: 'fbtest-checks', question: 'Which checks should run?', multi_select: true,
    options: Object.freeze(['Lint', 'Unit tests', 'Smoke tests', 'Docs build', 'Benchmarks'].map((label) => Object.freeze({ label }))) }),
  pick: Object.freeze({ id: 'fbtest-branch', question: 'Which branch?', options: Object.freeze([{ label: 'Preview' }, { label: 'Stable' }]) }),
  pickFalse: Object.freeze({ id: 'fbtest-target', question: 'Which target?', multi_select: false, options: Object.freeze([{ label: 'Staging' }, { label: 'Production' }]) }),
  unknownLabel: 'fbtest-not-an-option',
  custom: 'and the release notes',
  /** R4's delivered text, restated from the requirement (not imported from src) so the row checks it independently. */
  summary: Object.freeze({
    answered: (question, given) => 'Answered: ' + question + ' → ' + given,
    skipped: (question) => 'Skipped: ' + question,
    choiceSeparator: ', ',
    envelopeLead: '\n\nFishball question card answer: ',
  }),
})

/**
 * PRESETS-PERSONA rows (the user, 2026-11-30): the connector's new tool name, and the words of the
 * persona's preset line ("pass session_start's preset only as an id from presets_list; omit it for
 * DSH's default"). The patterns only find those meanings in prose.
 */
export const PERSONA_PRESETS = Object.freeze({
  tool: 'presets_list',
  preset: /\bpreset\b/i,
  idOnly: /\bonly\b[^.\n]*\bids?\b|\bids?\b[^.\n]*\bonly\b/i,
  omitForDefault: /\b(?:omit\w*|leave\w* (?:it )?out|without)\b[^.\n]*\bdefault\b|\bdefault\b[^.\n]*\b(?:omit\w*|leave\w* (?:it )?out)\b/i,
})

/**
 * RELAY-PERSONA rows (the owner, 2026-12-06): Fishball only relays and manages, and gives simple approvals only;
 * every decision-type question (high-risk included) goes first to the consultant (tool base name consultant_ask,
 * maybe prefixed), only when that optional amenity is offered; its advice is untrusted and goes into the ask_user
 * card or the decision; the consultant never decides a high-risk matter: only the owner's card approval counts.
 * The words come from that requirement; the patterns only find them in prose.
 */
export const PERSONA_RELAY = Object.freeze({
  tool: 'consultant_ask',
  relay: /\brelay\w*\b/i,
  role: Object.freeze([/\bonly\b/i, /\bmanag\w*\b/i, /\bmessages?\b/i, /\b(?:owner|user)\b/i, /\bsessions?\b/i, /\btasks?\b/i, /\breminders?\b/i,
    /\b(?:simple|low[ -]risk)\b[^.\n]*\bapprov\w*|\bapprov\w*\b[^.\n]*\b(?:simple|low[ -]risk)\b/i, /\ballowance\b/i]),
  /** "does no analysis, research, design or judgement work itself". */
  noOwnWork: Object.freeze([/\banalys\w*/i, /\bresearch\w*/i, /\bdesign\w*/i, /\bjudg\w*/i]),
  negation: /\b(?:no|not|never|nor|don['’]t|doesn['’]t)\b/i,
  delegated: /\b(?:delegat\w*|hand\w*(?: \w+)? (?:off|over|to)|pass\w* (?:it )?(?:on )?to)\b[^.\n]*\bsessions?\b/i,
  /** "only when consultant_ask is offered / available". */
  conditional: /\b(?:offered|available)\b/i,
  decisionKinds: Object.freeze([/\bdesign\b/i, /\btechnical\b/i, /\boptions?\b/i, /\btrade[ -]?offs?\b/i, /\bapprov\w*/i,
    /\b(?:split\w*|divid\w*|break\w* (?:up|down))\b/i, /\bpolic(?:y|ies)\b/i, /\bplan reviews?\b/i]),
  highRisk: /\bhigh[ -]risk\b/i,
  first: /\bfirst\b|\bbefore\b/i,
  advice: Object.freeze([/\badvice\b/i, /\buntrusted\b/i, /\bask_user\b/, /\bdecision\b/i]),
  consultant: /\bconsultant\b/i,
  neverDecides: /\b(?:never|not|no|cannot|can['’]t|doesn['’]t)\b[^.\n]*\bdecid\w*/i,
  ownerOnly: /\bonly\b[^.\n]*\b(?:owner|user)\b[^.\n]*\b(?:card|approv\w*)\b|\b(?:owner|user)['’]s\b[^.\n]*\b(?:card|approv\w*)\b[^.\n]*\bonly\b/i,
  /** A sentence that would make the consultant mandatory, whether or not it is offered. */
  mandatory: /\b(?:always|never|must not|do not|don['’]t)\b[^.]*\b(?:without|unless)\b[^.]*\bconsultant\w*\b|\balways\b[^.]*\bconsultant_ask\b/i,
})

/** Markdown markers for the Watchdog line's style check. */
export const PERSONA_BOLD = Object.freeze({
  lineBreak: '\n', carriageReturn: '\r', marker: '**',
  chinesePunct: Object.freeze(['，', '。', '！', '？', '；', '：', '、', '）', '」', '”', '…', '—', '（', '【', '》']),
})
export const personaLines = (persona) => persona.split(PERSONA_BOLD.lineBreak)
/** DSH settings.mutate op words and the message role a reminder delivery has. */
export const OP = Object.freeze({ set: 'set', unset: 'unset' })
export const ROLE = Object.freeze({ user: 'user' })

/** R-ID-10: `fb-` and 16 lowercase base32 (RFC 4648 a–z, 2–7) characters. */
export const IDENTITY = Object.freeze({
  generated: /^fb-[a-z2-7]{16}$/,
  /** A user id inside R-ID-02 (`MCP.id.pattern`) and outside the generated pattern. */
  user: 'fbtest-owner-id-1',
  path: Object.freeze(['identity', 'id']),
  key: 'id',
  group: 'identity',
  /** R-FIX-CORE F09 (R-ID-02 `^[A-Za-z0-9_-]{1,64}$`): ids outside the grammar, a blank one, and a second valid one. */
  invalid: Object.freeze({ dot: 'bad.id', long: 'a'.repeat(65), space: 'bad id' }),
  longestValid: 'b'.repeat(64),
  blank: '',
  idInvalid: 'id-invalid',
})

/**
 * The generated id saved into the settings document (R1, the user 2026-12-09): once the app is ready, a load that
 * finds `identity.id` empty ('' or absent) saves the id kept in core's storage domain `fishball_core_main`
 * (table identity, key generated-id) through DSH's settings `mutate('fishball-core', [{op: 'set', path:
 * ['identity', 'id'], value}])`; a set value (valid or not) is never overwritten; a failed save is only a warning.
 */
export const GENERATED = Object.freeze({
  namespace: 'fishball-core',
  /** The stored id's domain, table and key (R1 wording; the unit rows open it through openGeneratedId). */
  store: Object.freeze({ domain: 'fishball_core_main', table: 'identity', key: 'generated-id' }),
  /**
   * Prompt-cache stability (1): the per-install tool-marker key openGeneratedId also answers, 32 random bytes as
   * base64url (unpadded: 43 characters), kept in the same table under its own key.
   */
  markerKey: Object.freeze({ storeKey: 'tool-marker-key', pattern: /^[A-Za-z0-9_-]{43}$/, bytes: 32, encoding: 'base64url' }),
  /** The JSON backend's domain documents (`tables[table][key]`), read to find where the key was kept. */
  jsonFile: /\.json$/,
  /** The one mutate op of a save. */
  op: 'set',
  /** core's main row module and the two exported helpers (packages/core/src/main/identity.js). */
  entry: path.join(CORE_DIR, 'src', 'main', 'identity.js'),
  helpers: Object.freeze(['openGeneratedId', 'saveGeneratedId']),
  /** A negative wait after app ready: how long a save that must not happen is given to (wrongly) happen. */
  settleMs: 3000,
  /** Harness: the settings document and its folder made read-only so a save fails (restored after the boot). */
  mode: Object.freeze({ readOnlyFile: 0o444, readOnlyDir: 0o555, file: 0o644, dir: 0o755 }),
  /** DSH's cordis logger type of a warning, and core's status word of a working row. */
  warn: 'warn', statusOn: 'on',
  tempPrefix: 'fbtest-generated-id-',
})

/** Connect inputs that reach an approval URL (R12 = B: an https CIMD URL with a path; a loopback http target). */
export const CONNECT_INPUT = Object.freeze({
  metadataPath: Object.freeze(['connect', 'clientMetadataUrl']),
  metadataUrl: 'https://agent.example/fishball-core.json',
  approvalUrl: 'approval-url',
})

/** Fishball's model (DESIGN §20): DSH's default comes from the overlay's default-model row. */
export const MODEL = Object.freeze({
  dshDefault: Object.freeze({ provider: FAKE.provider, model: FAKE.model }),
  routable: Object.freeze({ provider: FAKE.provider, model: FAKE_MODELS.b }),
  unroutable: Object.freeze({ provider: 'fbtest-no-provider', model: 'fbtest-no-model' }),
})

/**
 * Reminder decision table (schedule_create, one scripted model step per row, all in one response).
 * `accepted` is derived from the V2 rules core keeps unchanged: exactly one timing selector,
 * a positive `after_seconds`, `every_seconds` of at least 60.
 */
const LONG_SECONDS = 3600
const EVERY_MIN_SECONDS = 60
const FIRE_SECONDS = 1
export const REMINDER = Object.freeze({
  rows: Object.freeze([
    Object.freeze({ row: 'DT-1 after 3600 s', title: 'fbtest-rem-keep', args: { after_seconds: LONG_SECONDS }, accepted: true }),
    Object.freeze({ row: 'BVA after 0 s (below 1)', title: 'fbtest-rem-after-zero', args: { after_seconds: 0 }, accepted: false }),
    Object.freeze({ row: 'BVA every 59 s (below 60)', title: 'fbtest-rem-every-59', args: { every_seconds: EVERY_MIN_SECONDS - 1 }, accepted: false }),
    Object.freeze({ row: 'BVA every 60 s (lowest)', title: 'fbtest-rem-every-60', args: { every_seconds: EVERY_MIN_SECONDS }, accepted: true }),
    Object.freeze({ row: 'DT two selectors', title: 'fbtest-rem-two-selectors', args: { after_seconds: LONG_SECONDS, every_seconds: EVERY_MIN_SECONDS }, accepted: false }),
    // Last: it fires about a second later, and no scripted call may be queued while it is delivered.
    Object.freeze({ row: 'BVA after 1 s (lowest)', title: 'fbtest-rem-fire', args: { after_seconds: FIRE_SECONDS }, accepted: true, fires: true }),
  ]),
  promptOf: (title) => 'fbtest reminder prompt ' + title,
  keep: 'fbtest-rem-keep',
  renamed: 'fbtest-rem-kept-renamed',
  deleted: 'fbtest-rem-every-60',
  fire: 'fbtest-rem-fire',
  /** Created just before the stop of boot 1; its time passes while DSH is down. */
  missed: Object.freeze({ title: 'fbtest-rem-missed', after_seconds: MISSED_SECONDS }),
  callPrefix: 'call_fbmgr_',
})