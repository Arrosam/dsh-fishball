/**
 * Vocabulary and rows for the R-FIX-REDACT redactor cases (cases.md). Every expected output comes
 * from the task's requirements (relayed 2026-11-18: credential names and their components, the
 * separator, the value-form decision table, standalone Bearer, opaque runs of 32+, merged overlaps,
 * idempotence), never from the implementation under test.
 */

/** The one mask text the requirements name. */
export const MASK = '[redacted]'
/** The opaque-run threshold (rule 5): 31 stays, 32 and 33 are masked. */
export const OPAQUE = Object.freeze({ below: 31, at: 32, above: 33 })

const RUN_SOURCE = 'A1b2C3d4'.repeat(8)
/** An opaque run of `length` (≤ 64) characters from rule 5's class, with no sensitive word in it. */
export const run = (length) => RUN_SOURCE.slice(0, length)
/** A 72-character base64 credential holding `/`, `+` and `=` (rule 3c's example). */
const BASE64_72 = 'dXNlcjpwYXNz/+Ab'.repeat(5).slice(0, 70) + '=='
const SECRET = 's3cr3tValue9'

/** One row: `input` → `expected`; every `secrets` substring must be absent from the output. */
const row = (id, part, title, input, expected, secrets = []) => Object.freeze({ id, part, title, input, expected, secrets: Object.freeze(secrets) })
/** A row whose text matches no rule and so comes back unchanged. */
const same = (id, part, title, input) => row(id, part, title, input, input)

/** Rule 1: names with a sensitive component (camelCase, acronym and separator splits, plurals). */
const SENSITIVE_NAMES = Object.freeze([
  'apiKey', 'API_KEY', 'client_secret', 'DSHAgentToken', 'APIKeys', 'Passwords', 'x-api-key',
  'config.apiKey', 'keyId', 'tokens', 'secrets', 'credential', 'credentials',
])
/** A sensitive substring is not a word; APIKEY is one component (known limitation). */
const PLAIN_NAMES = Object.freeze(['monkey', 'keyboardLayout', 'passwordless', 'APIKEY'])
/** Rule 3d: the characters that end an unquoted value (whitespace, quotes, `,`, `;`, `&`). */
const VALUE_TERMINATORS = Object.freeze({ space: ' ', tab: '\t', newline: '\n', 'double quote': '"', 'single quote': "'", comma: ',', semicolon: ';' })

/**
 * Performance rows (the second review, 2026-11-18): about 64 KiB that a careless scan would read
 * quadratically (a quote that looks for its closer, nested brackets) redacts within `budgetMs`
 * ("well under one second"). Each is one unbalanced container, so all of it is masked.
 */
const KIB_64 = 65536
/**
 * The third review's F1: 6000 separate containers (about 66 KiB) on one line, each holding an
 * escaped quote. The escape keeps the quote from opening a string, so each `]` closes its container.
 */
const MANY = 6000
const manyContainers = (escapedQuote) => row('RED-PERF-01', `many containers, ${escapedQuote}`, `${MANY} containers each holding ${escapedQuote}: every value masked`,
  `token=[${escapedQuote}] `.repeat(MANY), `token=${MASK} `.repeat(MANY), [`[${escapedQuote}]`])
export const PERF = Object.freeze({
  budgetMs: 1000,
  rows: Object.freeze([
    row('RED-PERF-01', 'escaped quotes', "the review's input: a lone ' then 32768 \\' on one line", "token=[ '" + "\\'".repeat(KIB_64 / 2), `token=${MASK}`, ["\\'\\'"]),
    row('RED-PERF-01', 'lone quote per line', '32768 lines each holding a lone quote', 'token=[\n' + "'\n".repeat(KIB_64 / 2), `token=${MASK}`, ["'\n'"]),
    row('RED-PERF-01', 'deep nesting', '65536 open brackets', 'token=' + '['.repeat(KIB_64), `token=${MASK}`, ['[[']),
    ...["\\'", '\\`', '\\"'].map(manyContainers),
    row('RED-PERF-01', 'escaped mode', 'an escaped container holding 32768 lone \\"', String.raw`{\"token\":[` + '\\"'.repeat(KIB_64 / 2), String.raw`{\"token\":` + MASK, ['\\"\\"']),
  ]),
})

export const REDACT_ROWS = Object.freeze([
  // ---------------------------------------------------------------- RED-EP-01/02: credential names
  ...SENSITIVE_NAMES.map((name) => row('RED-EP-01', name, `sensitive name ${name}`, `${name}=${SECRET}`, `${name}=${MASK}`, [SECRET])),
  ...PLAIN_NAMES.map((name) => same('RED-EP-02', name, `not a sensitive name: ${name}`, `${name}=plainValue`)),
  row('RED-EP-03', 'double-quoted name with a space', 'a quoted name splits at spaces', '"api key" = "v1 v2"', `"api key" = "${MASK}"`, ['v1 v2']),
  row('RED-EP-03', 'single-quoted name', 'a single-quoted name', "'client_secret': 'cs-1'", `'client_secret': '${MASK}'`, ['cs-1']),
  same('RED-EP-03', 'sensitive word only in the value', 'the name decides, not the value', '"name": "token"'),

  // ---------------------------------------------------------------- RED-BVA-01: the separator
  row('RED-BVA-01', 'two spaces both sides', 'several spaces on either side', 'password  =  hunter2', `password  =  ${MASK}`, ['hunter2']),
  row('RED-BVA-01', 'tabs both sides', 'tabs on either side of `:`', 'password\t:\thunter2', `password\t:\t${MASK}`, ['hunter2']),
  same('RED-BVA-01', 'no separator', 'no `:` or `=`: nothing masked', 'password hunter2'),
  same('RED-BVA-01', 'newline before separator', 'a newline is not allowed before the separator', 'password\n=hunter2'),
  same('RED-BVA-01', 'newline after separator', 'a newline after the separator: no value', 'password=\nhunter2'),
  same('RED-BVA-01', 'separator at end of text', 'a separator followed by nothing', 'password='),
  // `=>` separates only after a quoted name (util.inspect prints Map entries as `'key' => value`); after a
  // bare name it is an arrow function in a crash's printed source line (the second review, 2026-11-18).
  row('RED-BVA-01', 'arrow, Map of two', 'only the sensitive entry is masked', "Map(2) { 'password' => 'hunter2', 'user' => 'bob' }", `Map(2) { 'password' => '${MASK}', 'user' => 'bob' }`, ['hunter2']),
  row('RED-BVA-01', 'arrow, Map container', '`=>` before a container value', "Map(1) { 'secrets' => [ 'a1', 'b2' ] }", `Map(1) { 'secrets' => ${MASK} }`, ["'a1'", "'b2'"]),
  row('RED-BVA-01', 'arrow, double-quoted name', '`=>` after a "…" name', '{ "api_key" => abc123 }', `{ "api_key" => ${MASK} }`, ['abc123']),
  row('RED-BVA-01', 'arrow, escaped name', '`=>` after a \\"…\\" name', String.raw`{\"token\" => \"abc\"}`, String.raw`{\"token\" => \"` + MASK + String.raw`\"}`, ['abc']),
  same('RED-BVA-01', 'arrow, crash source line', 'a printed source line with an arrow function stays',
    'file.js:10\n  keys.forEach(token => {\n  ^\nReferenceError: x\n    at file.js:10:5'),

  // ---------------------------------------------------------------- RED-DT-01: value form a, quoted strings
  row('RED-DT-01', 'a punctuation', 'quoted value with , ; &', 'password="a,b;c&d"', `password="${MASK}"`, ['a,b;c&d', 'c&d']),
  row('RED-DT-01', 'a escaped quote', 'an escaped quote does not end the value', 'password="quote\\"tail"', `password="${MASK}"`, ['quote', 'tail']),
  row('RED-DT-01', 'a single-quoted escaped quote', "an escaped ' does not end a single-quoted value", "password='it\\'s secret'", `password='${MASK}'`, ['s secret']),
  row('RED-DT-01', 'a one character', 'BVA: one-character quoted value', 'password="x"', `password="${MASK}"`, ['"x"']),
  same('RED-DT-01', 'a empty double', 'BVA: empty quoted value stays', 'password=""'),
  row('RED-DT-01', 'a escaped JSON, escaped-escaped quote', 'an escaped-escaped quote does not end an escaped value', '{\\"apiKey\\":\\"left\\\\\\"right\\"}', `{\\"apiKey\\":\\"${MASK}\\"}`, ['left', 'right']),
  row('RED-DT-01', 'a escaped JSON in a log line', 'only the value is masked; other members stay', 'log: "{\\"password\\":\\"p w\\",\\"user\\":\\"sam\\"}"', `log: "{\\"password\\":\\"${MASK}\\",\\"user\\":\\"sam\\"}"`, ['p w']),
  row('RED-DT-01', 'a unterminated, then a line', 'unterminated: masked to end of line, later lines kept', 'password="abc def\nnext line', `password="${MASK}\nnext line`, ['abc def']),
  row('RED-DT-01', 'a unterminated at end of text', 'unterminated at the end of the text', 'password="abc def', `password="${MASK}`, ['abc def']),
  row('RED-DT-01', 'a backtick', 'a backtick-quoted value keeps its backticks', "{ token: `it's \"hunter2 x\"` }", "{ token: `" + MASK + "` }", ['hunter2', "it's"]),
  same('RED-DT-01', 'a empty backtick', 'BVA: an empty backtick value stays', 'password=``'),
  row('RED-DT-01', 'a quoted Authorization', 'a quoted Authorization value follows rule a', '{"Authorization":"Basic dXNl"}', `{"Authorization":"${MASK}"}`, ['dXNl', 'Basic']),

  // ---------------------------------------------------------------- RED-DT-01: value form b, containers
  row('RED-DT-01', 'b nested, brackets in strings', 'brackets inside quoted strings do not count', 'secrets={"a":[1,{"b":"]}"}],"c":"[x"}, tail', `secrets=${MASK}, tail`, ['"b"', '"c":"[x"']),
  row('RED-DT-01', 'b escaped quote in a string', 'an escaped quote inside a container string does not end it', 'keys=["a\\"]", "b"] end', `keys=${MASK} end`, ['"b"']),
  row('RED-DT-01', 'b unbalanced', 'an unbalanced container is masked to the end of the text', 'tokens=[1, 2\nnext line\nmore', `tokens=${MASK}`, ['next line', 'more']),
  // Inside a container a ', " or ` opens a string only when an unescaped closing quote follows on the same
  // line (escapes honoured); a quote with no closer on its line is an ordinary character (the second review).
  row('RED-DT-01', 'b escaped single quote', "an escaped ' inside a '…' string does not end it", "keys=['a\\']', 'b2'] end", `keys=${MASK} end`, ["'b2'"]),
  row('RED-DT-01', 'b lone quote, ] on its line', "a ' with no closer on its line is ordinary, so the ] after it closes", "tokens=['abc]\n] tail", `tokens=${MASK}\n] tail`, ['abc']),
  row('RED-DT-01', 'b apostrophe in an inspected error', "util.inspect's [Error: …] with an apostrophe", "sync failed { credentials: [Error: can't reach vault], retry: 3 }\n    at sync (a.js)",
    `sync failed { credentials: ${MASK}, retry: 3 }\n    at sync (a.js)`, ["can't", 'vault']),
  // A backtick is a quote everywhere a quote is (util.inspect uses it for a string holding both ' and ").
  row('RED-DT-01', 'b backtick string in an array', 'a ] inside a backtick string does not count',
    "{ secret: [ `it's \"x\"`, '] tail', 'hunter2' ] }\nnext", `{ secret: ${MASK} }\nnext`, ['hunter2', "it's", "'] tail'"]),
  // F2 (the third review): a string that runs to the END of the text still opens (the F4 cut's head
  // ends that way); one that ends at a line with more text after it is still ordinary (R1').
  row('RED-DT-01', 'b string to the end of the text', 'a " string running to the end of the text opens: the container masks to the end',
    '{"tokens":["ab]cdef ', `{"tokens":${MASK}`, ['ab]', 'cdef']),
  row('RED-DT-01', "b ' string to the end of the text", "the same with a ' string", "tokens=['ab]cdef", `tokens=${MASK}`, ['ab]', 'cdef']),
  row('RED-DT-01', 'b backtick string to the end of the text', 'the same with a backtick string', 'tokens=[`ab]cdef', `tokens=${MASK}`, ['ab]', 'cdef']),
  row('RED-DT-01', 'b string to a line end, more text', 'a " that ends at its line with more text after it is ordinary: the ] closes',
    '{"tokens":["ab]cdef\nmore', `{"tokens":${MASK}cdef\nmore`, ['ab]']),
  row('RED-DT-01', 'b lone backtick', 'a backtick with no closer on its line is ordinary', 'keys=[`abc]\n] tail', `keys=${MASK}\n] tail`, ['abc']),
  // An escaped key (\"name\") reads its container in escaped mode: strings are \"…\", and a raw " (the end of the enclosing string) ends it.
  row('RED-DT-01', 'b escaped container, escaped-escaped quote', 'an inner \\\\\\" does not end an escaped string, so its ] does not count',
    String.raw`{\"api_key\":[\"a\\\"]b\"],\"x\":1}`, String.raw`{\"api_key\":` + MASK + String.raw`,\"x\":1}`, [String.raw`a\\`, ']b']),
  row('RED-DT-01', 'b escaped container ended by a raw quote', 'a raw " ends the enclosing string and the container',
    String.raw`msg "{\"tokens\":[1,2" tail`, String.raw`msg "{\"tokens\":` + MASK + '" tail', ['1,2']),
  // An escaped string not closed by \\" ends at the raw " (which also ends the container) or at its line end, where counting resumes.
  row('RED-DT-01', 'b escaped string ended by a raw quote', 'an unclosed escaped string and its container end at the raw "',
    String.raw`msg="{\"token\":[\"abc" rest` + '\nline2 visible', String.raw`msg="{\"token\":` + MASK + '" rest\nline2 visible', ['abc']),
  row('RED-DT-01', 'b escaped string ended by its line', 'an unclosed escaped string ends at its line; counting resumes on the next',
    String.raw`m="{\"token\":[\"abc` + '\n' + String.raw`[\"x\"],\"leak3\"]}"`, String.raw`m="{\"token\":` + MASK + '}"', ['abc', 'leak3']),
  row('RED-DT-01', 'b escaped container, unbalanced', 'with no raw quote an unbalanced escaped container runs to the end of the text',
    String.raw`{\"tokens\":[1,2` + '\nnext line', String.raw`{\"tokens\":` + MASK, ['1,2', 'next line']),

  // ---------------------------------------------------------------- RED-DT-01: value form c, Authorization names
  row('RED-DT-01', 'c Basic 72-char base64', 'a long base64 credential with / + =', 'Authorization: Basic ' + BASE64_72, `Authorization: ${MASK}`, [BASE64_72.slice(0, 16), BASE64_72.slice(-16)]),
  row('RED-DT-01', 'c Digest', 'an unknown-to-bearer scheme with punctuation', 'proxy-authorization: Digest a=b, c="d"', `proxy-authorization: ${MASK}`, ['Digest', 'a=b', 'c="d"']),
  row('RED-DT-01', 'c Bearer, next line kept', 'following lines are kept', 'Authorization: Bearer abc.def-ghi\nnext: ok', `Authorization: ${MASK}\nnext: ok`, ['abc.def-ghi', 'Bearer']),
  row('RED-DT-01', 'c AUTHORIZATION', 'an uppercase authorization name masks an arbitrary scheme to the end of the line', 'AUTHORIZATION: Negotiate tok3n, realm="r"\nHost: h', `AUTHORIZATION: ${MASK}\nHost: h`, ['Negotiate', 'tok3n', 'realm']),

  // ---------------------------------------------------------------- RED-DT-01: value form d, other names unquoted
  row('RED-DT-01', 'd query string', '`&` ends the value; the rest of the URL stays', 'https://h/p?access_token=abc.def&x=1', `https://h/p?access_token=${MASK}&x=1`, ['abc.def']),
  row('RED-DT-01', 'd punctuation', 'whatever punctuation the run holds', 'password=p@ss/w.rd:x!', `password=${MASK}`, ['p@ss', 'w.rd']),
  row('RED-DT-01', 'd one character', 'BVA: a one-character value', 'token=a', `token=${MASK}`),
  ...Object.entries(VALUE_TERMINATORS).map(([label, end]) => row('RED-DT-01', `d ended by ${label}`, `${label} ends the value and stays`, `token=abc123${end}rest`, `token=${MASK}${end}rest`, ['abc123'])),
  row('RED-DT-01', 'd BASIC, one run only', 'only the one run after the scheme joins it', 'token: BASIC abc def', `token: ${MASK} def`, ['BASIC', 'abc']),
  row('RED-DT-01', 'd tabs around the scheme', 'tabs between scheme and run', 'token=\tBearer\tabc', `token=\t${MASK}`, ['Bearer', 'abc']),
  row('RED-DT-01', 'd Bearer alone', 'BVA: the scheme word is the whole run', 'token: Bearer', `token: ${MASK}`, ['Bearer']),

  // ---------------------------------------------------------------- RED-EP-04: standalone Bearer
  row('RED-EP-04', 'in prose', 'the scheme stays, the credential is masked', 'got Bearer abc.def/ghi ok', `got Bearer ${MASK} ok`, ['abc.def/ghi', 'ghi']),
  row('RED-EP-04', 'upper case', 'any case, kept as written', 'BEARER xyz', `BEARER ${MASK}`, ['xyz']),
  row('RED-EP-04', 'ended by a comma', '`,` ends the credential', 'Bearer abc,next', `Bearer ${MASK},next`, ['abc']),
  row('RED-EP-04', 'in quotes', 'a quote ends the credential', '"Bearer abc"', `"Bearer ${MASK}"`, ['abc']),
  same('RED-EP-04', 'no credential', 'BVA: Bearer with nothing after it', 'Bearer'),
  same('RED-EP-04', 'standalone Basic', 'Basic without a credential name is not masked', 'Basic plan required'),
  row('RED-EP-04', 'tab before the credential', 'a tab separates scheme and credential', 'Bearer\tabc', `Bearer\t${MASK}`, ['abc']),
  same('RED-EP-04', 'newline before the credential', 'a newline is not a scheme gap', 'bearer\n\nnext: line'),

  // ---------------------------------------------------------------- RED-BVA-02: opaque runs
  same('RED-BVA-02', OPAQUE.below, '31 characters stay', run(OPAQUE.below)),
  row('RED-BVA-02', OPAQUE.at, '32 characters are masked', run(OPAQUE.at), MASK, [run(OPAQUE.at)]),
  row('RED-BVA-02', OPAQUE.above, '33 characters are masked', run(OPAQUE.above), MASK, [run(OPAQUE.above)]),
  row('RED-BVA-02', 'class characters _+=-, 32', 'the run class includes _ + = -', 'a_b+c=d-'.repeat(4), MASK, ['a_b+c=d-']),
  same('RED-BVA-02', 'class characters _+=-, 31', '31 class characters stay', 'a_b+c=d-'.repeat(4).slice(0, OPAQUE.below)),
  row('RED-BVA-02', 'a path segment', 'only the long segment of a path', '/srv/' + run(40) + '/index.js', `/srv/${MASK}/index.js`, [run(OPAQUE.at)]),
  same('RED-BVA-02', 'split by a dot', '`.` splits runs', run(20) + '.' + run(20)),
  same('RED-BVA-02', 'split by a slash', '`/` splits runs', run(OPAQUE.below) + '/' + run(OPAQUE.below)),

  // ---------------------------------------------------------------- RED-EP-05: overlapping and touching regions merge
  // `=` is in rule 5's class, so `token=<run>` is itself one opaque run covering the name too.
  row('RED-EP-05', 'value that is an opaque run', 'name, separator and value are one run: one mask', 'token=' + run(40), MASK, [run(OPAQUE.at), 'token']),
  row('RED-EP-05', 'container touching a run', 'touching regions become one mask', 'passwords:[1]' + run(OPAQUE.at), `passwords:${MASK}`, [run(OPAQUE.at)]),
  row('RED-EP-05', 'quoted run', 'one mask between the kept quotes', 'password="' + run(40) + '"', `password="${MASK}"`, [run(OPAQUE.at)]),

  // ---------------------------------------------------------------- RED-EP-06: several credentials, unrelated text
  row('RED-EP-06', 'several on one line', 'all masked, the rest kept', 'user=sam password=hunter2 api_key=abc123 path=/tmp/x',
    `user=sam password=${MASK} api_key=${MASK} path=/tmp/x`, ['hunter2', 'abc123']),
  row('RED-EP-06', 'several lines', 'all masked, other lines kept', 'start\nAuthorization: Basic abc\ntoken=xyz\nend', `start\nAuthorization: ${MASK}\ntoken=${MASK}\nend`, ['Basic abc', 'xyz']),
  same('RED-EP-06', 'stack trace', 'a stack trace stays', 'Error: boom\n    at main (/srv/app/index.js:10:5)\n    at node:internal/main:1:1'),
  same('RED-EP-06', 'non-ASCII text', 'non-ASCII text stays', 'café ☕ naïve'),
  same('RED-EP-06', 'empty', 'BVA: the empty string', ''),
])

/**
 * R-FIX-INSTANCE F03 (relayed 2026-11-18): `redactContinued(text, carry = null) → {text, carry}`.
 * For whole-line pieces p1..pn of a text, the outputs (threading `carry`) concatenate to
 * redact(p1+…+pn); with carry null the text output equals redact(text); `carry` is null when no
 * sensitive container is open at the piece's end; a piece wholly inside an open container outputs ''.
 * Each text's `expected` is what R3b (whole containers, nested, multi-line, unbalanced to the end)
 * and R3d give for the whole text; `secrets` must be absent from every piece's output.
 */
const continued = (id, title, text, expected, secrets, openAtEnd = false) => Object.freeze({ id: 'RFI-F03-' + id, title, text, expected, secrets: Object.freeze(secrets), openAtEnd })
export const CONTINUED = Object.freeze({
  /** The finding's probe, piece by piece, and the piece wholly inside the container (its output is ''). */
  probe: Object.freeze({ pieces: Object.freeze(['credentials: {\n', "  provider: 'small-secret',\n", '}\n']), expected: `credentials: ${MASK}\n`, inside: 1, secret: 'small-secret' }),
  texts: Object.freeze([
    continued('probe', 'the probe: a three-line object', "credentials: {\n  provider: 'small-secret',\n}\n", `credentials: ${MASK}\n`, ['small-secret', 'provider']),
    continued('nested', 'depth 2+: an array holding an array and an object; later lines redacted normally',
      'token = [\n  [\n    "a1",\n  ],\n  { secret: "b2" }\n]\napi_key=abc\nafter line\n', `token = ${MASK}\napi_key=${MASK}\nafter line\n`, ['"a1"', 'b2', 'abc']),
    continued('inspect', "util.inspect style: a nested object with a '…' string holding }",
      "{ credentials: {\n    user: 'bob',\n    pass: 'x}y-secret'\n  },\n  n: 1 }\nnext\n", `{ credentials: ${MASK},\n  n: 1 }\nnext\n`, ['bob', 'x}y', 'y-secret']),
    continued('json', 'a pretty-printed JSON member with a quoted key',
      '{\n  "credentials": {\n    "user": "u1",\n    "pass": "p1"\n  },\n  "name": "n"\n}\n', `{\n  "credentials": ${MASK},\n  "name": "n"\n}\n`, ['u1', 'p1']),
    continued('two', 'two containers one after the other, plain lines between',
      "secrets={\n  a: 1\n}\nok\n'token': [\n  'x',\n]\ndone\n", `secrets=${MASK}\nok\n'token': ${MASK}\ndone\n`, ['a: 1', "'x'"]),
    continued('unbalanced', 'a container still open at the end masks every following line', 'tokens=[1, 2\nnext line\nmore\n', `tokens=${MASK}`, ['1, 2', 'next line', 'more'], true),
  ]),
  /** Plain multi-line text: no container, so carry stays null throughout. */
  plain: 'line one\npassword=hunter2\nline three\n',
  newline: '\n',
})
