/**
 * Rows of build-cases.mjs. The owner (question-32569257, 2026-12-24): tests, builds and local git commits are low risk,
 * only as one whole program in exactly one of these forms. Every expectation is that decision's; nothing here is run.
 */
import { bash, DECLARED, DESCRIPTION, DIR, HOST, L, MODE, tool } from './constants.mjs'

const RUNNERS = ['npm', 'pnpm', 'yarn', 'bun']
const SCRIPTS = ['test', 'build', 'lint', 'check', 'typecheck']
const forms = (heads, tails) => heads.flatMap((head) => tails.map((tail) => (head + ' ' + tail).trim()))

/** Each form, its optional parts absent and used. */
export const LOW_FORMS = Object.freeze([
  ...forms(RUNNERS, SCRIPTS), ...forms(RUNNERS.map((name) => name + ' run'), SCRIPTS),
  ...forms(['node --test'], ['', 'tests', 'tests/a.test.mjs ./tests/b.test.mjs', DIR.root + '/tests/a.test.mjs']),
  ...forms(['tsc'], ['', '--noEmit', '-p tsconfig.json', '--noEmit -p ./src/tsconfig.json']),
  ...forms(['pytest', 'python -m pytest', 'python3 -m pytest'], ['', '-q', '-v', '-x', '-q -x tests', 'tests/test_a.py', '\'a.py::t[1]\'', 'tests/a.py::T::t']),
  ...forms(['make'], ['', 'all', 'build', 'test', 'check', 'lint']), ...forms(['cargo build', 'cargo test', 'cargo check', 'cargo clippy'], ['', '--release']), ...forms(['go build', 'go test', 'go vet'], ['', './...']),
  ...forms(['git add'], ['.', './', 'src', 'a.txt', 'src/a.js ./b.js', DIR.root + '/a.txt']),
  ...forms(['git commit'], ['-m fix', '-m "fix the parser"', '--message fix', '-q -s -m fix', '-m one -m two']),
  // Words of a quoted message are no commands.
  'git commit -m "npm test && rm -rf build; git push"', 'git commit -m \'a > b | c # d\'',
])

/** One of each kind, for the rows that take one form and change what is around it. */
const SAMPLE = ['npm test', 'make build', 'cargo test', 'git add .', 'git commit -m fix']
const around = (...wraps) => wraps.flatMap((wrap) => SAMPLE.map((command) => wrap.replace('X', command)))
/** Never low. [part, commands]. */
export const NOT_LOW_FORMS = Object.freeze({
  'more than one program': around('X && ls', 'ls && X', 'X; ls', 'X || pwd', 'X\nls', 'X | tail -n 5', 'cd src && X', 'X && X', 'X; frobnicate'),
  'something beside it': around('X > out.txt', 'X >> out.txt', 'X 2>&1', 'X 2>/dev/null', 'X < a.txt', 'X &', 'X # note', '(X)', '{ X; }', '! X', 'if true; then X; fi'),
  'an expansion': around('X $(id)', 'X `id`', 'X $FILE', 'X "$FILE"', 'X *.js', 'X a?.js', 'X {a,b}', 'X ~'),
  'a prefix': around('CI=1 X', 'NODE_OPTIONS=--import=./x.mjs X', 'PATH=. X', 'env X', 'env CI=1 X', 'sudo X', 'time X', 'command X', 'exec X', 'nohup X', 'nice X', 'npx X', 'xargs X', 'sh -c "X"', 'eval X'),
  'a program by path or another name': ['./npm test', '/usr/bin/npm test', '../npm test', 'src/make build', '/usr/bin/git add .', '~/bin/cargo test', './node --test', 'NPM test', 'npm.sh test', 'gmake build', 'python2 -m pytest', 'py.test'],
  'a path that is more than a name': ['node --test', 'pytest', 'tsc -p', 'git add'].flatMap((head) => ['src/../a.js', 'a\\b.js', '{a}.js', 'a(b).js', 'a*.js', 'a?.js', '..'].map((path) => `${head} '${path}'`)),
  'npm and its like': [
    ...RUNNERS.flatMap((name) => ['test -- x', 'test x', 'test --', '--prefix ../x test', 'test --prefix ../x', 'test --script-shell=./x', '--script-shell ./x run test', 'run test --silent', 'run', 'run deploy', 'run build:publish', 'run test:unit', 'run prebuild', 'build test', 'publish'].map((tail) => name + ' ' + tail)),
    'npm', 'npm run-script test', 'npm exec test', 'npm -C ../x test', 'npm test --ignore-scripts=false', 'yarn workspace a test', 'pnpm -r test', 'pnpm --filter a test', 'bun --preload ./x.ts test', 'bun run ./test', 'npm run ../test',
  ],
  node: ['node --test --import ./x.mjs', 'node --import ./x.mjs --test', 'node -r ./x.js --test', 'node --test -r ./x.js', 'node --test --test-reporter=./x.mjs', 'node --test --watch', 'node --test=a', 'node tests/a.mjs', 'node', 'node --test ../a.mjs', 'node --test /tmp/a.mjs', 'node --test ~/a.mjs', 'node --test src/../../a.mjs', 'node --test a.mjs /tmp/b.mjs', 'node --test \'{../out,zz}.js\'', 'node --test \'[.][.]/out.js\''],
  tsc: ['tsc --build', 'tsc -b', 'tsc --noEmit --build', 'tsc --outDir ../out', 'tsc a.ts', 'tsc -p', 'tsc -p ../x', 'tsc -p /tmp/tsconfig.json', 'tsc --init', 'tsc @args.txt', 'tsc --watch'],
  pytest: ['pytest -p x', 'pytest -px', 'pytest -c x.ini', 'pytest @args.txt', 'pytest --rootdir=..', 'pytest --pdbcls=a:b', 'pytest -o a=b', 'pytest ../tests', 'pytest /tmp/tests', 'python -m pytest -p x', 'python -m unittest', 'python -c 1', 'python -i -m pytest', 'python3 tests/a.py', 'python -m pytest.x', 'pytest -q @args.txt', 'pytest \'../out.py::/../proj/x\'', 'pytest a.py::../x'],
  make: ['make -f x.mk', 'make -fx.mk build', 'make -C .. build', 'make -C src', 'make CC=./x build', 'make build CC=./x', 'make deploy', 'make install', 'make clean', 'make build deploy', 'make -j4 build', 'make --eval=x', 'make -I .. build', 'make --file=x.mk', 'make ../build'],
  cargo: ['cargo --config x test', 'cargo test --config x', 'cargo run', 'cargo install a', 'cargo test -- --nocapture', 'cargo +nightly test', 'cargo test --manifest-path ../Cargo.toml', 'cargo build --target-dir ..', 'cargo', 'cargo test a', 'cargo fix', 'cargo -C .. test'],
  go: ['go test -exec ./x ./...', 'go test -exec=./x', 'go build -o ../x', 'go build -toolexec ./x ./...', 'go vet -vettool=./x ./...', 'go run .', 'go generate ./...', 'go install ./...', 'go test ../...', 'go test /tmp/x', 'go -C .. test', 'go', 'go test -c', 'go build -ldflags=-X ./...'],
  'git add': [
    // From a subfolder these reach the whole repository.
    'git add -A', 'git add --all', 'git add -u', 'git add --update', 'git add -A .', 'git add . -A', 'git add -u src', 'git add -- .',
    'git add', 'git add ..', 'git add ../a.txt', 'git add /etc/passwd', 'git add ~/a.txt', 'git add a.txt ../b.txt', // git reads a pattern in quotes itself: this one would stage .env.
    'git add \'.en?\'', 'git add ".[e]nv"', 'git add \'*.txt\'', 'git add \\*', 'git add \'conf/*\'', 'git add :/', 'git add \':(top)a\'', 'git add \':!a\'', 'git add -A ../x', 'git add -f a.txt', 'git add --force a.txt', 'git add -i', 'git add -p', 'git add --pathspec-from-file=a', 'git add --chmod=+x a.sh', 'git add -Af', 'git -c a.b=c add -A', 'git -C .. add -A', 'git --git-dir=x add -A', 'git --work-tree=.. add -A',
  ],
  'git commit': [
    'git commit', 'git commit -m', 'git commit -a', 'git commit -am fix', 'git commit -a -m fix', 'git commit -qam fix', 'git commit -a -q -s -m fix', 'git commit --all -m fix', 'git commit --amend -m fix', 'git commit -m fix --amend', 'git commit -m fix --no-verify', 'git commit -n -m fix', 'git commit -nm fix', 'git commit -m fix -n', 'git commit -anm fix', 'git commit -F a.txt', 'git commit --file=a.txt', 'git commit -m fix --author="A <a@h>"',
    'git commit -m fix a.txt', 'git commit -m fix -- a.txt', 'git commit -C HEAD', 'git commit --fixup HEAD', 'git commit -S -m fix', 'git commit -m fix --date=now', 'git commit -t a.txt -m fix', 'git commit --template=a.txt -m fix', 'git commit -e -m fix', 'git commit --allow-empty -m fix',
    'git -c core.hooksPath=x commit -m fix', 'git -c user.name=a commit -m fix', 'git -C .. commit -m fix', 'git --exec-path=. commit -m fix', 'git commit-tree -m fix HEAD', 'git -p commit -m fix',
  ],
  'other git': ['push', 'push origin main', 'reset --hard', 'reset a.txt', 'checkout main', 'checkout -- a.txt', 'rebase main', 'config user.name a', 'stash', 'tag v1', 'clean -fd', 'pull', 'merge main', 'rm a.txt', 'restore a.txt', 'switch main', 'cherry-pick a', 'revert a', 'add-x -A'].map((tail) => 'git ' + tail),
})

/** The same good forms, somewhere they are not low. [part, call of a command, more input]. */
export const NOT_LOW_PLACES = Object.freeze([
  ['a full-access session', bash, { mode: MODE.full }], ['a mode nobody told', bash, { mode: undefined }], ['a mode DSH does not have', bash, { mode: 'unrestricted' }], ['a directory nobody told', bash, { root: undefined }], ['another machine', bash, { root: undefined, host: HOST }],
  ['asking for full access', (command) => bash(command, { sandbox_permissions: MODE.full, justification: 'fixture' })], ['DSH\'s own reason names full access', bash, { reason: 'escalate sandbox to danger-full-access: x' }],
  ['a directory outside', (command) => bash(command, { workdir: DIR.outside })], ['the parent directory', (command) => bash(command, { workdir: '..' })], ['a sibling that starts like the root', (command) => bash(command, { workdir: DIR.sibling })],
  ['no description', (command) => tool('bash', { command })], ['a shell that keeps its state', bash, { takes: ['command'] }], ['in the background', (command) => bash(command, { run_in_background: true })],
  ['an argument it does not declare', (command) => bash(command, { note: 'x' })], ['a host it declares', (command) => bash(command, { host: 'buildbox' }), { takes: [...DECLARED.bash, 'host'] }],
  ['pwsh', (command) => tool('pwsh', { command, description: DESCRIPTION })], ['terminal_send', (command) => tool('terminal_send', { sessionId: 't', text: command })],
])
export const PLACED = Object.freeze(SAMPLE)
/** Low places: the same as for the read-only programs. */
export const LOW_PLACES = Object.freeze([
  ['read-only mode', bash, { mode: MODE.readOnly }], ['a folder inside', (command) => bash(command, { workdir: 'src' })], ['a time limit', (command) => bash(command, { timeoutMs: 600000 })], ['its own arguments given', bash, { takes: DECLARED.bash }],
])
/** A path is judged from the call's own directory. */
export const FROM_FOLDER = Object.freeze(['git add ../../a.txt', 'node --test ../../a.mjs', 'pytest ../../tests', 'tsc -p ../../x'])
/** High: a file that holds a secret goes into git, or what the other rules already name. [command, label]. */
export const HIGH_FORMS = Object.freeze([
  ...['.env', './.env', 'src/../.env', DIR.root + '/.env', 'src/a.js .env', 'config/.env', '.npmrc', 'certs/server.pem', 'keys/id_rsa', '".env"'].map((file) => ['git add ' + file, L.credential]),
  ['git push', L.publish], ['git reset --hard', L.overwrite], ['git clean -fd', L.delete], ['npm publish', L.publish], ['sudo npm test', L.system], ['npm test && rm -rf build', L.recursive], ['npm test > out.txt', L.overwrite],
])
