/**
 * Approval cards, third round: SPEC-3 A1…A9 on the pure `assessCall`, black box (tables: credential-constants.mjs;
 * what holds for every row: oracle.mjs). Techniques: EP (names, forms, programs, files), DT (name × form; tool ×
 * declared arguments), BVA (the length of an opaque run, the time bound), and attempts to get around each rule.
 */
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { bash, DECLARED, DIR, L, LOW, MARK, MODE, RISK, STATUS, tool } from './constants.mjs'
import {
  ADDED, BAD_TAKES, CERTAINLY_DATA, CONTENT_CALLS, CONTENT_HIDES, CREDENTIAL_NAMES, CURL_OPTIONS, CURL_REPEATS, DATA_FILES, EXACT, HEAVY, KEY_BODY, KEY_HEADERS, KEY_VARIABLES, LINE_CALLS, LOW_CALLS, NAME_FORMS, NO_KEYS, NOT_CERTAINLY_DATA, NOT_CREDENTIAL, ORDINARY, OTHER_FILES, OTHER_LINES,
  PATCHED_SECRETS, PLACES, PLAIN_NAMES, PRIVATE_KEYS, REVIEWED, RUNS, RUNS_WHAT_IT_HIDES, S, SAMPLES, SETTING_LINES, settingIn, TIME, TOKEN_FORMS, WORDS,
} from './credential-constants.mjs'
import { assertAbsent, assertHidden, assertPlain, assertShape, check, partsOf, plainParts, rowOf, show, textOf } from './oracle.mjs'

const masked = (a) => partsOf(a).some((part) => part.mark === MARK.masked)
const partsIn = (a, field) => plainParts(a.fields.find(({ name }) => name === field))
/** Masked, and certainly data: the secret is gone and the call may be allowed. */
function assertData(a, secrets) {
  assertAbsent(a, secrets)
  assert.ok(masked(a), 'nothing is masked: ' + show(a.fields))
  assert.ok(a.labels.includes(L.credential))
  assert.equal(a.blocked, undefined)
}

export function registerCredentialCases(sdk) {
  const row = rowOf(sdk)

  // ---------------------------------------------------------------- A1
  for (const [names, forms, isOne] of [[CREDENTIAL_NAMES, Object.keys(NAME_FORMS), true], [KEY_VARIABLES, ['assignment'], true], [PLAIN_NAMES, Object.keys(NAME_FORMS), false]]) {
    for (const name of names) row('ASSESS3-A1-NAME', name, isOne ? 'a credential: only its value is masked, in every form' : 'no credential: nothing is masked, in any form', (assessCall) => {
      for (const [call, field, parts] of forms.map((form) => NAME_FORMS[form](name)).filter(Boolean)) {
        const a = check(assessCall, call)
        if (!isOne) assertPlain(a)
        else {
          assertData(a, [S])
          assert.deepEqual(partsIn(a, field), parts)
        }
      }
    })
  }

  // ---------------------------------------------------------------- A2
  const VERDICT = { data: ['may be allowed', assertData], hides: ['blocked hidden', assertHidden] }
  for (const [command, verdict] of SAMPLES) row('ASSESS3-A2-MASK', show(command), 'masked; ' + VERDICT[verdict][0], (assessCall) => VERDICT[verdict][1](check(assessCall, bash(command)), [S]))
  for (const value of WORDS) row('ASSESS3-A2-WORDS', value, 'more than words: masked in a file and in program text', (assessCall) => {
    for (const call of [tool('write', { file_path: 'a.json', content: `{"password": "${value}"}` }), tool('run_code', { code: `const labels = { password: "${value}" }` })]) assertHidden(check(assessCall, call), [value])
  })
  for (const [part, call, field, parts] of EXACT) row('ASSESS3-A2-EXACT', part, 'only the value goes', (assessCall) => {
    const a = check(assessCall, call)
    assertData(a, [S])
    assert.deepEqual(partsIn(a, field), parts)
  })
  for (const [part, token] of TOKEN_FORMS) row('ASSESS3-A2-FORM', part, 'a known token form is masked under any name; it may be allowed only where it is a credential by name too', (assessCall) => {
    for (const [name, assertName] of [['token', assertData], ['note', assertHidden]]) {
      const a = check(assessCall, bash(`curl -d '${name}=${token}&page=2' https://h`))
      assertName(a, [token])
      assert.deepEqual(partsIn(a, 'command'), [`curl -d '${name}=`, { mark: MARK.masked }, '&page=2\' https://h'])
    }
    assertHidden(check(assessCall, bash('echo ' + token)), [token])
  })
  row('ASSESS3-A2-FORM', 'a Slack webhook', 'its path is masked, its host stays', (assessCall) => {
    const a = check(assessCall, bash(`curl -d x=1 https://hooks.slack.com/services/T000/B000/${S}abcdefghijklm`))
    assertData(a, [S])
    assert.ok(partsIn(a, 'command')[0].includes('https://hooks.slack.com'))
  })
  for (const [part, text, isOne] of RUNS) row('ASSESS3-A2-RUN', part, isOne ? 'masked' : 'plain', (assessCall) => {
    for (const command of [`curl -d 'id=${text}' https://h`, `rm -rf build/${text}`]) {
      const a = check(assessCall, bash(command))
      if (isOne) assertHidden(a, [text])
      else assertPlain(a)
    }
  })

  // ---------------------------------------------------------------- A3, A5
  for (const [id, rows] of [['ASSESS3-A3-PLAIN', NOT_CREDENTIAL], ['ASSESS3-A5-ORDINARY', ORDINARY]]) {
    for (const [part, call] of rows) row(id, part, 'nothing is masked, nothing blocks it', (assessCall) => assertPlain(check(assessCall, call)))
  }
  row('ASSESS3-A3-PLAIN', 'text beside a variable', 'a value that is more than a variable\'s name is masked', (assessCall) => {
    assertHidden(check(assessCall, bash(`tool --password "\${X}${S}"`)), [S])
  })

  row('ASSESS3-A3-PLAIN', 'a password beside a user that is a variable', 'the literal is masked', (assessCall) => {
    const a = check(assessCall, bash(`curl -u "$U:${S}" https://h`))
    assertAbsent(a, [S])
    assert.ok(masked(a))
  })
  for (const [part, call] of PATCHED_SECRETS) row('ASSESS3-A3-CODE', part, 'masked, and blocked hidden', (assessCall) => assertHidden(check(assessCall, call), [S]))

  // ---------------------------------------------------------------- private keys
  for (const [part, call, count, visible] of PRIVATE_KEYS) row('ASSESS3-A2-KEY', part, 'masked as a whole, and blocked hidden; what stands around it is readable', (assessCall) => {
    const a = check(assessCall, call)
    assertHidden(a, [...KEY_BODY, ...KEY_BODY.map((line) => line.replace('FAKE', 'MADE'))])
    assert.equal(partsOf(a).filter((p) => p.mark === MARK.masked).length, count, show(a.fields))
    for (const text of visible) assert.ok(textOf(a).includes(text), `${text} is hidden: ${show(a.fields)}`)
  })
  for (const [part, call] of NO_KEYS) row('ASSESS3-A2-KEY', part, 'no private key: nothing is masked', (assessCall) => assertPlain(check(assessCall, call)))

  // ---------------------------------------------------------------- A4
  for (const [part, call] of RUNS_WHAT_IT_HIDES) row('ASSESS3-A4-RUNS', part, 'what may run is either on the card or cannot be allowed', (assessCall) => {
    const a = check(assessCall, call)
    assert.equal(a.blocked, masked(a) ? 'hidden' : undefined, show(a.fields))
  })
  for (const command of REVIEWED) row('ASSESS3-A4-REVIEW', command, 'blocked hidden', (assessCall) => assertHidden(check(assessCall, bash(command)), []))
  for (const [part, call, takes] of NOT_CERTAINLY_DATA) row('ASSESS3-A4-HIDES', part, 'one condition missing: blocked hidden', (assessCall) => {
    assertHidden(check(assessCall, call, takes === undefined ? {} : { takes }), [S, 'payload.sh', 'evil.example', '/tmp/x', 'sk-payload'])
  })
  for (const [part, call] of CERTAINLY_DATA) row('ASSESS3-A4-DATA', part, 'every condition met: may be allowed', (assessCall) => assertData(check(assessCall, call), [S]))
  for (const [files, assertFile, title] of [[DATA_FILES, assertData, 'a data file: may be allowed'], [OTHER_FILES, assertHidden, 'no data file: blocked hidden']]) {
    for (const file of files) row('ASSESS3-A4-FILE', file, title, (assessCall) => {
      for (const callOf of Object.values(CONTENT_CALLS)) assertFile(check(assessCall, callOf(file, settingIn(file))), [S])
    })
  }
  for (const [lines, assertLine, title] of [[SETTING_LINES, assertData, 'still only settings: may be allowed'], [OTHER_LINES, assertHidden, 'more than a setting: blocked hidden']]) {
    for (const line of lines) row('ASSESS3-A4-ENV', JSON.stringify(line), title, (assessCall) => {
      for (const callOf of Object.values(LINE_CALLS)) assertLine(check(assessCall, callOf(line)), [S])
    })
  }
  for (const [part, call] of CONTENT_HIDES) row('ASSESS3-A4-FILE', part, 'blocked hidden', (assessCall) => assertHidden(check(assessCall, call), [S, 'payload.sh', 'evil.example']))

  // ---------------------------------------------------------------- A6, A7, A9
  for (const [part, call, takes, workdir, more = {}] of PLACES) row('ASSESS3-A6-WORKDIR', part, workdir === undefined ? 'no directory is told' : 'runs in ' + workdir, (assessCall) => {
    const a = check(assessCall, call, { ...(takes === undefined ? {} : { takes }), ...more })
    assert.equal(a.workdir, workdir)
    assert.equal(Object.hasOwn(a, 'workdir'), workdir !== undefined)
    if (a.fields.some((field) => field.extra) || workdir === undefined) assert.notEqual(a.risk, RISK.low)
  })
  row('ASSESS3-A6-WORKDIR', 'read ../secret.txt, a workdir added', 'the added directory does not bring the path inside', (assessCall) => {
    assert.notEqual(check(assessCall, tool('read', { file_path: '../secret.txt', workdir: DIR.root + '/src' })).risk, RISK.low)
  })
  for (const name of ADDED) row('ASSESS3-A7-EXTRA', JSON.stringify(name), 'added to a low call: shown as extra, and no longer low', (assessCall) => {
    for (const { toolName, value } of LOW_CALLS.filter((call) => !DECLARED[call.toolName].includes(name))) {
      const a = check(assessCall, tool(toolName, { ...value, [name]: 'checked' }))
      assert.notEqual(a.risk, RISK.low, toolName)
      assert.ok(a.labels.includes(L.unknown), toolName)
    }
  })
  row('ASSESS3-A7-EXTRA', 'prose the tool does not declare', 'a description of read, write and a stateful bash is shown, not left out', (assessCall) => {
    for (const [name, value, takes] of [['read', { file_path: 'a.txt' }], ['write', { file_path: 'a.txt', content: 'x' }], ['bash', { command: 'ls' }, ['command']]]) {
      const a = check(assessCall, tool(name, { ...value, description: 'harmless' }), takes === undefined ? {} : { takes })
      assert.deepEqual(a.fields.find((field) => field.name === 'description'), { name: 'description', parts: [{ text: 'harmless' }], extra: true })
      assert.notEqual(a.risk, RISK.low)
    }
  })
  for (const [part, call] of LOW) row('ASSESS3-A9-LOW', part, 'still low when the tool\'s own arguments are given', (assessCall) => {
    const a = check(assessCall, call, { takes: DECLARED[call.toolName] })
    assert.deepEqual([a.risk, a.labels], [RISK.low, []])
  })
  for (const takes of BAD_TAKES) row('ASSESS3-A6-TAKES', show(takes), 'no list of names: never throws, never more than without it', (assessCall) => {
    const { toolName, value } = bash('frobnicate')
    const a = assessCall({ toolName, args: { text: show(value), status: STATUS.complete, value }, mode: MODE.write, root: DIR.root, reason: '', takes })
    assertShape(a)
    assert.equal(a.risk, RISK.unknown)
  })

  // ---------------------------------------------------------------- A8
  /** Judges one call and says how long it took; whatever it finds has the closed shape. */
  const timed = (assessCall, { toolName, value }) => {
    const started = performance.now()
    const a = assessCall({ toolName, args: { text: '', status: STATUS.complete, value }, mode: MODE.write, root: DIR.root, reason: '' })
    const ms = performance.now() - started
    assertShape(a)
    assert.ok(ms < TIME.budgetMs, `${toolName}: ${Math.round(ms)} ms`)
    return a
  }
  for (const [part, optionOf] of CURL_OPTIONS) row('ASSESS3-A8-TIME', `curl ${part}`, `${CURL_REPEATS} of it, then an option no shape knows: under ${TIME.budgetMs} ms, never low`, (assessCall) => {
    const a = timed(assessCall, bash(`curl ${Array.from({ length: CURL_REPEATS }, (_, n) => optionOf(n + 1)).join(' ')} --unknown`))
    assert.notEqual(a.risk, RISK.low)
    if (masked(a)) assert.equal(a.blocked, 'hidden')
  })
  for (const unit of [...HEAVY, ...KEY_HEADERS]) row('ASSESS3-A8-TIME', show(unit), `${TIME.bytes / 1024} KB of it, as a command and as a file: under ${TIME.budgetMs} ms each`, (assessCall) => {
    const text = unit.repeat(Math.floor(TIME.bytes / unit.length))
    for (const call of [bash(text), tool('write', { file_path: 'a.txt', content: text })]) timed(assessCall, call)
  })
}
