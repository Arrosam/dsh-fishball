/**
 * SEC-M-1 black-box rows (security review 2026-12-08, requirements `handoff/sec-core.md` "M-1", items 1–2), kept after
 * history trim was withdrawn (DESIGN §39): the manager's mail tool guard still keys on the durable mark record
 * `plugin:fishball/mail-exposure` as on an admitted mail notice. Ported from the removed history/sec-mailmark.mjs
 * (EP-01, DT-01, DT-02, ST-01, DT-03) without its history fixtures: mail-guard.js's public API over a fake agent scope
 * (a guard registry that records the guard, a session whose log is a list), as the guard is installed in production.
 * The requirement's values are restated here, never read from the implementation.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { INPROC, coreModule } from './inproc.mjs'
import { MAIL_WORLD } from './mail-wake-fixture.mjs'

const REQ = Object.freeze({
  markType: 'plugin:fishball/mail-exposure',
  denial: 'Sensitive tools are disabled in this manager conversation because it contains untrusted mail notices.',
  incompatible: 'Cannot resume this Fishball conversation with mail history: the DSH tool guard is unavailable.',
  permitted: Object.freeze(['mail_triage_get_rules', 'mail_triage_set_rules']),
  denied: Object.freeze(['session_search', 'run_code', 'bash', 'read', 'mail_triage_other', 'message_user', 'a_tool_mounted_later']),
  probe: 'bash',
  otherTool: 'session_search',
  /** Admitted plugin notices: the mail plugin's, and an ordinary one of another plugin. */
  source: Object.freeze({
    owner: Object.freeze({ kind: 'user' }),
    mail: Object.freeze({ kind: MAIL_WORLD.noticeKind, form: 'plugin', pluginId: MAIL_WORLD.pluginId }),
    notice: Object.freeze({ kind: MAIL_WORLD.noticeKind, form: 'plugin', pluginId: 'fishball-pending-requests' }),
  }),
  event: Object.freeze({ user: INPROC.userMessage, assistant: 'assistant/message', similar: 'plugin:fishball/mail' }),
  role: Object.freeze({ user: 'user', assistant: 'assistant' }),
  similarSuffix: 'x',
  time: 1765000000000,
  text: 'FBTEST',
  idPrefix: 'fbtest-m',
  append: 'append',
})
const guardModule = () => coreModule(INPROC.modules.mailGuard)

// ------------------------------------------------------------------ events
const userMessage = (source, seq = 0) => ({ type: REQ.event.user, seq, time: REQ.time, data: { id: REQ.idPrefix + seq, role: REQ.role.user, content: [{ type: 'text', text: REQ.text }], source }, surfaceOp: REQ.append })
const mailNotice = (seq) => userMessage(REQ.source.mail, seq)
const mixed = (seq, second) => userMessage({
  kind: 'fishball-wake', version: 1,
  items: ['board', second].map((origin, index) => ({
    seq: index + 1, origin, key: 'item-' + index, legacy: false, class: 'ordinary',
    source: origin === 'mail' ? MAIL_WORLD.pluginId : 'fixture-' + origin,
  })),
}, seq)
const ordinaryNotice = (seq) => userMessage(REQ.source.notice, seq)
const mark = (seq = 0) => ({ type: REQ.markType, seq, time: REQ.time, data: {}, ignorable: true })
const owner = (seq = 0) => userMessage(REQ.source.owner, seq)

/** A fake agent scope with a guard registry (or none) over a session whose log is `events` (read live). */
function install({ events, registry = true }) {
  const guards = []
  const live = { session: { get seq() { return events.length }, snapshotEvents: (from = 0, to = events.length) => events.slice(from, to) } }
  const sections = []
  const agentCtx = {
    get: () => (registry ? { guard: (fn) => guards.push(fn) } : {}),
    systemPrompt: { section: (s) => sections.push(s), getSectionOrder: () => 0 },
  }
  return { agentCtx, live, guards }
}
const verdictOf = (guards, live, name, agent = live) => guards[0]({ agent, name })

export function registerSecMailMarkCases() {
  // ------------------------------------------------------------------ M-1 item 1: the vocabulary
  caseTest('SEC-M-1-EP-01', 'MAIL_EXPOSURE and holdsMailExposure', 'MAIL_EXPOSURE is {type: plugin:fishball/mail-exposure, data: {}}; holdsMailExposure is true iff an event is that type or an admitted mail notice (user/message from the mail plugin)', async () => {
    const { MAIL_EXPOSURE, holdsMailExposure } = await guardModule()
    assert.equal(MAIL_EXPOSURE.type, REQ.markType)
    assert.deepEqual({ ...MAIL_EXPOSURE.data }, {})
    const table = [
      ['empty log', [], false],
      ['owner message only', [owner(0)], false],
      ['an ordinary plugin notice', [ordinaryNotice(0)], false],
      ['a mail notice', [owner(0), mailNotice(1)], true],
      ['the mark', [owner(0), mark(1)], true],
      ['the mark alone', [mark(0)], true],
      ['mark and notice', [mark(0), mailNotice(1)], true],
      ['a mail-source record that is not a user message', [{ type: REQ.event.assistant, seq: 0, time: REQ.time, data: { id: REQ.idPrefix, role: REQ.role.assistant, content: [], source: REQ.source.mail } }], false],
      ['a similar type', [{ type: REQ.markType + REQ.similarSuffix, seq: 0, time: REQ.time, data: {} }, { type: REQ.event.similar, seq: 1, time: REQ.time, data: {} }], false],
    ]
    for (const [label, events, expected] of table) assert.equal(holdsMailExposure(events), expected, label)
  })

  // ------------------------------------------------------------------ M-1 item 2: the guard
  const LOGS = [
    ['mixed mail history after reload', () => [owner(), JSON.parse(JSON.stringify(mixed(1, 'mail')))], true],
    ['board and schedule only', () => [mixed(0, 'schedule')], false],
    ['mail notice', () => [owner(0), mailNotice(1)], true],
    ['mark only (no notice)', () => [owner(0), mark(1)], true],
    ['mark and notice', () => [mark(0), mailNotice(1)], true],
    ['mark as the only event', () => [mark(0)], true],
    ['ordinary notice', () => [owner(0), ordinaryNotice(1)], false],
    ['no exposure', () => [owner(0)], false],
    ['empty log', () => [], false],
  ]
  for (const [label, eventsOf, guarded] of LOGS) {
    caseTest('SEC-M-1-DT-01', 'guard: ' + label, 'a session log with ' + label + ' ' + (guarded ? 'denies every manager tool except mail_triage_get_rules / mail_triage_set_rules, with the mail denial text' : 'denies nothing'), async () => {
      const { installManagerMailGuard, hasManagerMailGuard } = await guardModule()
      const { agentCtx, live, guards } = install({ events: eventsOf() })
      installManagerMailGuard(agentCtx, live)
      assert.equal(guards.length, 1, 'the guard was not registered')
      assert.equal(hasManagerMailGuard(live), true)
      for (const tool of REQ.denied) assert.equal(verdictOf(guards, live, tool), guarded ? REQ.denial : undefined, tool)
      for (const tool of REQ.permitted) assert.equal(verdictOf(guards, live, tool), undefined, tool + ' is permitted')
      assert.equal(verdictOf(guards, live, REQ.otherTool, {}), undefined, 'another agent\'s call is not this guard\'s')
    })
  }
  caseTest('SEC-M-1-DT-02', 'mark and notice are denied alike', 'the denial for a log holding only the mark is the same text as for a log holding a notice', async () => {
    const { installManagerMailGuard } = await guardModule()
    const answers = []
    for (const events of [[owner(0), mark(1)], [owner(0), mailNotice(1)]]) {
      const { agentCtx, live, guards } = install({ events })
      installManagerMailGuard(agentCtx, live)
      answers.push(verdictOf(guards, live, REQ.probe))
    }
    assert.equal(answers[0], answers[1])
    assert.equal(answers[0], REQ.denial)
  })
  caseTest('SEC-M-1-ST-01', 'guard turns on when the mark or a notice appears later', 'a guard installed over a clean log denies from the call after an exposure event is appended, for the mark as for a notice', async () => {
    const { installManagerMailGuard } = await guardModule()
    for (const exposure of [mark(1), mailNotice(1), mixed(1, 'mail')]) {
      const events = [owner(0)]
      const { agentCtx, live, guards } = install({ events })
      installManagerMailGuard(agentCtx, live)
      assert.equal(verdictOf(guards, live, REQ.probe), undefined, 'denied before the exposure')
      events.push(exposure)
      assert.equal(verdictOf(guards, live, REQ.probe), REQ.denial, exposure.type)
      assert.equal(verdictOf(guards, live, REQ.permitted[0]), undefined)
    }
  })
  caseTest('SEC-M-1-DT-03', 'no guard registry', 'without a guard registry a log holding only the mark throws MAIL_GUARD.incompatible; a notice throws it too; a clean log does not throw and registers no guard', async () => {
    const { installManagerMailGuard, hasManagerMailGuard } = await guardModule()
    for (const events of [[owner(0), mark(1)], [mark(0)], [owner(0), mailNotice(1)]]) {
      const { agentCtx, live } = install({ events, registry: false })
      assert.throws(() => installManagerMailGuard(agentCtx, live), (e) => e instanceof Error && e.message === REQ.incompatible)
    }
    for (const events of [[owner(0)], [owner(0), ordinaryNotice(1)]]) {
      const { agentCtx, live } = install({ events, registry: false })
      assert.doesNotThrow(() => installManagerMailGuard(agentCtx, live))
      assert.equal(hasManagerMailGuard(live), false)
    }
  })
}
