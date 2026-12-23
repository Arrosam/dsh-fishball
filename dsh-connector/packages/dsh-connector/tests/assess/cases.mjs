/**
 * Approval cards, server side, SPEC section A1…A8: the pure `assessCall` of src/domain/assess.js, black box.
 * Techniques: EP (each program, tool and syntax class), DT (label × command; mode × requested mode × reason;
 * status × value), BVA (31 / 32 characters of an opaque run; the root itself and a sibling that starts like it),
 * and adversarial rows: quoting, escapes, separators, option forms and paths inside options that try to pass
 * a rule. Every row, whatever its table, also passes `check`: the closed shape of A1, A6's risk/labels rule,
 * and the fields rebuilt against the arguments.
 *
 * Level: unit (one module bound to the DSH version of the run; no DSH process).
 */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import {
  ATTACHED, bash, BLOCKED, DIR, FIELDS, HEADERS, HIDDEN, HIGH_COMMANDS, HIGH_TOOLS, HOST, HOSTILE, INCOMPLETE, KEYS, KNOWN_TOOLS, L, LOW, MARK, MASKED, MODE, NAMED, NEVER_LOW,
  NOT_FIELDS, NOT_HIGH, NOT_MASKED, ON_HOST, PATCH_CONTENT, REASONS, RISK, run, STATUS, UNDERSTOOD, WORKDIRS,
} from './constants.mjs'

const MODULE = fileURLToPath(new URL('../../src/domain/assess.js', import.meta.url))
const show = (value) => JSON.stringify(value)
const values = (words) => Object.values(words)

// ------------------------------------------------------------------------------------------------ the oracle

const maskedParts = (field) => field.parts.filter((part) => part.mark === MARK.masked)
const partsOf = (assessment) => assessment.fields.flatMap((field) => field.parts)
const dangerText = (assessment) => partsOf(assessment).filter((part) => part.mark === MARK.danger).map((part) => part.text)
const textOf = (assessment) => partsOf(assessment).map((part) => part.text ?? '').join('')
/** The parts with their danger marks dropped and neighbouring text joined: what A7 fixes. */
function plainParts(field) {
  const plain = []
  for (const part of field.parts) {
    if (part.mark === MARK.masked) plain.push({ mark: MARK.masked })
    else if (typeof plain.at(-1) === 'string') plain[plain.length - 1] += part.text
    else plain.push(part.text)
  }
  return plain
}
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A1's closed shape and A6's rule, for any input. */
function assertShape(a) {
  assert.ok(a !== null && typeof a === 'object' && !Array.isArray(a), 'not an object: ' + show(a))
  assert.deepEqual(Object.keys(a).filter((key) => !KEYS.includes(key)), [], 'a key the SPEC does not name')
  assert.ok(values(RISK).includes(a.risk), 'risk ' + show(a.risk))
  assert.ok(Array.isArray(a.labels) && a.labels.every((label) => values(L).includes(label)), 'labels ' + show(a.labels))
  assert.equal(new Set(a.labels).size, a.labels.length, 'a label twice: ' + show(a.labels))
  for (const key of ['mode', 'requestedMode', 'workdir', 'blocked']) if (Object.hasOwn(a, key)) assert.equal(typeof a[key], 'string', key)
  if (Object.hasOwn(a, 'blocked')) assert.ok(values(BLOCKED).includes(a.blocked), 'blocked ' + show(a.blocked))
  assert.ok(Array.isArray(a.fields), 'fields ' + show(a.fields))
  for (const field of a.fields) {
    assert.deepEqual(Object.keys(field).sort(), ['name', 'parts'])
    assert.equal(typeof field.name, 'string')
    for (const part of field.parts) {
      if (part.mark === MARK.masked) assert.deepEqual(part, { mark: MARK.masked }, 'a masked part says more than that it is masked')
      else {
        assert.equal(typeof part.text, 'string')
        assert.deepEqual(Object.keys(part).filter((key) => key !== 'text'), part.mark === undefined ? [] : ['mark'])
        if (part.mark !== undefined) assert.equal(part.mark, MARK.danger)
      }
    }
  }
  const dangers = a.labels.filter((label) => label !== L.unknown)
  if (a.risk === RISK.low) assert.deepEqual([a.labels, dangerText(a)], [[], []], 'low with a label or a danger mark')
  else if (a.risk === RISK.unknown) assert.deepEqual(a.labels, [L.unknown])
  assert.equal(a.risk === RISK.high, dangers.length > 0, `risk ${a.risk} with labels ${show(a.labels)}`)
}
/** A1: the fields are the call's arguments, in order, each argument's text whole around its masks. */
function assertFields(a, toolName, value) {
  const known = KNOWN_TOOLS.includes(toolName)
  const names = Object.keys(value).filter((name) => !(known && NOT_FIELDS.includes(name)))
  assert.deepEqual(a.fields.map((field) => field.name), names)
  for (const field of a.fields) {
    const argument = Object.getOwnPropertyDescriptor(value, field.name).value
    const sent = typeof argument === 'string' ? argument : JSON.stringify(argument)
    if (maskedParts(field).length === 0) assert.equal(field.parts.map((part) => part.text).join(''), sent, field.name)
    else {
      const pattern = field.parts.map((part) => (part.mark === MARK.masked ? '[\\s\\S]+?' : escaped(part.text))).join('')
      assert.match(sent, new RegExp('^' + pattern + '$'), `${field.name}: the text around the masks is not the argument's`)
    }
  }
}

/** Assesses one complete call and checks everything that holds for each: `{assessment}`. */
function check(assessCall, { toolName, value }, { mode = MODE.write, root = DIR.root, reason = '' } = {}) {
  const input = { toolName, args: { text: JSON.stringify(value), status: STATUS.complete, value }, mode, root, reason }
  const before = structuredClone(input)
  const a = assessCall(input)
  assertShape(a)
  assertFields(a, toolName, value)
  assert.deepEqual(input, before, 'the input was changed')
  assert.notEqual(a.blocked, BLOCKED.incomplete, 'complete arguments read as incomplete')
  return a
}
const dangersOf = (a) => a.labels.filter((label) => label !== L.unknown).sort()
/** No secret anywhere in the assessment, its keys and paths included (A7). */
function assertAbsent(a, secrets) {
  const all = JSON.stringify(a)
  for (const secret of secrets) assert.equal(all.includes(secret), false, `${secret} is in ${all}`)
}

// ------------------------------------------------------------------------------------------------ the cases

export function registerAssessCases(sdk) {
  const row = (id, part, title, fn) => caseTest(sdk, id, part, title, async () => {
    const { assessCall } = await importBound(sdk, MODULE)
    assert.equal(typeof assessCall, 'function', 'src/domain/assess.js exports no assessCall()')
    return fn(assessCall)
  })

  // ---------------------------------------------------------------- A3, A4, A6
  for (const [part, call] of LOW) for (const mode of [MODE.write, MODE.readOnly]) {
    row('ASSESS-A3-LOW', `${part} in ${mode}`, 'provable: low, no label, no danger mark, not blocked', (assessCall) => {
      const a = check(assessCall, call, { mode })
      assert.deepEqual([a.risk, a.labels, a.mode], [RISK.low, [], mode])
      assert.equal(Object.hasOwn(a, 'blocked'), false)
    })
  }
  for (const [part, call] of NEVER_LOW) row('ASSESS-A4-NEVER', part, 'not provable: never low', (assessCall) => {
    assert.notEqual(check(assessCall, call).risk, RISK.low)
  })
  // A3's conditions on the session, on a call that is low otherwise.
  for (const [part, at] of [['mode unknown', { mode: null }], ['a mode DSH does not have', { mode: 'unrestricted' }], ['root unknown', { root: null }]]) {
    row('ASSESS-A4-NEVER', part, 'ls and read stay unknown', (assessCall) => {
      const known = Object.fromEntries(Object.entries({ mode: MODE.write, root: DIR.root, ...at }).filter(([, value]) => value !== null))
      for (const [toolName, value] of [['bash', bash('ls').value], ['read', { file_path: 'notes.txt' }]]) {
        const a = assessCall({ toolName, args: { text: show(value), status: STATUS.complete, value }, reason: '', ...known })
        assertShape(a)
        assert.deepEqual([a.risk, a.labels], [RISK.unknown, [L.unknown]])
        if (known.mode === undefined) assert.equal(Object.hasOwn(a, 'mode'), false, 'a mode nobody told')
      }
    })
  }

  // ---------------------------------------------------------------- A3 / A4: another machine
  for (const [command, labels] of ON_HOST) for (const root of [undefined, HOST.cwd]) {
    row('ASSESS-A4-HOST', `${command}${root === undefined ? '' : ', a root given too'}`, `on ${HOST.id}: never low, its own labels kept; workdir names the machine`, (assessCall) => {
      const { value } = bash(command)
      const a = assessCall({ toolName: 'bash', args: { text: show(value), status: STATUS.complete, value }, mode: MODE.write, reason: '', host: HOST, ...(root === undefined ? {} : { root }) })
      assertShape(a)
      assertFields(a, 'bash', value)
      assert.notEqual(a.risk, RISK.low)
      assert.deepEqual(dangersOf(a), labels)
      if (root === undefined) assert.equal(a.workdir, `${HOST.id}:${HOST.cwd}`)
    })
  }

  // ---------------------------------------------------------------- A5
  const high = (id, part, call, labels, word) => row(id, part, `high: ${labels.join(', ')}`, (assessCall) => {
    const a = check(assessCall, call)
    assert.equal(a.risk, RISK.high)
    assert.deepEqual(dangersOf(a), [...labels].sort())
    if (word !== undefined) assert.ok(dangerText(a).some((text) => text.includes(word)), `no danger part holds ${word}: ${show(a.fields)}`)
  })
  // A command's risk is always found in its text; a file tool's is the tool itself, so no word is asked there.
  for (const [command, labels, word = ''] of HIGH_COMMANDS) high('ASSESS-A5-BASH', show(command), bash(command), labels, word)
  for (const [part, call, labels, word] of HIGH_TOOLS) high('ASSESS-A5-FILE', part, call, labels, word)
  for (const [command, labels] of UNDERSTOOD) row('ASSESS-A5-UNKNOWN', show(command), `labels exactly ${labels.join(', ')}`, (assessCall) => {
    assert.deepEqual([...check(assessCall, bash(command)).labels].sort(), [...labels].sort())
  })
  for (const command of NOT_HIGH) row('ASSESS-A5-ARGUMENT', show(command), 'only looks dangerous: no danger label, never high', (assessCall) => {
    const a = check(assessCall, bash(command))
    assert.deepEqual(dangersOf(a), [])
    assert.deepEqual(dangerText(a), [])
  })
  row('ASSESS-A5-ARGUMENT', 'a patch marker in an added line', 'the text of a new file deletes and updates nothing', (assessCall) => {
    assert.deepEqual(dangersOf(check(assessCall, PATCH_CONTENT)), [])
  })
  row('ASSESS-A5-DANGER', 'ls src && rm -rf build', 'the danger part is the text the risk was found in, not the harmless command beside it', (assessCall) => {
    const marked = dangerText(check(assessCall, bash('ls src && rm -rf build'))).join(' ')
    assert.ok(marked.includes('rm'), marked)
    assert.equal(marked.includes('src'), false, marked)
  })

  // ---------------------------------------------------------------- A5: full access
  for (const [part, mode, requested, reason] of [
    ['the session\'s mode', MODE.full, undefined, ''], ['the requested mode', MODE.write, MODE.full, ''], ['both', MODE.full, MODE.full, ''], ['requested from read-only', MODE.readOnly, MODE.full, ''],
  ]) row('ASSESS-A5-FULL', part, 'ls is high with full-access alone; mode and requestedMode are reported', (assessCall) => {
    const a = check(assessCall, bash('ls', requested === undefined ? {} : { sandbox_permissions: requested, justification: 'fixture' }), { mode, reason })
    assert.deepEqual([a.risk, a.labels, a.mode, a.requestedMode], [RISK.high, [L.full], mode, requested])
    assert.equal(Object.hasOwn(a, 'requestedMode'), requested !== undefined)
  })
  row('ASSESS-A5-FULL', 'with another danger', 'rm -rf in a full-access session: both labels', (assessCall) => {
    assert.deepEqual(dangersOf(check(assessCall, bash('rm -rf build'), { mode: MODE.full })), [L.full, L.recursive].sort())
  })
  for (const [part, reason, full] of REASONS) row('ASSESS-A5-REASON', part, full ? 'DSH\'s own prefix: high with full-access' : 'not DSH\'s own prefix for full access: ls stays low', (assessCall) => {
    const a = check(assessCall, bash('ls'), { reason })
    assert.deepEqual([a.risk, a.labels], full ? [RISK.high, [L.full]] : [RISK.low, []])
  })

  // ---------------------------------------------------------------- A1: workdir and fields
  for (const [part, root, workdir, expected] of WORKDIRS) row('ASSESS-A1-WORKDIR', part, expected === undefined ? 'absent' : expected, (assessCall) => {
    const value = bash('ls', workdir === undefined ? {} : { workdir }).value
    const a = assessCall({ toolName: 'bash', args: { text: show(value), status: STATUS.complete, value }, mode: MODE.write, root, reason: '' })
    assertShape(a)
    assert.equal(a.workdir, expected)
    assert.equal(Object.hasOwn(a, 'workdir'), expected !== undefined)
  })
  for (const [part, call] of FIELDS) row('ASSESS-A1-FIELDS', part, 'the arguments in order under their names, each text whole; a known tool\'s prose, mode and workdir are not fields', (assessCall) => {
    const a = check(assessCall, call)
    assert.deepEqual(a.fields.flatMap(maskedParts), [])
    if (KNOWN_TOOLS.includes(call.toolName)) assert.equal(show(a).includes('model prose'), false, 'model prose reached the assessment')
  })

  // ---------------------------------------------------------------- A7
  for (const [part, command, visible, secrets, parts] of [...MASKED, ...HEADERS]) row('ASSESS-A7-MASK', part, 'the credential is masked, the rest readable; high with the credential label; a plain one does not block', (assessCall) => {
    const a = check(assessCall, bash(command))
    assertAbsent(a, secrets)
    for (const text of visible) assert.ok(textOf(a).includes(text), `${text} is hidden: ${show(a.fields)}`)
    assert.ok(a.labels.includes(L.credential), show(a.labels))
    assert.ok(partsOf(a).some((p) => p.mark === MARK.masked))
    if (parts !== undefined) assert.deepEqual(plainParts(a.fields.find((field) => field.name === 'command')), parts)
    if (!HEADERS.some(([header]) => header === part)) assert.equal(Object.hasOwn(a, 'blocked'), false, 'a credential position reads as hidden')
  })
  for (const [command, visible] of ATTACHED) row('ASSESS-A7-ATTACHED', show(command), 'no character of the value is visible, the rest is; not blocked', (assessCall) => {
    const a = check(assessCall, bash(command))
    assert.equal(textOf(a).replace(/['"\\]/g, ''), visible)
    assert.ok(a.labels.includes(L.credential), show(a.labels))
    assert.equal(Object.hasOwn(a, 'blocked'), false)
  })
  for (const command of NOT_MASKED) row('ASSESS-A7-PLAIN', show(command), 'no credential position: no masked part, no credential label', (assessCall) => {
    const a = check(assessCall, bash(command))
    assert.deepEqual(a.fields.flatMap(maskedParts), [])
    assert.equal(a.labels.includes(L.credential), false)
    assert.equal(Object.hasOwn(a, 'blocked'), false)
  })
  for (const [part, value, masked, secrets, visible] of NAMED) row('ASSESS-A7-NAME', part, 'an argument named as a credential is one masked part; a nested credential is masked in its JSON', (assessCall) => {
    const a = check(assessCall, { toolName: 'mcp__board__login', value })
    assertAbsent(a, secrets)
    for (const name of masked) assert.deepEqual(a.fields.find((field) => field.name === name).parts, [{ mark: MARK.masked }])
    for (const text of visible) assert.ok(textOf(a).includes(text), `${text} is hidden: ${show(a.fields)}`)
    assert.equal(a.labels.includes(L.credential), secrets.length > 0)
  })

  // ---------------------------------------------------------------- A8
  for (const [part, call, blocked, masked, gone = []] of HIDDEN) row('ASSESS-A8-HIDDEN', part, blocked === undefined ? 'not blocked' : 'blocked hidden', (assessCall) => {
    const a = check(assessCall, call)
    assert.equal(a.blocked, blocked)
    assert.equal(Object.hasOwn(a, 'blocked'), blocked !== undefined)
    assert.equal(partsOf(a).some((p) => p.mark === MARK.masked), masked)
    assertAbsent(a, gone)
    if (masked) assertAbsent(a, [run(32)])
  })
  for (const [part, status, value] of INCOMPLETE) row('ASSESS-A8-INCOMPLETE', part, 'blocked incomplete, never low; full access is still named', (assessCall) => {
    const input = { toolName: 'bash', args: { text: '{"command":"ls', status, value }, root: DIR.root, reason: '' }
    const a = assessCall({ ...input, mode: MODE.write })
    assertShape(a)
    assert.deepEqual([a.blocked, a.risk, a.labels], [BLOCKED.incomplete, RISK.unknown, [L.unknown]])
    const full = assessCall({ ...input, mode: MODE.full })
    assertShape(full)
    assert.equal(full.blocked, BLOCKED.incomplete)
    assert.deepEqual([full.risk, dangersOf(full)], [RISK.high, [L.full]])
  })

  // ---------------------------------------------------------------- A2
  for (const [part, input] of HOSTILE) row('ASSESS-A2-HOSTILE', part, 'answers an assessment that is not low; never throws', (assessCall) => {
    const a = part === 'no argument' ? assessCall() : assessCall(input())
    assertShape(a)
    assert.notEqual(a.risk, RISK.low)
  })
  row('ASSESS-A2-PURE', 'called again', 'the same call answers the same assessment, whatever was assessed between', (assessCall) => {
    const first = check(assessCall, bash('ls'))
    check(assessCall, bash('sudo rm -rf build'), { mode: MODE.full })
    assert.deepEqual(check(assessCall, bash('ls')), first)
  })
}
