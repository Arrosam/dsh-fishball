// A task session's own permission request (src/asks/mask.js): the values no manager, card or stored wake may hold. The rows
// are those an independent review found readable (2026-12-25), and calls that hold no credential and must stay readable.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { maskedTexts } from '../src/asks/mask.js'

const SECRET = 'hunter2'
const RANDOM = 'aB3'.repeat(12)
const shown = (toolName, args) => maskedTexts(toolName, Object.entries(args).map(([name, text]) => ({ name, text })))
const visible = (fields) => fields.flatMap(({ parts }) => parts.map((part) => part.text ?? '')).join('\n')
const masks = (fields) => fields.some(({ parts }) => parts.some((part) => part.masked === true))

for (const [command, secret = SECRET] of [
  [`psql postgres://app:${SECRET}@db/x`], [`curl -u bob:${SECRET} https://x.test`], [`git clone https://bob:${SECRET}@x.test/r.git`],
  [`mysql --password ${SECRET}`], [`mysql -p${SECRET} db`], [`PGPASSWORD=${SECRET} psql`], [`DB_PASSWD="${SECRET}" ./run`],
  [`sshpass -p ${SECRET} ssh host`], [`redis-cli -a ${SECRET}`], [`curl -H "Authorization: Bearer ${RANDOM}" x`, RANDOM],
  ['aws configure set x AKIAABCDEFGHIJ234567', 'AKIAABCDEFGHIJ234567'], ['echo sk-abc123def456', 'sk-abc123def456'], [`echo ${RANDOM}`, RANDOM],
]) test(`MASK-EP-01 bash: ${command} → its credential is not shown`, () => {
  const fields = shown('bash', { command })
  assert.equal(visible(fields).includes(secret), false, visible(fields))
  assert.equal(masks(fields), true)
})

for (const [toolName, args] of [
  ['write', { file_path: '/x/.env', content: `A=1\nAPI_KEY=${SECRET}\n` }], ['write', { file_path: '/x/a.json', content: `{"clientSecret": "${SECRET}"}` }],
  ['mcp_call', { password: SECRET }], ['mcp_call', { headers: `{"Authorization":"Basic ${SECRET}"}` }], ['pwsh', { command: `$password = '${SECRET}'` }],
]) test(`MASK-EP-02 ${toolName}: ${JSON.stringify(args)} → its credential is not shown`, () => {
  assert.equal(visible(shown(toolName, args)).includes(SECRET), false)
})

for (const command of [
  `git checkout ${'0a1b2c3d4e'.repeat(4)}`, 'echo "sort key: name"', 'rm -rf build && npm run build', 'PGPASSWORD=$PGPASSWORD psql',
  'cat a_very_long_file_name_2026_12_25_with_many_words.test.mjs',
]) test(`MASK-EP-03 bash: ${command} → shown whole`, () => {
  assert.deepEqual(shown('bash', { command }), [{ name: 'command', parts: [{ text: command }] }])
})

test('MASK-EP-04 a credential of the call that the reason repeats → hidden in both', () => {
  const value = 'correct-horse-9'
  assert.equal(visible(shown('bash', { reason: `log in with ${value}`, command: `mysql --password=${value}` })).includes(value), false)
})
