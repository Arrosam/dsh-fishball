// R1 and R7 of the review of 5954a1130 (2026-12-23): what a task writes when it gives up is masked in no time whatever its
// shape, and the usual ways to write a credential or a path do not survive, while ordinary words do. Written from the
// requirements alone. The board's own masking runs in a child process (./ps1-worker/masking-child.mjs), so a pattern that
// backtracks without end fails its row instead of hanging the suite; that a give-up is masked with it at all is
// ps1-worker-failures G5.
// Techniques: BVA (lengths 40, 400, 4000), EP (shapes; ways to write a secret), error guessing.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'

const CHILD = path.join(import.meta.dirname, 'ps1-worker', 'masking-child.mjs')
const MAX = 4000
/** The requirement's bound for one text, and the harness's for a whole child. */
const LIMIT = Object.freeze({ textMs: 50, childMs: 15_000 })
const fill = (part, length = MAX) => part.repeat(Math.ceil(length / part.length)).slice(0, length)
const UUID = '6cdd5ab0-7b5f-4f0e-bb2e-7d1b3c7d8e9f'
/** The last part of the first ones is a later slash: without one a path pattern gives up before it tries. */
const SHAPES = Object.freeze({
  ...Object.fromEntries([40, 400, 4000].map((n) => ['a slash and ' + n + ' characters without a space', ('/' + fill('abcde-ghij', n)).slice(0, MAX - 4) + ' a/b'])),
  ...Object.fromEntries([40, 400, 4000].map((n) => ['a home sign and ' + n + ' characters', ('~' + fill('abcde-ghij', n)).slice(0, MAX - 4) + ' a/b'])),
  'Chinese prose with a slash': fill('前端/后端接口不一致，无法继续；需要项目经理确认以哪个为准，才能继续。'),
  'Chinese prose without punctuation after a slash': '前端 /' + fill('后端接口不一致无法继续需要项目经理确认以哪个为准才能继续', MAX - 4),
  'many path parts': fill('/a'),
  'many slashes': fill('/'),
  'a session file path': '/Users/fbtest/a/session-fishball-task-' + UUID + '-' + UUID + '.jsonl',
  'session file paths': fill('/Users/fbtest/a/session-' + UUID + '.jsonl '),
  'double quotes': fill('"'), 'single quotes': fill('\''), 'mixed quotes and colons': fill('": "'),
  'password repeated': fill('password'), 'password and spaces': fill('password '), 'password and equals signs': fill('password='),
  'names with underscores': fill('MY_'), 'underscores then a keyword': fill('_', MAX - 8) + 'password', 'dashes': fill('-'),
  'base64-like': fill('QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo'), 'base64-like with signs': fill('ab+/cd=='), 'equals signs': fill('='),
  'a token prefix repeated': fill('sk-ghp_eyJ'), 'dots': fill('eyJabcdefabcdef.'), 'bearer repeated': fill('bearer '),
  'Windows path parts': fill('C:\\a\\'), 'back slashes': fill('\\'), 'URL starts': fill('https://a'), 'URL credentials without a host': 'https://' + fill('a:', MAX - 8),
  'spaces': fill(' '), 'line ends': fill('\n'), 'dollar signs': fill('$HOME'), 'the start of a PEM block': fill('-----BEGIN PRIVATE KEY-----'), 'a PEM block that never ends': '-----BEGIN RSA PRIVATE KEY-----\n' + fill('MIIEvQIBADAN\n', MAX - 32),
  'Chinese prose with paths and punctuation': fill('日志在 /Users/fbtest/a.log，后端「/tmp/x」不一致；'), 'Chinese keywords and 是': fill('密码是'), 'Chinese keywords and 为': fill('令牌为一次性的，'), 'Chinese punctuation': fill('，。；'),
  '密码 repeated': fill('密码'), '密码 and full-width colons': fill('密码：'),
})

/** What the child printed for texts; stuck names the text it never finished. */
function child(texts, more = {}) {
  const out = spawnSync(process.execPath, [CHILD], { input: JSON.stringify({ texts, ...more }), encoding: 'utf8', timeout: LIMIT.childMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 })
  const lines = out.stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  assert.ok(out.status === 0 || out.signal !== null, 'the child ran: ' + out.stderr)
  return { lines, killed: out.signal !== null }
}

for (const [label, text] of Object.entries(SHAPES)) {
  test('R1a masking ' + label + ' (' + text.length + ' characters) takes less than ' + LIMIT.textMs + ' ms', () => {
    const { lines: [line], killed } = child([text])
    assert.equal(killed, false, 'it never ended')
    assert.ok(line.ms < LIMIT.textMs, line.ms + ' ms')
  })
}

test('R1b every text pattern the board declares takes less than ' + LIMIT.textMs + ' ms on each of those shapes', () => {
  const names = Object.keys(SHAPES)
  const { lines, killed } = child(Object.values(SHAPES), { patterns: true })
  assert.ok(lines.length > names.length, 'precondition: patterns were found')
  const last = lines.at(-1)
  assert.equal(killed, false, 'stuck after ' + last.what + ' on ' + names[last.index])
  assert.deepEqual(lines.filter((line) => line.ms >= LIMIT.textMs).map((line) => line.what + ' on ' + names[line.index] + ': ' + line.ms), [])
})

// -------------------------------------------------------------------------------------------------- R7

const V = 'hunter2fbtest'
/** [text, what must be gone]; every text also carries "kept" words around it. */
const SECRETS = Object.freeze([
  ['DB_PASSWORD=' + V], ['GITHUB_TOKEN=' + V], ['OPENAI_API_KEY=' + V], ['CLIENT_SECRET=' + V], ['export db_password="' + V + '"'],
  ['{"access_token":"' + V + '"}'], ['{"access_token": "' + V + '", "x": 1}'], ['refresh_token: ' + V], ['aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/' + V, 'wJalrXUtnFEMI'],
  ['private_key=' + V], ['x-api-key: ' + V], ['X-API-Key: ' + V], ['Cookie: session=' + V], ['Set-Cookie: a=' + V],
  ...['密码', '口令', '令牌', '密钥'].flatMap((word) => [[word + '：' + V], [word + ': ' + V], [word + '是 ' + V], [word + '是' + V], [word + '=' + V]]),
  ['password：' + V], ['mysql --password ' + V], ['mysql --password=' + V], ['--token ' + V], ['password="' + V + ' with spaces"', 'with spaces'], ['password: \'' + V + ' with spaces\'', 'with spaces'],
  ['-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANfbtest\nAbCdEf0123fbtest\n-----END PRIVATE KEY-----', 'MIIEvQIBADANfbtest'],
  ['-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANfbtest\nAbCdEf0123fbtest\n-----END PRIVATE KEY-----', 'AbCdEf0123fbtest'],
  ['-----BEGIN RSA PRIVATE KEY-----\nMIIEvQIBADANfbtest cut off', 'MIIEvQIBADANfbtest'],
  ['cwd:/Users/fbtest/x', '/Users/fbtest'], ['file:/Users/fbtest', '/Users/fbtest'], ['file:///Users/fbtest/x', 'Users/fbtest'], ['host:/Users/fbtest/x', '/Users/fbtest'],
  ['$HOME/fbtest', 'HOME/fbtest'], ['\${HOME}/fbtest/x', '/fbtest/x'], ['see /Users/fbtest/My Documents/a.txt', '/Users/fbtest'],
  // Round 6 (S8): short names, Chinese or "is" after an English word, the Token scheme.
  ['DB_PASS=' + V], ['MYSQL_PWD=' + V], ['Server=db;Uid=app;Pwd=' + V], ['token 是 ' + V], ['password 是 ' + V], ['API key 为 ' + V], ['token is ' + V],
  ['Authorization: Token 0123456789abcdef0123456789abcdef', '0123456789abcdef'],
  ...['GET', 'POST', '接口'].flatMap((word) => ['/Users/fbtest/a.txt', '/home/fbtest/a.txt', '/Volumes/fbtest/a', '/private/fbtest/a'].map((at) => [word + ' ' + at, at])),
  // An example only its own rule hides (review of f08cff6b0): URL credentials, a bare bearer token, "is", a token prefix, Windows paths.
  ['at https://fbuser:' + V + '@db.example.com/x'], ['sent Bearer ' + V], ['the password is ' + V], ['passphrase is ' + V],
  ['key sk-fbtest0123456789', 'fbtest0123456789'], ['key ghp_fbtest0123456789', 'fbtest0123456789'],
  ['in C:\\Users\\fbtest\\a.txt', 'Users\\fbtest'], ['on \\\\fbtest-server\\share\\a.txt', 'fbtest-server'],
  ['key QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpmYnRlc3Q now', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpmYnRlc3Q'],
])
const around = (text) => 'kept-before ' + text + '\nkept-after'

test('R7a each usual way to write a credential or a private path is masked, and the words around it stay', () => {
  const { lines } = child(SECRETS.map(([text]) => around(text)))
  const wrong = SECRETS.flatMap(([text, gone = V], i) => {
    const out = lines[i]?.out ?? ''
    return [...(out.includes(gone) ? ['left: ' + text + ' => ' + out] : []), ...(out.includes('kept-before') && (text.includes('cut off') || out.includes('kept-after')) ? [] : ['words lost: ' + text + ' => ' + out])]
  })
  assert.deepEqual(wrong, [])
})

test('R7b ordinary words, relative names, URLs and task ids stay exactly as written', () => {
  const plain = [
    'token budget used up', 'the password page is missing', 'secret santa task', 'and/or', 'src/a.js', 'see https://host/a', 'client/server', '前端/后端接口不一致',
    't_20000000-0000-4000-8000-000000000061', 'session-fishball-task-' + UUID, 'the token count is 12', 'needs a password reset', '密码页面打不开', '令牌桶算法', '3/4 done',
    'test_create_order_returns_conflict_when_stock_is_empty 一直失败', 'MAXIMUM_NUMBER_OF_CONCURRENT_WORK_SESSIONS_PER_TASK', 'shouldRejectTheOrderWhenTheCustomerHasNoValidAddress',
    '接口 /api/v1/orders 返回 500', 'GET /api/v1/orders fails', 'POST /v2/users/search', 'the password is required', 'a token is needed for that page',
    'taskboard_update {id, status: "blocked"}', 'npm run test:changed', 'amenities/taskboard/src/view.js:42', 'http://localhost:8080/health', 'the API key page',
  ]
  const { lines } = child(plain)
  assert.deepEqual(plain.map((_, i) => lines[i]?.out), plain)
})

// ----------------------------------------------------------------- B-R3 (review of f08cff6b0): Chinese reasons

test('BR3a a path and a credential value end at Chinese punctuation: what follows stays readable', () => {
  const after = '后端接口返回的字段和文档不一致'
  const marks = ['，', '。', '；', '：', '、', '！', '？', '（', '）', '「', '」', '『', '』', '《', '》', '“', '”', '‘', '’', '…']
  const rows = [
    ...marks.map((mark) => ['日志在 /Users/fbtest/a.log' + mark + after, '/Users/fbtest', after]),
    ...marks.map((mark) => ['在 ~/fbtest/a' + mark + after, '~/fbtest', after]),
    ...marks.filter((mark) => !'：“‘「『'.includes(mark)).map((mark) => ['password=' + V + mark + after, V, after]),
    ...['，', '。', '；'].map((mark) => ['密码：' + V + mark + after, V, after]),
    ['在 C:\\Users\\fbtest\\a.txt，' + after, 'Users\\fbtest', after], ['见 file:///Users/fbtest/a.txt，' + after, 'Users/fbtest', after],
    ['（/Users/fbtest/a.log）' + after, '/Users/fbtest', after], ['「/Users/fbtest/a.log」' + after, '/Users/fbtest', after],
    ['密码是' + V, V, ''], ['密码是 ' + V, V, ''], ['密码是：' + V, V, ''], ['密码是“' + V + '”', V, ''], ['口令为 ' + V + '，' + after, V, after],
    ['密码：我的密码123', '我的密码123', ''], ['password：' + V, V, ''], ['cookie: a=' + V + '；后文', V, '后文'], ['Cookie: a=' + V + '；' + after, V, after],
  ]
  const { lines } = child(rows.map(([text]) => '前文 ' + text))
  assert.deepEqual(rows.flatMap(([text, gone, kept], i) => {
    const out = lines[i]?.out ?? ''
    return [...(out.includes(gone) ? ['left: ' + text + ' => ' + out] : []), ...(out.includes('前文') && out.includes(kept) ? [] : ['lost: ' + text + ' => ' + out])]
  }), [])
})

test('BR3b Chinese sentences about passwords, tokens and keys that carry none stay exactly as written', () => {
  const plain = [
    '密码为空时登录报错，需要项目经理确认', '密码是否需要重置还没有定', '令牌是服务端签发的，前端拿不到', '密钥是由谁保管的没有写明', '令牌为一次性的，不能重试',
    '口令是用户自己设的', '密码为什么不能为空', '令牌桶算法是限流用的', '前端/后端接口不一致，无法继续；需要确认以哪个为准', '凭据是由运维发放的，我没有权限',
  ]
  const { lines } = child(plain)
  assert.deepEqual(plain.map((_, i) => lines[i]?.out), plain)
})
