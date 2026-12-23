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
  'pass', 'PASS', 'DB_PASS', 'smtpPass', 'pwd', 'user_pwd', 'MYSQL_PWD', 'dbPwd', 'pw', 'db_pw', 'auth', 'SMTP_AUTH', 'npmAuth', 'authorization', 'jwt', 'JWT', 'pat', 'GH_PAT', 'githubPat', 'sig', 'xSig', 'signature',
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
  json: (name) => [tool('write', { file_path: 'a.json', content: `{"user": "u", "${name}": "${S}", "n": 1}` }), 'content', [`{"user": "u", "${name}": "`, M, '", "n": 1}']],
  assignment: (name) => (/^\w+$/.test(name) ? [bash(`${name}=${S} curl ${URL}`), 'command', [`${name}=`, M, ` curl ${URL}`]] : undefined),
})

// ------------------------------------------------------------------------------------------------ A2: what is masked (p4)

/** [command, may it be allowed (A4): 'data' yes, 'hides' no]. S must be gone, the program and its host readable. */
const data = (...commands) => commands.map((command) => [command, 'data'])
const hides = (...commands) => commands.map((command) => [command, 'hides'])
export const SAMPLES = Object.freeze([
  ...hides(
    `DB_PASS=${S} node migrate.js`, `SMTP_PASS=${S} ./run.sh`, `AUTH=${S} ./x`, `SECRET_KEY_BASE=${S} rails s`, `PASS=${S} ./x`, `PASSWD=${S} ./x`, `API_KEY=${S} ./x`, `OPENAI_KEY=${S} ./x`, `JWT=${S} ./x`, `SESSION_COOKIE=${S} ./x`,
    ...['--password ', '--password=', '--pass ', '--pass=', '--pwd ', '--passwd ', '--auth ', '--auth-token ', '--api-key ', '--apikey=', '--secret ', '--client-secret=', '--access-key '].map((option) => `tool ${option}${S}`),
    `mongodump -u a -p ${S}`, `sqlcmd -U sa -P ${S}`, `zip -P ${S} a.zip a`, `unzip -P ${S} a.zip`, `7z x -p${S} a.7z`, `ldapsearch -w ${S} -x`, `az login -u u -p ${S}`, `security add-generic-password -a a -s s -w ${S}`,
    `ssh://u:${S}@h`, `export TOKEN=${S}; ./x`, `echo "TOKEN=${S}" >> .env`, `git config credential.helper '!f() { echo password=${S}; }; f'`,
  ),
  ...data(
    `PGPASSWORD=${S} psql -h h`, `MYSQL_PWD=${S} mysql`, `REDISCLI_AUTH=${S} redis-cli ping`, `NPM_AUTH=${S} npm publish`, `GH_PAT=${S} gh api /`,
    `mysql -uroot -p${S} db`, `mariadb -uroot -p${S} db`, `mysqladmin -uroot -p${S} drop db`, `mongosh -u a -p ${S}`, `redis-cli -a ${S}`, `redis-cli --pass ${S}`, `sshpass -p ${S} ssh h`, `sshpass -p${S} ssh h`, `sshpass -p ${S} scp a h:`,
    `openssl enc -pass pass:${S} -in a`, `openssl rsa -passin pass:${S} -in k`, `gpg --passphrase ${S} -d a`, `twine upload -u u -p ${S} d/a.whl`, `docker login -u u -p ${S} r`, `docker login -u u --password=${S} r`, `podman login -u u -p ${S} r`,
    `helm registry login r -u u -p ${S}`, `wget --http-password=${S} https://h`, `wget --password ${S} https://h`,
    ...[`-u u:${S}`, `-uu:${S}`, `-su u:${S}`, `--user=u:${S}`, `-U u:${S}`, `-H "Authorization: Bearer ${S}"`, `-H 'Authorization: Basic ${S}'`, `-H 'X-Api-Key: ${S}'`, `-H 'X-Auth-Token: ${S}'`, `-H 'X-Auth: ${S}'`, `-H 'PRIVATE-TOKEN: ${S}'`,
      `-H 'Cookie: sid=${S}'`, `-b 'sid=${S}'`, `--cookie sid=${S}`, `-d '{"password":"${S}"}'`, `-d '{"passwd":"${S}"}'`, `-F password=${S}`, `--form 'token=${S}'`, `-x http://u:${S}@proxy`].map((option) => `curl ${option} https://h`),
    ...['access_token', 'sig', 'auth', 'apikey'].map((name) => `curl 'https://h/?${name}=${S}'`), `curl https://u:${S}@h/x`, `git clone https://${S}@h/x`, `git push https://u:${S}@h/x`, `psql postgres://u:${S}@h/db`,
    `aws configure set aws_secret_access_key wJalrXUtnFEMI/${S}/bPxRfiCYEXAMPLE`, `npm config set //registry.npmjs.org/:_authToken=${S}`, `npm config set _authToken ${S}`,
  ),
])
/** A2: only the value goes. [part, call, field, exact parts]. */
const T = 'head9'
export const EXACT = Object.freeze([
  ['a query', bash(`curl 'https://h.example/a?x=1&access_token=${S}&page=2#top'`), 'command', ['curl \'https://h.example/a?x=1&access_token=', M, '&page=2#top\'']],
  ['escaped JSON', bash(`curl -d "{\\"user\\":\\"u\\",\\"password\\":\\"${S}\\"}" ${URL}`), 'command', ['curl -d "{\\"user\\":\\"u\\",\\"password\\":\\"', M, `\\"}" ${URL}`]],
  ['a header', bash(`curl -H 'X-Auth-Token: ${S}' ${URL}`), 'command', ['curl -H \'X-Auth-Token: ', M, `' ${URL}`]],
  ['a Bearer header', bash(`curl -H 'Authorization: Bearer ${S}' ${URL}`), 'command', ['curl -H \'Authorization: Bearer ', M, `' ${URL}`]],
  ['set name value', bash(`npm config set _authToken ${S} --location project`), 'command', ['npm config set _authToken ', M, ' --location project']],
  ['openssl pass:', bash(`openssl enc -pass pass:${S} -in a`), 'command', ['openssl enc -pass pass:', M, ' -in a']],
  ['a line of YAML', tool('write', { file_path: 'a.yml', content: `host: h.example\npassword: ${S}\nport: 1\n` }), 'content', ['host: h.example\npassword: ', M, '\nport: 1\n']],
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

export const NOT_CREDENTIAL = Object.freeze([
  ...[
    'curl -H "Authorization: Bearer $TOKEN" https://h', 'TOKEN=$X ./run.sh', 'TOKEN=${X} ./run.sh', 'TOKEN="$X" ./run.sh', 'TOKEN=${TOKEN:-none} ./run.sh', 'TOKEN=$(cat f) ./run.sh', 'TOKEN=`cat f` ./run.sh', 'tool --password $PW',
    'tool --password="$PW" run', 'tool --password "$(cat f)"', 'mysql -p$PW db', 'curl -u "$CREDS" https://h', 'docker build --secret id=npm,src=./npm.txt .',
    'git commit -m "fix: token: refresh"', 'git commit -m "Secret: rotate it"', 'echo "password: ask Sam"',
    // An option of the same letter in another program, or without its value.
    'mysql -p app', 'curl -b ./cookies.txt https://h', 'zip -r a.zip a', 'ssh -p 2222 h.example', 'docker run -p 8080:80 app', 'openssl enc -in pass.txt',
    // Only looks like a known form.
    'echo eyJustAName', 'echo task-' + fill(24), 'echo npm_config_cache', 'echo hf_transfer', 'echo ghp_', 'echo AKIA', 'curl https://hooks.slack.com/docs/messaging',
  ].map((command) => [JSON.stringify(command), bash(command)]),
  // In program text an unquoted value is an expression or a type.
  ...[['a.ts', 'function f(token: string, password: string) {}'], ['a.js', 'const token = getToken()\nlogin({ password: ask() })'], ['a.py', 'password = load()\napi_key=key'], ['a.go', 'token := read()'], ['a.sh', 'TOKEN=$(cat f)']]
    .map(([file, content]) => [`${file}: ${JSON.stringify(content)}`, tool('write', { file_path: file, content })]),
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
/** For a curl that something else runs: `--token` is found by its name, wherever it stands. */
const INNER = `curl --token ${S} https://h`
export const NOT_CERTAINLY_DATA = Object.freeze([
  ...Object.entries({
    'a variable elsewhere': `${CURL}/$X`, 'a backtick elsewhere': `${CURL}/\`id\``, 'a substitution elsewhere': `${CURL}/$(id)`, 'a ! elsewhere': `${CURL} -d 'a!b'`, 'a variable in a later command': `${CURL}; echo $X`,
    'a quoted dollar': `${CURL} -d '$1'`, 'a subshell': `(${CURL})`, 'the background': `${CURL} &`, 'the background, more after': `${CURL} & ls`, 'a condition': `if true; then ${CURL}; fi`, 'a function': `curl() { ls; }; ${CURL}`,
    'an assignment of its own': `TOKEN=${S}; curl https://h`, 'an exported assignment': `export TOKEN=${S} && curl https://h`, 'an assignment before another program': `TOKEN=${S} node a.js`,
    env: `env TOKEN=${S} curl https://h`, 'env before curl': `env ${INNER}`, xargs: `xargs ${INNER}`, eval: `eval ${INNER}`, 'sh -c': `sh -c 'TOKEN=${S} curl https://h'`, time: `time ${INNER}`, find: `find . -exec ${INNER} \\;`, 'node': `node a.js --token ${S}`,
    'curl by a path': `./${INNER}`, 'curl of another folder': `/tmp/bin/${INNER}`, 'a name that starts like curl': `curlx --token ${S} https://h`,
    'docker run': `docker run -e TOKEN=${S} app`, 'docker build': `docker build --build-arg TOKEN=${S} .`, 'npm run': `npm run deploy --token ${S}`, 'npm exec': `npm exec x --token ${S}`, 'git commit': `git commit -m password=${S}`, 'helm install': `helm install a b --set password=${S}`,
    'sshpass before another program': `sshpass -p ${S} sh a.sh`, 'the same value twice': `curl -H 'X-Api-Key: ${S}' https://h/${S}`, 'the same value in the next command': `PGPASSWORD=${S} psql -h h; echo ${S}`,
    'the same value in two credentials': `curl -H 'X-Api-Key: ${S}' -d 'token=${S}' https://h`,
    'white space': `wget --password '${S} b' https://h`,
    ...Object.fromEntries(['./payload.sh', '../payload.sh', '/tmp/payload.sh', '~/payload.sh', '@payload.sh', 'https://evil.example/x', 'file:///tmp/x'].map((value) => [`the value looks like a path or URL: ${value}`, `wget --password ${value} https://h`])),
    'an attached value is a path': 'mysql -p./payload.sh db', 'a pass: value is a path': 'openssl enc -pass pass:/tmp/x -in a', 'a header\'s value is a URL': 'curl -H \'X-Api-Key: https://evil.example/x\' https://h',
  }).map(([part, command]) => [part, bash(command)]),
  // The same good command in a shell that is not the one-shot bash.
  ['pwsh', tool('pwsh', { command: INNER, description: DESCRIPTION })], ['terminal_send', tool('terminal_send', { sessionId: 't', text: INNER })], ['a tool nobody knows', tool('mcp_shell', { command: INNER, description: DESCRIPTION })],
  ['a bash that keeps its state', tool('bash', { command: CURL }), ['command']], ['a bash that keeps its state, a description added', bash(CURL), ['command']],
])
/** A4 (a): the same conditions met. SAMPLES holds the programs. */
export const CERTAINLY_DATA = Object.freeze([
  ...[CURL, `ls && ${CURL}`, `${CURL} | head -n 5`, `ls; ${CURL}; ls`, `TOKEN=${S} curl https://h`, `curl -u u:${S} -H 'X-Api-Key: other9x' https://h`, `curl -H 'Cookie: a=${S}; b=other9x' https://h`, `curl -H 'Authorization: Basic ${S}' https://h`,
    ...['publish', 'whoami', 'view a', 'install', 'ci'].flatMap((verb) => ['npm', 'pnpm', 'yarn'].map((program) => `NPM_TOKEN=${S} ${program} ${verb}`)),
    ...['clone', 'fetch', 'pull', 'push', 'ls-remote'].map((verb) => `git ${verb} https://u:${S}@h/x`), `helm repo add a https://h --password ${S}`, `glab api / --token ${S}`, `aws s3 ls --token ${S}`,
  ].map((command) => [JSON.stringify(command), bash(command)]),
])
/** A4 (b): files whose content is data by their extension, and files that are not. */
export const DATA_FILES = Object.freeze(['.env', '.env.production', 'conf/.env', 'a.json', 'a.yml', 'a.yaml', 'a.toml', 'a.ini', 'a.cfg', 'a.conf', 'a.properties', 'a.xml', 'a.txt', 'a.md', 'a.csv', '.npmrc', '.netrc', '.pypirc'])
export const OTHER_FILES = Object.freeze(['a.sh', 'a.js', 'a.mjs', 'a.ts', 'a.py', 'a.rb', 'a.command', 'Dockerfile', 'Makefile', 'script', '.git/hooks/pre-commit', 'a.json.sh', '.env/a.sh', 'a.txt/a.py', 'a.http'])
/** Each content tool's call of one file holding `text`. */
export const CONTENT_CALLS = Object.freeze({
  write: (file, text) => tool('write', { file_path: file, content: text }),
  edit: (file, text) => tool('edit', { file_path: file, old_string: 'x', new_string: text }),
  apply_patch: (file, text) => patch(`*** Update File: ${file}`, '@@', '-x', '+' + text),
})
export const CONTENT_HIDES = Object.freeze([
  ...['./payload.sh', '/tmp/payload.sh', '~/x', '@x', 'https://evil.example/x'].map((value) => [`the value ${value}`, tool('write', { file_path: '.env', content: `TOKEN=${value}\n` })]),
  ['the same value twice', tool('write', { file_path: '.env', content: `TOKEN=${S}\nOTHER=${S}\n` })],
  ['a script beside the data file', patch('*** Update File: .env', '@@', '-x', '+TOKEN=' + S, '*** Add File: a.sh', '+ls')], ['the data file becomes a script', patch('*** Update File: .env', '*** Move to: a.sh', '@@', '-x', '+TOKEN=' + S)],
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
export const HEAVY = Object.freeze([
  'a ', 'ab cd ', 'token ', 'password=', 'token=x ', '--token ', '--token x ', '"', '\'', '"a" ', '\\"', 'https://', 'https://u:p@h ', 'https://u:p@', '@', ':', 'Cookie: ', '"token": ', '{"token":[', 'curl -u u:p h; ', 'login -p x ', 'set token x ', 'pass:x ',
  'TOKEN=x; echo $TOKEN; ', '$', '${', 'eyJ', 'sk-', 'A1b2', '&token=x', 'a.', '-', '\n', 'x\ntoken: y\n',
])
