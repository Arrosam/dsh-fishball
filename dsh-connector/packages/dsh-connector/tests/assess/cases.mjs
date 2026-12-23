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
import {
  ATTACHED, bash, BLOCKED, DATA, DIR, FIELDS, HIDDEN, HIGH_COMMANDS, HIGH_TOOLS, HOST, HOSTILE, INCOMPLETE, L, LOW, MARK, MASKED, MASKED_ELSEWHERE, MASKED_ONLY, MODE, NAMED, NEVER_LOW,
  NOT_HIDDEN, NOT_HIGH, NOT_MASKED, ON_HOST, PATCH_CONTENT, PROSE, REASONS, RISK, STATUS, UNDERSTOOD, WORKDIRS,
} from './constants.mjs'
import { assertAbsent, assertFields, assertHidden, assertPlain, assertShape, check, dangersOf, dangerText, maskedParts, partsOf, plainParts, rowOf, show, textOf } from './oracle.mjs'

export function registerAssessCases(sdk) {
  const row = rowOf(sdk)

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
    if (PROSE.some((name) => Object.hasOwn(call.value, name)) && !call.toolName.startsWith('mcp__')) assert.equal(show(a).includes('model prose'), false, 'model prose reached the assessment')
  })

  // ---------------------------------------------------------------- A7
  for (const [rows, blocked, title] of [[MASKED, undefined, 'not blocked'], [MASKED_ELSEWHERE, BLOCKED.hidden, 'blocked: its program is not known to take one'], [MASKED_ONLY, null, 'blocked or not is not asked']]) {
    for (const [part, command, visible, secrets, parts] of rows) row('ASSESS-A7-MASK', part, 'the credential is masked, the rest readable; high with the credential label; ' + title, (assessCall) => {
      const a = check(assessCall, bash(command))
      assertAbsent(a, secrets)
      for (const text of visible) assert.ok(textOf(a).includes(text), `${text} is hidden: ${show(a.fields)}`)
      assert.ok(a.labels.includes(L.credential), show(a.labels))
      assert.ok(partsOf(a).some((p) => p.mark === MARK.masked))
      if (parts !== undefined) assert.deepEqual(plainParts(a.fields.find((field) => field.name === 'command')), parts)
      if (blocked !== null) assert.equal(a.blocked, blocked)
    })
  }
  for (const [command, visible] of ATTACHED) row('ASSESS-A7-ATTACHED', show(command), 'no character of the value is visible, the rest is; not blocked', (assessCall) => {
    const a = check(assessCall, bash(command))
    assert.equal(textOf(a).replace(/['"\\]/g, ''), visible)
    assert.ok(a.labels.includes(L.credential), show(a.labels))
    assert.equal(Object.hasOwn(a, 'blocked'), false)
  })
  for (const command of NOT_MASKED) row('ASSESS-A7-PLAIN', show(command), 'no credential position: no masked part, no credential label', (assessCall) => {
    const a = check(assessCall, bash(command))
    assertPlain(a)
    assert.equal(a.labels.includes(L.credential), false)
  })
  for (const [part, value, masked, secrets, visible] of NAMED) row('ASSESS-A7-NAME', part, 'an argument named as a credential is one masked part; a nested credential is masked in its JSON', (assessCall) => {
    const a = check(assessCall, { toolName: 'mcp__board__login', value })
    assertAbsent(a, secrets)
    for (const name of masked) assert.deepEqual(a.fields.find((field) => field.name === name).parts, [{ mark: MARK.masked }])
    for (const text of visible) assert.ok(textOf(a).includes(text), `${text} is hidden: ${show(a.fields)}`)
    assert.equal(a.labels.includes(L.credential), secrets.length > 0)
  })

  // ---------------------------------------------------------------- A8
  for (const [part, call, secrets] of HIDDEN) row('ASSESS-A8-HIDDEN', part, 'masked, and blocked hidden', (assessCall) => assertHidden(check(assessCall, call), secrets))
  for (const [part, call, secrets] of DATA) row('ASSESS-A8-DATA', part, 'masked, and certainly data: not blocked', (assessCall) => {
    const a = check(assessCall, call)
    assertAbsent(a, secrets)
    assert.ok(partsOf(a).some((p) => p.mark === MARK.masked))
    assert.equal(a.blocked, undefined)
  })
  for (const [part, call] of NOT_HIDDEN) row('ASSESS-A8-PLAIN', part, 'no mask and not blocked', (assessCall) => assertPlain(check(assessCall, call)))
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
