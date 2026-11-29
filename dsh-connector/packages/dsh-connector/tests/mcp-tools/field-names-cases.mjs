/**
 * Argument refusals name the fields (the user's requirement of 2026-11-30, relayed by the lead, "R-ARGS"):
 * for every core MCP tool, arguments that fail the tool's input schema are refused {ok: false, code:
 * 'invalid-arguments', message} (isError, the same JSON in the text block), and the message names each
 * problem: a missing required field '<field>: required <expected>' (<expected> names the JSON type and the
 * field's schema description when it has one; a required array also says 'pass [] if none'); a wrong type
 * '<field>: expected <type>'; an undeclared argument '<field>: not a declared argument'; nested paths
 * read like answers[0].id or checkTurn.turnSeq; every problem of a call is listed, up to 10, then
 * '… and N more'; argument VALUES are never echoed. session_start with a missing or empty folder also
 * carries the folder advice; payload-rule refusals the schema cannot express name the field too.
 * Expected values are derived from K1's published tool schemas (mcp-schema TOOLS) and the requirement.
 *
 * Techniques: EP (each tool × problem kind: missing, wrong type, undeclared), BVA (10 / 11 problems; 0
 * required fields), DT (nested paths), EP (payload rules). Level: integration, the stock MCP client over
 * real HTTP to the real core tools (subject.mjs toolsWorld; the domain is the tripwire: never reached).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { assertRefusal } from './cases.mjs'
import { FIXTURE, REFUSAL, TOOL, TOOLS } from './constants.mjs'
import { toolsWorld } from './subject.mjs'

const ID = Object.freeze({ ep: 'ARGS-FIELD-EP', bva: 'ARGS-FIELD-BVA', dt: 'ARGS-FIELD-DT', payload: 'ARGS-PAYLOAD-EP' })
/** R-ARGS: the message words. */
const WORD = Object.freeze({
  required: (field) => field + ': required',
  expected: (field, type) => field + ': expected ' + type,
  undeclared: (field) => field + ': not a declared argument',
  emptyArray: 'pass [] if none',
  /**
   * The lead's correction (2026-11-30, from the independent review): "pass [] if none" is added only to the
   * required arrays where [] is accepted, and to no other array (attachment_put's chunks refuses []).
   */
  emptyAccepted: Object.freeze({ session_start: ['attachments'], session_message: ['attachments'], session_redirect: ['attachments'], inbox_ack: ['receipts'] }),
  /** K2's refusal message bound, in code points; a cut message ends in '…'. */
  maxCodePoints: 500,
  ellipsis: '…',
  more: (n) => '… and ' + n + ' more',
  listed: 10,
  argumentsPath: 'arguments',
  /** "says it must not be empty": the meaning, not one wording. */
  notEmpty: /must not be empty|non-empty|not be empty|cannot be empty/i,
  folderAdvice: 'Set folder to a registered workspace ID or an absolute path',
})
/** Test data: values that must never appear in a message. */
const SECRET = Object.freeze({ text: 'fbtest-secret-value-7f3a91', number: 424242 })
const UNDECLARED = 'fbtestUndeclared'

const json = (v) => JSON.stringify(v)
/** The JSON type a schema node names (undefined for a oneOf / any node). */
const typeOf = (node) => (typeof node?.type === 'string' ? node.type : undefined)
/** A value of another JSON type than `type` (never echoed in the message). */
const wrongValue = (type) => (type === 'string' ? SECRET.number : SECRET.text)

/** P paired and connected; P manages S1. */
async function world(t, sdk) {
  const w = await toolsWorld(t, sdk)
  const p = await w.full(FIXTURE.idP, FIXTURE.nameP)
  assert.equal((await w.managed.manage(FIXTURE.s1, p.principalKey)).ok, true)
  return { w, client: await w.connect(p.token) }
}
const call = (client, name, args) => client.callTool({ name, ...(args === undefined ? {} : { arguments: args }) })
/** An invalid-arguments refusal whose message is a string; answers the message. */
function refusalMessage(result, leaks = []) {
  const s = assertRefusal(result, REFUSAL.invalidArguments, leaks)
  assert.equal(typeof s.message, 'string', 'no message: ' + json(s))
  return s.message
}
/** The field's problem text in `message`: from '<field>: ' to the next '; ' (or the end). */
function problemOf(message, field) {
  const at = message.indexOf(field + ': ')
  if (at < 0) return ''
  const end = message.indexOf('; ', at)
  return message.slice(at, end < 0 ? undefined : end)
}
/** The message names a missing required field of tool `tool` as R-ARGS says, from the field's schema node. */
function assertRequired(message, field, node, tool) {
  const type = typeOf(node)
  assert.ok(message.includes(WORD.required(field) + (type === undefined ? '' : ' ' + type)), 'names ' + WORD.required(field) + ' ' + (type ?? '') + ': ' + message)
  if (node?.description !== undefined) assert.ok(message.includes(node.description), field + ' description missing: ' + message)
  // The lead's correction: only arrays that accept [] say so; the description itself never carries the words.
  const accepts = (WORD.emptyAccepted[tool] ?? []).includes(field)
  if (type === 'array') assert.equal(problemOf(message, field).includes(WORD.emptyArray), accepts, tool + ' ' + field + ': "' + WORD.emptyArray + '" ' + (accepts ? 'missing' : 'must not appear') + ': ' + message)
}
const codePoints = (text) => [...text].length
/** The tools the full caller can call with a required-field or wrong-type probe. */
const requiredOf = (def) => def.inputSchema.required ?? []
const scalarField = (def) => Object.entries(def.inputSchema.properties ?? {}).find(([, node]) => typeOf(node) !== undefined)
/** Valid-looking session_start / session_message arguments (the domain is never reached in these rows). */
const startArgs = (extra = {}) => ({ folder: FIXTURE.folder, title: FIXTURE.title, message: FIXTURE.message, attachments: [], ...extra })
const messageArgs = (extra = {}) => ({ sessionId: FIXTURE.s1, message: FIXTURE.message, attachments: [], ...extra })
const without = (args, key) => { const { [key]: _gone, ...rest } = args; return rest }

export function registerFieldNameCases(sdk) {
  const row = (id, part, title, fn) => caseTest(sdk, id, part, title, fn)

  // ---------------------------------------------------------------- EP: every core tool × problem kind
  for (const def of TOOLS) {
    const required = requiredOf(def)
    row(ID.ep, def.name + ' undeclared', def.name + ': an undeclared argument → invalid-arguments naming "' + UNDECLARED + ': not a declared argument"' + (required.length ? ' and each missing required field (' + required.join(', ') + ')' : '') + '; the value is not echoed', async (t) => {
      const { w, client } = await world(t, sdk)
      const message = refusalMessage(await call(client, def.name, { [UNDECLARED]: SECRET.text }), [SECRET.text])
      assert.ok(message.includes(WORD.undeclared(UNDECLARED)), message)
      for (const field of required) assertRequired(message, field, def.inputSchema.properties[field], def.name)
      assert.deepEqual(w.domainCalls, [], 'the domain was reached')
    })
    const scalar = scalarField(def)
    if (scalar !== undefined) {
      const [field, node] = scalar
      row(ID.ep, def.name + ' wrong type', def.name + ': ' + field + ' of the wrong type → invalid-arguments naming "' + field + ': expected ' + node.type + '"; the value is not echoed', async (t) => {
        const { client } = await world(t, sdk)
        const value = wrongValue(node.type)
        const message = refusalMessage(await call(client, def.name, { [field]: value }), [String(value)])
        assert.ok(message.includes(WORD.expected(field, node.type)), message)
        assert.ok(!message.includes(String(value)), 'the value was echoed: ' + message)
      })
    }
    if (required.length > 0) {
      row(ID.ep, def.name + ' empty', def.name + ' with {} → invalid-arguments naming every required field: ' + required.join(', '), async (t) => {
        const { client } = await world(t, sdk)
        const message = refusalMessage(await call(client, def.name, {}))
        for (const field of required) assertRequired(message, field, def.inputSchema.properties[field], def.name)
      })
    }
  }

  // ---------------------------------------------------------------- EP: the requirement's examples
  row(ID.ep, 'session_start attachments', 'session_start without attachments → a message with "attachments: required array" and "pass [] if none"', async (t) => {
    const { client } = await world(t, sdk)
    const message = refusalMessage(await call(client, TOOL.sessionStart, without(startArgs(), 'attachments')))
    assert.ok(message.includes(WORD.required('attachments') + ' array'), message)
    assert.ok(message.includes(WORD.emptyArray), message)
  })
  for (const [tool, args, field, accepts] of [
    [TOOL.inboxAck, {}, 'receipts', true],
    [TOOL.sessionMessage, without(messageArgs(), 'attachments'), 'attachments', true],
    [TOOL.sessionRedirect, without(messageArgs(), 'attachments'), 'attachments', true],
    [TOOL.attachmentPut, { transferId: 'fbtest-transfer', total: 1, sha256: FIXTURE.zeroDigest, mediaType: 'image/png' }, 'chunks', false],
  ]) {
    row(ID.ep, tool + ' ' + field + ' missing', tool + ' without ' + field + ' → "' + field + ': required array"' + (accepts ? ' with "pass [] if none" ([] is accepted)' : ' WITHOUT "pass [] if none" (an empty ' + field + ' is refused)'), async (t) => {
      const { client } = await world(t, sdk)
      const message = refusalMessage(await call(client, tool, args))
      assert.ok(message.includes(WORD.required(field) + ' array'), message)
      assert.equal(problemOf(message, field).includes(WORD.emptyArray), accepts, message)
    })
  }
  row(ID.ep, 'attachment_put chunks empty', 'attachment_put with chunks [] → invalid-arguments "chunks: expected at least 1"', async (t) => {
    const { client } = await world(t, sdk)
    const message = refusalMessage(await call(client, TOOL.attachmentPut, { transferId: 'fbtest-transfer', total: 1, sha256: FIXTURE.zeroDigest, mediaType: 'image/png', chunks: [] }))
    assert.ok(message.includes('chunks: expected at least 1'), message)
  })

  // ---------------------------------------------------------------- BVA: the 500 code point cap (K2's refusal message bound)
  const longName = (i, n) => 'fbtest' + String(i).padStart(2, '0') + 'x'.repeat(n)
  for (const [label, keyLength] of [['short (under the cap)', 4], ['long (over the cap)', 120]]) {
    row(ID.bva, 'cap ' + label, 'inbox_poll with ' + label + ' undeclared names → the message is at most ' + WORD.maxCodePoints + ' code points; a cut one ends in "' + WORD.ellipsis + '"', async (t) => {
      const { client } = await world(t, sdk)
      const keys = Array.from({ length: WORD.listed }, (_, i) => longName(i, keyLength))
      const message = refusalMessage(await call(client, TOOL.inboxPoll, Object.fromEntries(keys.map((k) => [k, 1]))))
      assert.ok(codePoints(message) <= WORD.maxCodePoints, codePoints(message) + ' code points: ' + message)
      const full = keys.every((k) => message.includes(WORD.undeclared(k)))
      if (!full) assert.ok(message.endsWith(WORD.ellipsis), 'a cut message does not end in ' + WORD.ellipsis + ': ' + message)
      if (keyLength === 4) assert.ok(full, 'a message under the cap was cut: ' + message)
    })
  }
  row(ID.bva, 'cap astral', 'long undeclared names of astral characters: the cap counts code points (≤ ' + WORD.maxCodePoints + '), never splits a surrogate pair', async (t) => {
    const { client } = await world(t, sdk)
    const keys = Array.from({ length: WORD.listed }, (_, i) => 'k' + i + '😀'.repeat(60))
    const message = refusalMessage(await call(client, TOOL.inboxPoll, Object.fromEntries(keys.map((k) => [k, 1]))))
    assert.ok(codePoints(message) <= WORD.maxCodePoints, codePoints(message) + ' code points')
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(message), 'a lone surrogate in the message')
  })
  row(ID.bva, 'cap folder advice', 'session_start without folder and with many long undeclared names: ≤ ' + WORD.maxCodePoints + ' code points, the folder advice kept whole at its end', async (t) => {
    const { client } = await world(t, sdk)
    const extra = Object.fromEntries(Array.from({ length: WORD.listed + 2 }, (_, i) => [longName(i, 80), 1]))
    const message = refusalMessage(await call(client, TOOL.sessionStart, { ...without(startArgs(), 'folder'), ...extra }))
    assert.ok(codePoints(message) <= WORD.maxCodePoints, codePoints(message) + ' code points: ' + message)
    const at = message.indexOf(WORD.folderAdvice)
    assert.ok(at >= 0, 'no folder advice: ' + message)
    const advice = message.slice(at)
    assert.ok(/[.!]$/.test(advice.trim()), 'the advice is not whole at the end: ' + JSON.stringify(advice))
    assert.ok(!advice.endsWith(WORD.ellipsis), 'the advice was cut: ' + JSON.stringify(advice))
  })

  row(ID.ep, 'session_start title 5', 'session_start with title 5 → "title: expected string"', async (t) => {
    const { client } = await world(t, sdk)
    const message = refusalMessage(await call(client, TOOL.sessionStart, startArgs({ title: 5 })))
    assert.ok(message.includes(WORD.expected('title', 'string')), message)
  })
  row(ID.ep, 'secret not echoed', 'a secret-looking string given to an integer field (session_read maxBytes) is not in the message', async (t) => {
    const { client } = await world(t, sdk)
    const message = refusalMessage(await call(client, TOOL.sessionRead, { sessionId: FIXTURE.s1, maxMessages: 1, maxBytes: SECRET.text }), [SECRET.text])
    assert.ok(message.includes(WORD.expected('maxBytes', 'integer')), message)
  })
  for (const [label, args] of [['missing', without(startArgs(), 'folder')], ['empty', startArgs({ folder: '' })]]) {
    row(ID.ep, 'session_start folder ' + label, 'session_start with a ' + label + ' folder → invalid-arguments naming folder and carrying the folder advice', async (t) => {
      const { client } = await world(t, sdk)
      const message = refusalMessage(await call(client, TOOL.sessionStart, args))
      assert.ok(message.includes('folder'), message)
      if (label === 'missing') assert.ok(message.includes(WORD.required('folder') + ' string'), message)
      assert.ok(message.includes(WORD.folderAdvice), 'no folder advice: ' + message)
    })
  }

  // ---------------------------------------------------------------- DT: nested paths
  for (const [label, name, args, expected] of [
    ['answers[0].id missing', TOOL.questionAnswer, { sessionId: FIXTURE.s1, questionId: FIXTURE.requestId, offerId: FIXTURE.requestId + '.r1', answers: [{ selected: [] }] }, [WORD.required('answers[0].id') + ' string']],
    ['answers[1].selected wrong type', TOOL.questionAnswer, { sessionId: FIXTURE.s1, questionId: FIXTURE.requestId, offerId: FIXTURE.requestId + '.r1', answers: [{ id: 'a', selected: [] }, { id: 'b', selected: SECRET.text }] }, [WORD.expected('answers[1].selected', 'array')]],
    ['checkTurn.turnSeq missing', TOOL.sessionRead, { sessionId: FIXTURE.s1, maxMessages: 0, maxBytes: 0, checkTurn: { assignmentId: 'fbtest-asg' } }, [WORD.required('checkTurn.turnSeq') + ' integer', 'Root turn/end journal sequence']],
    ['answer.decision wrong type', TOOL.approvalAnswer, { sessionId: FIXTURE.s1, approvalId: FIXTURE.requestId, offerId: FIXTURE.requestId + '.r1', answer: { decision: SECRET.number } }, [WORD.expected('answer.decision', 'string')]],
    ['receipts[0] undeclared', TOOL.inboxAck, { receipts: [{ eventId: 'e', payloadDigest: FIXTURE.zeroDigest, [UNDECLARED]: 1 }] }, [WORD.undeclared('receipts[0].' + UNDECLARED)]],
  ]) {
    row(ID.dt, label, name + ': ' + label + ' → the message reads ' + expected.join(' / '), async (t) => {
      const { client } = await world(t, sdk)
      const message = refusalMessage(await call(client, name, args), [SECRET.text, String(SECRET.number)])
      for (const part of expected) assert.ok(message.includes(part), JSON.stringify(part) + ' not in: ' + message)
    })
  }

  // ---------------------------------------------------------------- BVA: 10 problems listed in full; 11 → 10 and "… and 1 more"
  const names = (n) => Array.from({ length: n }, (_, i) => 'fbtestU' + String(i + 1).padStart(2, '0'))
  for (const n of [1, WORD.listed, WORD.listed + 1, WORD.listed + 3]) {
    row(ID.bva, n + ' problems', 'inbox_poll with ' + n + ' undeclared arguments → ' + Math.min(n, WORD.listed) + ' named' + (n > WORD.listed ? ' and "' + WORD.more(n - WORD.listed) + '"' : ', no "and N more"'), async (t) => {
      const { client } = await world(t, sdk)
      const all = names(n)
      const message = refusalMessage(await call(client, TOOL.inboxPoll, Object.fromEntries(all.map((k) => [k, SECRET.text]))), [SECRET.text])
      const named = all.filter((k) => message.includes(WORD.undeclared(k)))
      assert.equal(named.length, Math.min(n, WORD.listed), 'named: ' + json(named) + ' in ' + message)
      if (n > WORD.listed) assert.ok(message.includes(WORD.more(n - WORD.listed)), message)
      else assert.ok(!/and \d+ more/.test(message), 'an "and N more" with ' + n + ' problems: ' + message)
    })
  }

  // ---------------------------------------------------------------- EP: payload rules the schema cannot express
  row(ID.payload, 'sessionId empty', 'session_message with sessionId \'\' → invalid-arguments naming sessionId and saying it must not be empty', async (t) => {
    const { w, client } = await world(t, sdk)
    const message = refusalMessage(await call(client, TOOL.sessionMessage, messageArgs({ sessionId: '' })))
    assert.ok(message.includes('sessionId'), message)
    assert.match(message, WORD.notEmpty)
    assert.deepEqual(w.domainCalls, [])
  })
  row(ID.payload, 'duplicate attachments', 'session_message with the same hostRef twice → invalid-arguments naming attachments', async (t) => {
    const { client } = await world(t, sdk)
    const message = refusalMessage(await call(client, TOOL.sessionMessage, messageArgs({ attachments: ['fbtest-ref-1', 'fbtest-ref-1'] })))
    assert.ok(message.includes('attachments'), message)
  })
  row(ID.payload, 'valid unchanged', 'contrast: a call with valid arguments (set_name null) still succeeds', async (t) => {
    const { client } = await world(t, sdk)
    const r = await call(client, TOOL.setName, { name: null })
    assert.equal(r.structuredContent?.ok, true, json(r))
  })
}
