/**
 * The connector's own judgement of a permission request and its safe description (APPROVAL-CARD; mcp-schema ASSESSMENT):
 * what the call does, how risky it is, and its arguments with credentials masked. Made from the call DSH holds, never from
 * what a session says about it, and the one place risk is told: grants, the settlement's record and the managing agent's
 * card all read this. Pure; it never throws.
 *
 * It is no shell interpreter. It recognises what it can split with certainty, and only a call understood in full, or one of
 * the owner's everyday commands (ASSESS.everyday), is low: anything else is unknown, which counts as high. A missed danger therefore costs a highlight, never an approval. A known
 * limit: a name is judged as written, so a symlink, or a program an earlier command replaced, is not seen through.
 */
import path from 'node:path'
import { ARGUMENTS_STATUS, ASSESSMENT } from '../../mcp-schema/index.js'
import { GRANT } from './constants.js'

const { risk: RISK, label: LABEL, mark: MARK, blocked: BLOCKED } = ASSESSMENT

/**
 * The calls in which a masked value is certainly a credential, each as one whole pattern over the program's arguments: M is a
 * mask; white space inside a word is written as another character, so a space always parts two words. What a pattern does not know (another option, an option in an option's place, a mask
 * anywhere else) blocks the call, so a missing case costs an approval, never hides a target.
 */
const M = '\u0001'
const shape = (...parts) => new RegExp('^' + parts.join('').replaceAll('M', M) + '$')
const FLAGS = '-[sSfLkigIGN]*'
const CURL = shape('(?:(?:', [
  FLAGS + '[sSfLkigIGN]', '--(?:silent|show-error|fail|fail-with-body|location|insecure|include|head|get|compressed|http1\\.1|http2)',
  '(?:' + FLAGS + '[XoAemTx] ?|--(?:request|output|user-agent|referer|max-time|connect-timeout|retry|upload-file|proxy|cacert)[ =])[^M #]+',
  // Not with what it would print of the masked address.
  '(?:' + FLAGS + 'w ?|--write-out[ =])(?![^ ]*%[{](?:url|json|referer))[^M @][^M ]*',
  '(?:' + FLAGS + 'H ?|--header[ =])[^M @][^M ]*M?', '(?:' + FLAGS + '[uUb] ?|--(?:user|proxy-user|cookie|oauth2-bearer)[ =])M',
  '(?:' + FLAGS + 'd ?|--(?:data|data-raw|data-binary|json)[ =])(?:[{[][^ ]*|@[^M ]+|(?![{[ ])[^ @<=]*(?:=(?![@<])[^ ]*)?)', '--data-urlencode[ =](?=[^ ])[^ @<={[]*(?:=[^ ]*)?',
  '(?:' + FLAGS + 'F ?|--form[ =])[^M @<={[;]+=(?:@[^M ;]+|(?![@<])[^ ;]*)(?:;(?:type|filename)=[^ ;]*)*',
  '(?:' + FLAGS + 'x ?|--proxy[ =])https?://M@[^M ]+', '(?:--url[ =])?https?://(?:M@)?[^M ?]*(?:\\?[^ ]*)?', 'https://hooks\\.slack\\.com/services/M', '(?!https?://)[^-M @{][^M ]*',
].join('|'), ')(?: |$))+')
// The rest of a call as plain words, but none of the options (a pattern) with which the program runs another or writes what it holds.
const words = (...refused) => '(?:(?:(?!' + refused.join('|') + ')[^M ]+)(?: |$))*'
const POSTGRES = shape('(?:postgres(?:ql)?://[^M @:]*:M@[^M @ ]+(?: |$))?', words('-\\w*[oL]', '--ou', '--lo'))
const MYSQL = shape('(?:-[uhP] ?[^M -][^M ]* )*(?:(?:-pM|--password=M)(?: |$))?', words('--pa', '--te'))
const LOGIN = shape('login (?:[^M -][^M ]* )?(?:(?:-u|--username)[ =][^M -][^M ]* )?(?:-p |--password[ =])M(?: [^M -][^M ]*)?')
const NPM = shape('config set [^M =-][^M =]*(?:[Tt]oken|[Pp]assword|[Aa]uth|[Kk]ey|[Ss]ecret)[ =]M')
const SHAPES = Object.freeze({ __proto__: null, docker: LOGIN, podman: LOGIN, npm: NPM, pnpm: NPM, curl: CURL, psql: POSTGRES, pg_dump: POSTGRES, mysql: MYSQL, mysqldump: MYSQL, mysqladmin: MYSQL, mariadb: MYSQL,
  git: shape('(?:-C [^M -][^M ]* )?(?:clone|fetch|pull|push(?: -u)?|ls-remote|remote (?:add|set-url) [^M -][^M ]*)(?: (?:--(?:depth[ =]\\d+|quiet|tags|force|prune|single-branch)|-q|(?:-b|--branch) [^M -][^M ]*))* https?://M@[^M ]+(?: [^M -][^M ]*)*'),
  sshpass: shape('-p ?M (?:ssh|scp|sftp|rsync) ', words('-\\w*[oeFS]', '--rs')),
  aws: shape('configure set (?:profile\\.[^M .]+\\.)?aws_(?:session_token|access_key_id|secret_access_key) M(?: --(?:profile|region) [^M -][^M ]*)*'),
  'redis-cli': shape('(?:-[hp] [^M -][^M ]* )*(?:-a M(?: |$))?', words('-a')), gh: shape('(?:api|issue|pr|release|repo|run|workflow)(?: |$)', words('-\\w*[qt]', '--jq', '--template', '--(?: |$)')) })
const ESCALATION_TAKES = Object.freeze(['sandbox_permissions', 'justification'])
const SHELL_TAKES = Object.freeze(['command', 'description', 'timeoutMs', 'workdir', 'run_in_background', ...ESCALATION_TAKES])
export const ASSESS = Object.freeze({
  /** The reason DSH itself gives an escalation to full access (dsh-sandbox approveEscalation); the session's words follow it. */
  fullAccessReason: 'escalate sandbox to danger-full-access',
  argument: Object.freeze({ mode: 'sandbox_permissions', workdir: 'workdir', description: 'description', host: 'host' }),
  /** Declared arguments that are not shown as facts: the model's prose, and what the mode already says. */
  notShown: Object.freeze(['description', 'justification', 'sandbox_permissions']),
  /**
   * What DSH's own tools declare, for a call whose registry entry cannot be read (a tool called from a program). Known limit:
   * there, a persistent shell that replaces DSH's own `bash` reads as the one-shot one.
   */
  takes: Object.freeze({
    bash: Object.freeze([...SHELL_TAKES]), pwsh: Object.freeze([...SHELL_TAKES]), terminal_send: Object.freeze(['sessionId', 'text', 'submit', 'run_in_background']),
    read: Object.freeze(['file_path', 'offset', 'limit']), read_image: Object.freeze(['file_path']), glob: Object.freeze(['pattern', 'path']),
    write: Object.freeze(['file_path', 'content', ...ESCALATION_TAKES]), edit: Object.freeze(['file_path', 'old_string', 'new_string', 'replace_all', ...ESCALATION_TAKES]),
    apply_patch: Object.freeze(['input', ...ESCALATION_TAKES]), run_code: Object.freeze(['code', 'description', 'timeoutMs', ...ESCALATION_TAKES]),
  }),
  /** The modes a call can be told to be low in. */
  modes: Object.freeze(['read-only', 'workspace-write', 'danger-full-access']),
  /** The shell tool that can be told to be low, and the arguments it can be told to be low with. */
  oneShot: Object.freeze({ name: 'bash', arguments: Object.freeze(['command', 'timeoutMs', 'workdir']) }),
  /** Its commands are program text: a value without quotes is an expression. */
  powershell: 'pwsh',
  /** The tool that runs a program of the session's own in its directory. */
  program: 'run_code',
  /** DSH's file tools: the path argument, and either the arguments of one that only reads or what one that writes does. */
  fileTool: Object.freeze({
    read: Object.freeze({ path: 'file_path', reads: Object.freeze(['file_path', 'offset', 'limit']) }),
    read_image: Object.freeze({ path: 'file_path', reads: Object.freeze(['file_path']) }),
    glob: Object.freeze({ path: 'path', optional: true, reads: Object.freeze(['path', 'pattern']) }),
    write: Object.freeze({ path: 'file_path', label: LABEL.overwrite }),
    edit: Object.freeze({ path: 'file_path', label: LABEL.overwrite }),
  }),
  patch: Object.freeze({ tool: 'apply_patch', argument: 'input', header: /^\*\*\* (?:(Add|Delete|Update) File|Move to): (.*)$/gm, label: Object.freeze({ Delete: LABEL.delete, Update: LABEL.overwrite }) }),
  /** Programs that only print, and the short options that make one of them read more than its words name. */
  readOnly: Object.freeze({ cat: '', ls: '', head: '', tail: '', wc: '', stat: '', du: '', pwd: '', echo: '', grep: 'rRfd' }),
  /**
   * Tests, builds and local commits: low risk by the owner's choice (2026-12-24, question-32569257), although a script or a git
   * hook may do more. The whole command, alone, exactly so: another option, variable, program or redirect makes it unknown.
   * `paths` must lie in the session's directory, as written: git and node expand a pattern themselves. White space inside a word is ~ here.
   * No `git add -A`, `--all` or `-u` and no `git commit -a`: from a subfolder they reach the whole repository.
   */
  everyday: Object.freeze([
    /^(?:npm|pnpm|yarn|bun)(?: run)? (?:test|build|lint|check|typecheck)$/, /^node --test(?<paths>(?: [^ @[-][^ []*)*)$/, /^tsc(?: --noEmit)?(?: -p(?<paths> [^ @-][^ ]*))?$/,
    /^(?:python3? -m )?pytest(?: -[qvx]+)*(?<paths>(?: [^ @-][^ ]*)*)$/, /^make(?: (?:all|build|test|check|lint))?$/, /^cargo (?:build|test|check|clippy)(?: --release)?$/, /^go (?:build|test|vet)(?: \.\/\.\.\.)?$/,
    /^git add (?<paths>[^ :*?[\\-][^ *?[\\]*(?: [^ :*?[\\-][^ *?[\\]*)*)$/, /^git commit(?: -[qs]+)*(?: (?:-m|--message) [^ ]+)+$/,
  ]),
  /** Its words are printed, not opened. */
  prints: 'echo',
  /** Words before the program that matters; the first group changes who runs it. */
  elevates: Object.freeze(['sudo', 'doas', 'su']),
  wrappers: Object.freeze(['env', 'nohup', 'time', 'nice', 'command', 'exec', 'xargs', 'then', 'do', 'else', '{', '!']),
  assignment: /^[A-Za-z_]\w*\+?=/,
  nullDevice: '/dev/null',
  descriptor: /^(?:\d+|-)$/,
  /** Credential stores and files by name, wherever they are. */
  sensitivePath: /(?:^|[\\/=@:])(?:\.(?:ssh|aws|gnupg|kube|docker|dsh|netrc|npmrc|pypirc|git-credentials|env(?:rc|\.[\w.-]+)?)|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.\w+)?|Keychains|[\w.-]+\.(?:pem|key|p12|pfx|keychain(?:-db)?))(?=$|[\\/])/i,
  /** A name that is a credential's own: its last words decide, so `max_tokens`, `token-file` and `key` are none. They say what a call acts on. */
  credential: /(?:password|passwd|passphrase|passwort|secret|token|credentials?|passwords|secrets|cookie|(?:api|access|private|secret|auth)[ _-]?key|access[ _-]?key[ _-]?id|secret[ _-]?key[ _-]?base|(?:^|[^a-z])(?:pass|pwd?|auth(?:orization)?|bearer|jwt|pat|sig(?:nature)?)|^-*tokens)$/i,
  variableKey: /^[A-Z\d_]+_KEY$/,
  directory: /^(?:OLD)?PWD$/,
  /** A name, what joins it to its value, and the quotes around either. The name is atomic, so a long one is read once. */
  named: /(?<open>\\?["'])?(?<![\w.-])(?=(?<name>-{0,2}[A-Za-z_][\w.-]*))\k<name>(?<close>\\?["'])?(?<sep>[ \t]*(?:=>|[:=])[ \t]*|(?:[ \t]|\\\n)+)(?<quote>\\?["'`])?/g,
  /** Not the credential itself, so it stays visible: a scheme before it; a value that only names it (also as `user:$VAR`, or a workflow's `${{ secrets.X }}`) or computes it; docker's id=…,src=…; no value at all. */
  scheme: /(?:(?:bearer|basic|digest|token|negotiate|apikey|aws4-hmac-sha256)[ \t]+|pass:)(?=\S)/iy,
  names: /["']?(?:(?:[\w.-]+|\$\w+|\$\{\w+\}):)?\$(?:\w+|\{\{ *[\w.-]+ *\}\}|\{[^}]*\})["']?(?=[\s"'`;&|)@]|$)/y, computes: /\$\(|`/y, plain: /^(?:id=|type=|(?:env|fd|file(?!:\/\/)):|(?:true|false|null|undefined)$)/,
  /** Credentials told by their place, as the group secret: a bearer, a URL's user (ssh: only with a password; postgres: only the password), a Slack hook. */
  forms: Object.freeze([/\bbearer[ \t]+(?=\S{0,80}\d|\S{20})(?<secret>[^\s"',;$]+)/dgi, /(?<![\w+.-])(?!(?:ssh|sftp|git\+ssh|postgres(?:ql)?):)[a-z][a-z\d+.-]{0,20}:\/\/(?<secret>[^\s/"'?#]+)@/dgi,
    /postgres(?:ql)?:\/\/[^\s/"'?#:]*:(?<secret>[^\s/"'?#@]+)@/dgi, /(?<![\w+.-])(?:ssh|sftp|git\+ssh):\/\/(?<secret>[^\s/"'?#:]*:[^\s/"'?#]+)@/dgi, /hooks\.slack\.com\/services\/(?<secret>[\w/]+)/dgi]),
  /** What only looks like one: known tokens, one long random word, a private key as a whole (cut off: what still looks like its body). Masked, but by itself it may as well be a file, a host or a table. */
  looks: Object.freeze([/(?<![A-Za-z\d])(?<secret>(?:gh[pousr]_|github_pat_|glpat-|sk-|xox[abeprs]-|AKIA|ASIA|AIza|eyJ|(?:npm|hf)_(?=[A-Za-z\d]{20}))(?=[\w.-]{0,80}\d)[\w.-]{12,})/dg,
    /(?<![A-Za-z\d])(?=[a-z\d]{0,99}[A-Z])(?=[A-Z\d]{0,99}[a-z])(?=[A-Za-z]{0,99}\d)(?<secret>[A-Za-z\d]{32,})/dg,
    /(?<secret>-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----(?:(?:(?!-----BEGIN)[\w\s+/=:,.()"'\\-])*?-----END [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----|[\w\s+/=:,.\\-]{40,}))/dg]),
  /** Options that take a credential although their name does not say so, by program (any with the word login: -p). A look-ahead: only written together. */
  options: Object.freeze([[/^curl$/, /^(?:-[sSfLkvigjnNGI]*[uUb]|--(?:user|proxy-user|cookie)(?:=|$))/], [/^(?:mysql|mariadb)/, /^-p(?=.)/], [/^redis-cli$/, /^-a/], [/^(?:sshpass|mongo\w+|twine|login)$/, /^-p/],
    [/^(?:un)?zip$|^sqlcmd$/, /^-P/], [/^7z/, /^-p(?=.)/], [/^ldapsearch$/, /^-w/], [/^security$/, /^-[wp]/], [/^openssl$/, /^pass:(?=.)/]]),
  cookieOption: /b$|cookie=?$/,
  /** The programs that read a credential from an assignment before them; `runs`: what makes their own text run a program. */
  env: Object.freeze(['curl', 'psql', 'pg_dump', 'mysql', 'mysqldump', 'mysqladmin', 'mariadb', 'redis-cli', 'gh']), runs: /^(?:psql|mysql|mariadb)$/, escapes: /\\(?!\n)|\b(?:system|pager)\b/i,
  /** Programs that may stand beside such a one: they never run what they read, so nothing left behind can run. */
  besides: Object.freeze(['cd', 'mkdir', 'jq', 'tee', 'true', 'cat', 'ls', 'head', 'tail', 'wc', 'grep', 'echo', 'pwd', 'uniq', 'date', 'sleep']),
  /** What else may be set for it: anything more (PATH, BASH_ENV, PAGER) could change what runs. */
  setting: /^\w*(?:REGION|HOST|PORT|USER(?:NAME)?|DATABASE|PROFILE)=/,
  /** What no masked value may hold, not even one with spaces: a line break, and what the shell or curl would run or multiply. */
  expands: /[\r\n`{}[\]]|\$\(/,
  /** What lets a data file use a masked value: a reference to it. */
  refers: /[$`]|%\(|\{\[/,
  /** An .env file is sourced: with a masked value it holds nothing but settings, or another line or word could run that value. */
  envFile: /\.env[^\\/]*$/, envLine: /^\s*(?:#.*|(?:export\s+)?[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"']*)\s*(?:#.*)?)?$/,
  /** What the shell fills in or runs; beside a mask it could reach the masked value. */
  fillsIn: /[$`]/,
  /** A value that cannot be a path, a file reference, an address or a command line. */
  value: /^(?![./~@<]|[a-z][\w+.-]*:\/\/)[^\s`$()<>|;&\\{}[\]]+$/i,
  /** Files that are only read; JSON, YAML and TOML name commands too (package.json, workflows). Program text: a value without quotes there is an expression or a type. */
  dataFile: /(?:^|[\\/])\.env(?:\.(?:local|example|sample|test|development|production|staging))?$|(?:^|[\\/])\.(?:npmrc|netrc|pypirc)$|\.(?:ini|properties|txt|md|csv)$/i,
  /** Words alone, in a file or a program: a label, a type or a placeholder. Shown, so nothing hides behind them. */
  words: /^[\p{L}\s.,!?:'"-]*$/u,
  programFile: /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|lua|scala|dart|vue|svelte)$/i,
  proseFile: /\.(?:txt|md|csv)$/i,
  /** A masked value at least this long is masked wherever else the call holds it. */
  repeatChars: 8,
})

const isJson = (value) => { try { return JSON.stringify(value) !== undefined } catch { return false } }
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// ---------------------------------------------------------------- what a program does

/** Whether args hold one of the long options or short letters. */
const has = (args, letters, long) => args.some((arg) => (arg.startsWith('--') ? long.some((name) => arg === name || arg.startsWith(name + '=')) : arg.startsWith('-') && [...arg].some((letter) => letters.includes(letter))))
const operands = (args) => args.filter((arg) => !arg.startsWith('-'))
const oneOf = (...names) => (value) => names.includes(value)
/** git's arguments without its global options, so the first one left is the subcommand. */
const gitArgs = (args) => (args[0]?.startsWith('-') ? gitArgs(args.slice(['-C', '-c'].includes(args[0]) ? 2 : 1)) : args)
const gitDoes = (name, args, ...subcommands) => name === 'git' && subcommands.includes(gitArgs(args)[0])
/** A label only adds a highlight, so curl's options are read by their look: sending data, or a method that is not a read. */
const SENDS = /(?:^| )(?:-[a-zA-Z]*[TFd]|--(?:upload-file|form|data|json)|(?:-[a-zA-Z]*X|--request)(?![ =]?(?:GET|HEAD|get|head)\b))/
const isPackager = oneOf('npm', 'pnpm', 'yarn', 'bun')

/** What a program and its arguments are known to do; every rule that fits applies. */
const RULES = Object.freeze([
  [LABEL.recursiveDelete, (name, args) => name === 'rm' && has(args, 'rR', ['--recursive'])],
  [LABEL.delete, (name, args) => (name === 'rm' && !has(args, 'rR', ['--recursive'])) || oneOf('rmdir', 'unlink', 'shred')(name)
    || (name === 'find' && args.includes('-delete')) || gitDoes(name, args, 'clean')],
  [LABEL.overwrite, (name, args) => name === 'truncate' || (name === 'tee' && !has(args, 'a', ['--append']))
    || (name === 'dd' && args.some((arg) => arg.startsWith('of='))) || (gitDoes(name, args, 'reset') && args.includes('--hard'))],
  [LABEL.publish, (name, args) => gitDoes(name, args, 'push') || ((isPackager(name) || name === 'cargo') && operands(args)[0] === 'publish')
    || (name === 'docker' && operands(args)[0] === 'push') || (name === 'gh' && oneOf('release', 'pr', 'gist')(operands(args)[0]) && operands(args)[1] === 'create')],
  [LABEL.upload, (name, args) => (name === 'curl' && SENDS.test(args.join(' ')))
    || (oneOf('scp', 'rsync')(name) && /^[^/\s]+:/.test(operands(args).at(-1) ?? ''))],
  [LABEL.system, (name, args) => oneOf('chmod', 'chown', 'launchctl', 'systemctl', 'crontab')(name) || (oneOf('brew', 'apt', 'apt-get')(name) && operands(args)[0] === 'install')
    || (isPackager(name) && oneOf('install', 'i', 'add')(operands(args)[0]) && has(args, 'g', ['--global']))],
])

// ---------------------------------------------------------------- splitting a command

const OPERATOR = /&>>?|<<-?(?!<)|<<<|>>|>\||>&|<&|<>|&&|\|\||\|&|[;&|<>()\n]/y
const REDIRECT = Object.freeze({ overwrites: Object.freeze(['>', '>|', '&>', '>&']), all: /^(?:&>|[<>])/ })
/** Separators whose sides are simply run one after another; any other makes the command more than a list of programs. */
const JOINS = Object.freeze(['|', '&&', '||', ';', '\n'])
/** Joins that need a program on both sides. */
const PAIRS = Object.freeze(['|', '&&', '||'])
const HEREDOC = /^<<-?$/
// Bash splits words at these alone; any other white space is part of a word.
const BLANK = /[ \t]/
const WORD_END = /[ \t\n;&|<>()]/
/** What a backslash escapes inside double quotes (a newline: both vanish); before anything else it stays. */
const ESCAPED_IN_QUOTES = /[$`"\\\n]/
/** Unquoted characters the shell expands. */
const EXPANDS = /[$`*?[\]{}]/

/** The word at start: its text unquoted, its end, and whether it is plain, i.e. the shell runs exactly that text. */
function wordAt(command, start) {
  let text = ''
  let plain = command[start] !== '~' && command[start] !== '#'
  let at = start
  while (at < command.length && !WORD_END.test(command[at])) {
    const char = command[at]
    if (char === '\\') {
      if (command[at + 1] !== '\n') text += command[at + 1] ?? ''
      at += 2
    } else if (char === "'" || char === '"') {
      let end = at + 1
      while (end < command.length && command[end] !== char) {
        if (char === '"' && command[end] === '\\' && ESCAPED_IN_QUOTES.test(command[end + 1] ?? '')) {
          end++
          if (command[end] === '\n') { end++; continue }
        } else if (char === '"' && /[$`]/.test(command[end])) plain = false
        text += command[end++] ?? ''
      }
      if (end >= command.length) plain = false
      at = end + 1
    } else {
      if (EXPANDS.test(char)) plain = false
      text += char
      at++
    }
  }
  return { text, plain, start, end: Math.min(at, command.length) }
}

/** The programs of a shell command, each with its words and redirects, and whether anything beyond such a list was found. */
function splitCommand(command) {
  const programs = [{ words: [], redirects: [] }]
  let simple = true
  let heredoc
  let pending = false
  const isEmpty = ({ words, redirects }) => words.length + redirects.length === 0
  let at = 0
  while (at < command.length) {
    const program = programs.at(-1)
    if (BLANK.test(command[at])) { at++; continue }
    // A comment: what bash skips is still read here, so nothing after it is certain.
    if (command[at] === '#') simple = false
    if (command.startsWith('\\\n', at)) { at += 2; continue }
    OPERATOR.lastIndex = at
    const operator = OPERATOR.exec(command)?.[0]
    if (operator === undefined) {
      const word = wordAt(command, at)
      program.words.push(word)
      at = word.end
      continue
    }
    const start = at
    at += operator.length
    if (REDIRECT.all.test(operator)) {
      // A number right before it is the descriptor it redirects, not an argument.
      const last = program.words.at(-1)
      if (last?.end === start && ASSESS.descriptor.test(last.text)) program.words.pop()
      while (BLANK.test(command[at] ?? '')) at++
      const target = wordAt(command, at)
      at = target.end
      program.redirects.push({ operator, target, start })
      if (HEREDOC.test(operator)) heredoc = target.text
    } else {
      if (!JOINS.includes(operator) || (isEmpty(program) && (pending || PAIRS.includes(operator)))) simple = false
      pending = PAIRS.includes(operator)
      programs.push({ words: [], redirects: [] })
      if (operator === '\n' && heredoc !== undefined) {
        // The body is data here: skipped, never read as commands.
        const lines = command.slice(at).split('\n')
        const body = lines.findIndex((line) => line.trim() === heredoc)
        at = body < 0 ? command.length : at + lines.slice(0, body + 1).join('\n').length
        heredoc = undefined
      }
    }
  }
  return { programs: programs.filter((program) => !isEmpty(program)), simple: simple && !(pending && isEmpty(programs.at(-1))) }
}

// ---------------------------------------------------------------- judging

/** The directory a call names, joined as DSH's bash does: here as text, since the system follows a symlink before its `..`; on another machine DSH folds a relative name itself. */
const hereIn = (root, name) => (name === undefined ? root : path.isAbsolute(name) ? name : root + path.sep + name)
const thereIn = (cwd, name = '') => (path.posix.isAbsolute(name) ? name : path.posix.join(cwd, name))
/** Whether name, read in directory, is a path inside root as written; one with `..` is not, for the same reason. */
function isInside({ root, workdir }, name) {
  if (typeof name !== 'string' || name.startsWith('~') || name.split(/[\\/]/).includes('..')) return false
  const relative = path.relative(root, path.resolve(workdir, name))
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..'
}

/** Whether a program only prints what its literal words name inside the session's directory. */
function onlyReads(place, [program, ...args]) {
  if (!Object.hasOwn(ASSESS.readOnly, program.text) || ![program, ...args].every(({ plain }) => plain)) return false
  if (program.text === ASSESS.prints) return true
  return args.every(({ text }) => (text.startsWith('-')
    ? !text.startsWith('--') && !text.includes('/') && !has([text], ASSESS.readOnly[program.text]) : isInside(place, text)))
}

/** Whether a command is exactly one of the everyday ones (ASSESS.everyday), on paths inside the session's directory. */
function isEveryday(place, words) {
  if (!words.every(({ plain }) => plain)) return false
  const written = words.map(({ text }) => text.replace(/\s/g, '~') || '~').join(' ')
  return ASSESS.everyday.some((pattern) => {
    const match = pattern.exec(written)
    return match !== null && (match.groups?.paths ?? '').split(' ').filter(Boolean).every((name) => isInside(place, name) && !/\.\.|[\\{(*?]/.test(name))
  })
}

/** One program's findings: [label, span] each, and whether it was understood in full. */
function judgeProgram({ words, redirects }, place, alone) {
  const found = []
  const span = (from, to) => ({ start: from.start, end: to.end })
  let own = words
  let understood = true
  while (own.length > 0) {
    const [first] = own
    const elevates = ASSESS.elevates.includes(first.text)
    if (!elevates && !ASSESS.wrappers.includes(first.text) && !ASSESS.assignment.test(first.text)) break
    if (elevates) found.push([LABEL.system, first])
    else understood = false
    own = own.slice(1)
    while (own[0]?.text.startsWith('-')) own = own.slice(1)
  }
  for (const word of words) if (ASSESS.sensitivePath.test(word.text)) found.push([LABEL.credential, word])
  for (const { operator, target, start } of redirects) {
    const duplicates = operator === '>&' && ASSESS.descriptor.test(target.text)
    if (duplicates || (target.text === ASSESS.nullDevice && !HEREDOC.test(operator))) continue
    if (REDIRECT.overwrites.includes(operator)) found.push([LABEL.overwrite, { start, end: target.end }])
    if (!REDIRECT.overwrites.includes(operator) || !target.plain) understood = false
  }
  if (own.length > 0) {
    const name = path.basename(own[0].text)
    const args = own.slice(1).map(({ text }) => text)
    const labels = RULES.filter(([, applies]) => applies(name, args)).map(([label]) => label)
    for (const label of labels) found.push([label, span(own[0], own.at(-1))])
    // A known danger whose words the shell still expands is known by kind, not by what it touches.
    understood &&= labels.length > 0 ? own.every(({ plain }) => plain) : place !== undefined && own === words && (onlyReads(place, own) || (alone && redirects.length === 0 && isEveryday(place, own)))
  }
  return { found, understood }
}

/** The findings of a command (splitCommand's): judgeProgram's, over all of its programs. */
function judgeCommand({ programs, simple }, place) {
  const judged = programs.map((program) => judgeProgram(program, place, programs.length === 1))
  return { found: judged.flatMap(({ found }) => found), understood: simple && programs.length > 0 && judged.every(({ understood }) => understood) }
}

function judgePatch(patch) {
  const headers = [...patch.matchAll(ASSESS.patch.header)].map((match) => ({ kind: match[1], file: match[2], start: match.index, end: match.index + match[0].length }))
  const labelled = headers.filter(({ kind }) => Object.hasOwn(ASSESS.patch.label, kind))
  return { headers, found: labelled.map(({ kind, start, end }) => [ASSESS.patch.label[kind], { start, end }]), understood: labelled.length > 0 && labelled.length === headers.length }
}

/** What the call does, by argument name: {field, found, understood}, or undefined for a tool this module does not know. */
function judgeCall(toolName, args, { takes, place, command }) {
  const own = (name) => (typeof args[name] === 'string' ? args[name] : '')
  // An argument the tool does not take, or one not known to be harmless, leaves a call not understood.
  const only = (known) => Object.keys(args).every((key) => known.includes(key) || (ASSESS.notShown.includes(key) && takes.includes(key)))
  if (command !== undefined) {
    const { name, arguments: known } = ASSESS.oneShot
    return { field: GRANT.commandArgument[toolName], ...judgeCommand(command, command.oneShot && toolName === name && only(known) ? place : undefined) }
  }
  if (toolName === ASSESS.patch.tool) return { field: ASSESS.patch.argument, ...judgePatch(own(ASSESS.patch.argument)) }
  if (toolName === ASSESS.program) return { field: 'code', program: true, found: [], understood: false }
  const file = Object.hasOwn(ASSESS.fileTool, toolName) ? ASSESS.fileTool[toolName] : undefined
  if (file === undefined) return undefined
  const all = { start: 0, end: own(file.path).length }
  const found = [...(file.label === undefined ? [] : [[file.label, all]]), ...(ASSESS.sensitivePath.test(own(file.path)) ? [[LABEL.credential, all]] : [])]
  const reads = file.reads !== undefined && place !== undefined && (file.optional === true || own(file.path) !== '') && only(file.reads)
    && file.reads.every((key) => ['undefined', 'number'].includes(typeof args[key]) || isInside(place, args[key]))
  return { field: file.path, found, understood: file.label !== undefined || reads }
}

// ---------------------------------------------------------------- masking

const isCredential = (name) => !ASSESS.directory.test(name) && (ASSESS.credential.test(name.replace(/([a-z\d])([A-Z])/g, '$1_$2')) || ASSESS.variableKey.test(name))
/** Where `pattern` (global) next matches in `text` from `at`, or the text's end. */
function next(pattern, text, at) {
  pattern.lastIndex = at
  return pattern.exec(text)?.index ?? text.length
}
/** The kinds of text a credential is looked for in: what joins a name to a value, and where the value ends, differ. */
const TEXT = Object.freeze({ command: 'command', program: 'program', data: 'data' })
const VALUE_END = Object.freeze({ [TEXT.command]: /[\s"'`&;|,(){}<>]/g, [TEXT.program]: /[\s"'`&;|,(){}<>]/g, [TEXT.data]: /[\r\n"',}&]|\s#/g })
const FORM_END = /&/g
/** A workflow's expression, which may hold a literal: it ends with its braces, or at least with its line. */
const EXPRESSION = Object.freeze({ opens: '${{', end: /\}\}|[\r\n]/g })
const CLOSES = Object.freeze({ '"': /(?<=(?:^|[^\\])(?:\\\\){0,50})"/g, "'": /'/g, '`': /`/g, '\\"': /\\"/g, "\\'": /\\'/g, '\\`': /\\`/g })

const inHeader = (text, index) => /(?:-[a-zA-Z]*H|--header)[ =]?$/.test(text.slice(Math.max(0, index - 12), index))
/** Whether a name joined so to a value names a credential in `kind` of text, rather than being prose, an expression or a type. */
function joins(text, { index, groups: { open = '', name, close, sep, quote } }, kind) {
  if (!/[:=]/.test(sep)) return quote === undefined && text[index + open.length + name.length + sep.length] === '-' ? false : name.startsWith('-') || /\bconfig(?:ure)?(?:[ \t]+(?:set|--\w+(?:[ =]\w+)?))*[ \t]+\S*$/.test(text.slice(Math.max(0, index - 80), index))
  if (kind === TEXT.program) return quote !== undefined
  if (!sep.includes(':')) return kind === TEXT.data || sep === '='
  if (close !== undefined) return true
  if (kind === TEXT.command) return (open !== '' || inHeader(text, index)) && /-|^(?:authorization|cookie)$/i.test(name)
  // At the start of a line (also a patch's) or of an object's member: anything else before it makes it prose.
  return open !== '' || /(?:^|[\n{,[(+-])[ \t]*$/.test(text.slice(Math.max(0, index - 80), index))
}

/** The one of `words`, in order, that `span` stands in, or undefined. */
function holding(words, { start, end }) {
  let [low, high] = [0, words.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (words[middle].start <= start) low = middle + 1
    else high = middle
  }
  return end <= words[low - 1]?.end ? words[low - 1] : undefined
}

/** The credentials of `text` (a command: with its `words`) by name and by form, each a span; `free`: one that in a command may hold anything on its line (a header, a cookie, a URL's user); `guess`: it only looks like one. */
function credentialsOf(text, kind, words = []) {
  const spans = [...ASSESS.forms, ...ASSESS.looks].flatMap((form) => [...text.matchAll(form)].map(({ indices }) => ({ start: indices.groups.secret[0], end: indices.groups.secret[1], free: true, guess: ASSESS.looks.includes(form) })))
  const named = new RegExp(ASSESS.named)
  for (let match = named.exec(text); match; match = named.exec(text)) {
    const { open, name, close, sep, quote } = match.groups
    const after = match.index + (open?.length ?? 0) + name.length
    let start = named.lastIndex
    named.lastIndex = after
    // ${NAME:-x} names a variable, it sets none.
    if (!isCredential(name) || !joins(text, match, kind) || text.slice(match.index - 2, match.index) === '${' || (kind === TEXT.command && quote?.endsWith('`'))) continue
    // The members of an object are told by their own names.
    if (quote === undefined && text[start] === '{') continue
    ASSESS.scheme.lastIndex = start
    start += ASSESS.scheme.exec(text)?.[0].length ?? 0
    // A value ends at the quote it was opened with; inside the quotes of its whole word (a header, a form field), at theirs.
    const around = open !== undefined && close === undefined ? next(CLOSES[open], text, start) : text.length
    let end = quote !== undefined ? next(CLOSES[quote], text, start) : text[start] === '[' ? next(/\]/g, text, start) : around === text.length ? next(text.startsWith(EXPRESSION.opens, start) ? EXPRESSION.end : VALUE_END[kind], text, start) : inHeader(text, match.index) ? around : Math.min(around, next(FORM_END, text, start))
    // The shell joins what stands together: a value goes on behind a quote or a backslash, to the end of its word.
    if (kind === TEXT.command && close === undefined && (text[end - 1] === '\\' || /^["'][^\s;&|<>(),]/.test(text.slice(end, end + 2)))) end = holding(words, { start, end: start })?.end ?? end
    spans.push({ start, end, free: /^(?:authorization|cookie)$/i.test(name) && inHeader(text, match.index) })
    named.lastIndex = Math.max(end, after)
  }
  return spans
}

/** The credentials a command's programs take by their own options (ASSESS.options). */
const optionCredentials = ({ programs }) => programs.flatMap(({ words }) => {
  const option = ASSESS.options.find(([program]) => words.some(({ text }) => program.test(path.basename(text))))?.[1]
  const found = option === undefined ? [] : words.flatMap((word, index) => {
    const taken = option.exec(word.text)?.[0]
    if (taken === undefined) return []
    const value = taken.length < word.text.length ? { start: word.start + taken.length, end: word.end } : words[index + 1]
    const isCookie = ASSESS.cookieOption.test(taken)
    // Without a = it names a cookie file.
    return value === undefined || (isCookie && !(value.text ?? word.text.slice(taken.length)).includes('=')) ? [] : [{ start: value.start, end: value.end, free: isCookie }]
  })
  // Of any but curl the first alone: `sshpass -p X ssh -p 22`.
  return words.some(({ text }) => path.basename(text) === 'curl') ? found : found.slice(0, 1)
})

/** `spans` in order, overlapping or touching ones as one. */
function merged(spans) {
  const out = []
  for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
    if (out.length > 0 && start <= out.at(-1).end) out.at(-1).end = Math.max(out.at(-1).end, end)
    else out.push({ start, end })
  }
  return out
}

/** `text` cut into parts: a mask is one part without text, and a dangerous stretch between masks is marked. */
function partsOf(text, masks, dangers) {
  const parts = []
  let at = 0
  let danger = 0
  const show = (to) => {
    while (at < to) {
      while (dangers[danger]?.end <= at) danger++
      const inside = dangers[danger]?.start <= at
      const stop = Math.min(to, (inside ? dangers[danger].end : dangers[danger]?.start) ?? to)
      parts.push({ text: text.slice(at, stop), ...(inside ? { mark: MARK.danger } : {}) })
      at = stop
    }
  }
  for (const mask of masks) {
    show(mask.start)
    parts.push({ mark: MARK.masked })
    at = mask.end
  }
  show(text.length)
  return parts
}

/** Whether every masked value of a one-shot command is certainly a credential to the program it is given to (SHAPES), and nothing else there can reach it. */
function areData(text, spans, { programs, simple }) {
  const visible = partsOf(text, merged(spans), []).map((part) => part.text ?? '').join('')
  if (!simple || ASSESS.fillsIn.test(visible) || programs.some(({ redirects }) => redirects.some(({ operator }) => operator.startsWith('<')))) return false
  const all = programs.flatMap(({ words }) => words)
  const inside = new Map()
  for (const span of spans) {
    const word = holding(all, span)
    // Hidden text the shell would still change may become other arguments.
    if (word === undefined || (!word.plain && EXPANDS.test(text.slice(span.start, span.end)))) return false
    inside.set(word, [...inside.get(word) ?? [], span])
  }
  const names = new Set()
  const fits = programs.every(({ words }) => {
    const main = words.findIndex((word) => !ASSESS.assignment.test(word.text))
    const name = words[main]?.text
    if (main === 0 && ASSESS.besides.includes(name) && !words.some((word) => inside.has(word))) return true
    names.add(name)
    const written = words.map((word) => {
      const spansIn = merged(inside.get(word) ?? []).map(({ start, end }) => ({ start: start - word.start, end: end - word.start }))
      const masked = partsOf(text.slice(word.start, word.end), spansIn, []).map((part) => part.text ?? M).join('')
      return masked.replace(/\\\n/g, '').replace(/\\(.)/gs, '$1').replace(/["']/g, '').replace(/\s/g, '\u0002')
    })
    return SHAPES[name]?.test(written.slice(main + 1).join(' ')) === true && !(ASSESS.runs.test(name) && ASSESS.escapes.test(visible))
      && words.every((word, index) => (index < main ? (!inside.has(word) ? ASSESS.setting.test(word.text)
        : ASSESS.env.includes(name) && isCredential(word.text.split('=', 1)[0]) && visible.split(word.text.split('=', 1)[0]).length === 2) : word.plain || /^https?:/.test(word.text)))
  })
  // Several only of one kind: what one brings back must not be read by another.
  return fits && names.size === 1
}

/** Whether a data file's text could use a masked value in it (ASSESS.refers, envLine); of a patch, its own lines are not the file's. */
function refersTo(text, files, isPatch) {
  const lines = text.split(/\r?\n/).filter((line) => !isPatch || !/^(?:\*\*\*|@@)/.test(line)).map((line) => (isPatch ? line.slice(1) : line))
  return ASSESS.refers.test(text) || (files.some((name) => ASSESS.envFile.test(name)) && !lines.every((line) => ASSESS.envLine.test(line)))
}

/**
 * The arguments as shown, whether they hold a credential, and whether a mask may hide what the call runs or acts on. One rule:
 * a masked value is acceptable only where it is certainly data (a program that takes it, a file that is never run) and does
 * not look like anything else. Every other place counts as hiding.
 */
function shownFields(args, { takes, judged, command, files, omit }) {
  const data = files.length > 0 && files.every((name) => ASSESS.dataFile.test(name))
  // Code, alone or with prose; beside a settings file its bare values stay credentials.
  const program = files.some((name) => ASSESS.programFile.test(name)) && files.every((name) => ASSESS.programFile.test(name) || ASSESS.proseFile.test(name))
  const read = Object.entries(args).filter(([name]) => !(omit.includes(name) && takes.includes(name))).map(([name, value]) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
    const own = name === judged?.field
    const kind = own && command !== undefined ? (command.posix ? TEXT.command : TEXT.program) : (own && judged.headers === undefined ? judged.program : program) ? TEXT.program : TEXT.data
    const whole = isCredential(name) ? [{ start: 0, end: text.length, free: false }] : undefined
    const at = (pattern, start) => { pattern.lastIndex = start; return pattern.test(text) }
    const spans = (whole ?? [...credentialsOf(text, kind, command?.programs.flatMap(({ words }) => words)), ...(own && command !== undefined ? optionCredentials(command) : [])]).filter(({ start, end }) => {
      const value = text.slice(start, end)
      return end > start && !ASSESS.plain.test(value) && !(whole === undefined && kind !== TEXT.command && ASSESS.words.test(value)) && !at(ASSESS.names, start) && !at(ASSESS.computes, start)
    })
    const sure = merged(spans.filter(({ guess }) => !guess))
    const looksData = spans.every((span) => {
      const value = text.slice(span.start, span.end)
      return span.guess ? holding(sure, span) !== undefined : span.free && kind === TEXT.command ? !ASSESS.expands.test(value.replace(/\$\{\w+\}/g, '')) : ASSESS.value.test(value.replace(/["']/g, ''))
    })
    const headers = judged?.headers ?? []
    const placed = spans.length === 0 || (own && command !== undefined ? command.oneShot && areData(text, spans, command)
      : data && !refersTo(partsOf(text, merged(spans), []).map((part) => part.text ?? M).join(''), files, judged?.headers !== undefined) && !(own && judged.headers === undefined) && !spans.some((span) => headers.some((line) => span.start < line.end && line.start < span.end)))
    return { name, text, spans, hidden: !placed || !looksData, dangers: own ? merged(judged.found.map(([, at]) => at)) : [] }
  })
  const values = new Map(read.flatMap(({ text, spans }) => spans.map(({ start, end }) => text.slice(start, end)).filter((value) => value.length >= ASSESS.repeatChars).map((value) => [value, 0])))
  const fields = read.map(({ name, text, spans, dangers }) => {
    const masks = [...spans]
    for (const value of values.keys()) for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) {
      masks.push({ start: at, end: at + value.length })
      values.set(value, values.get(value) + 1)
    }
    return { name, parts: partsOf(text, merged(masks), dangers), ...(takes.includes(name) ? {} : { extra: true }) }
  })
  // The same value once more may be what the call acts on.
  return { fields, credential: read.some(({ spans }) => spans.length > 0), hidden: read.some((field) => field.hidden) || [...values.values()].some((times) => times > 1) }
}

/**
 * @param {object} call
 * @param {string} call.toolName
 * @param {{status: string, value: unknown}} call.args call-log.js argumentsOf
 * @param {string} [call.mode] the sandbox mode the asking session runs in
 * @param {string} [call.root] the asking session's directory, when its calls run on this machine
 * @param {{id: string, cwd: string}} [call.host] the other machine they run on, and the directory there; nothing on it can be told to be low
 * @param {readonly string[]} [call.takes] the argument names the called tool declares; ASSESS.takes when not given
 * @param {string} [call.reason] the reason DSH states for the request
 * @returns the ASSESSMENT object of the request (mcp-schema shapes.js assessment)
 */
export function assessCall(call) {
  const { toolName, args, mode, root, host, reason } = call ?? {}
  const takes = Array.isArray(call?.takes) ? call.takes : (Object.hasOwn(ASSESS.takes, toolName) ? ASSESS.takes[toolName] : [])
  const complete = args?.status === ARGUMENTS_STATUS.complete && isObject(args.value) && isJson(args.value)
  const value = complete ? args.value : {}
  const given = (name) => (typeof value[name] === 'string' ? value[name] : undefined)
  const { mode: modeArgument, workdir: workdirArgument, description } = ASSESS.argument
  const requestedMode = given(modeArgument)
  // Told only where DSH acts on it: a mode the tool takes, and never a narrower one, since DSH only widens.
  const widens = takes.includes(modeArgument) && ASSESS.modes.indexOf(requestedMode) >= Math.max(0, ASSESS.modes.indexOf(mode))
  // Only a one-shot shell runs in the directory it names. DSH's other tools ignore one, so it is shown as what it is: an argument.
  const isShell = Object.hasOwn(GRANT.commandArgument, toolName)
  const oneShot = isShell && takes.includes(workdirArgument) && takes.includes(description) && given(description) !== undefined
  const isKnown = isShell ? oneShot : Object.hasOwn(ASSESS.fileTool, toolName) || [ASSESS.patch.tool, ASSESS.program].includes(toolName)
  const asked = oneShot ? given(workdirArgument) : undefined
  const hasRoot = typeof root === 'string' && path.isAbsolute(root)
  const askedHidden = asked !== undefined && credentialsOf(asked, TEXT.data).length > 0
  // A shell that keeps its state, and a tool this module does not know, run where nobody here can tell.
  // The same when the call itself names another machine.
  const workdir = !isKnown || askedHidden || (takes.includes(ASSESS.argument.host) && given(ASSESS.argument.host) !== undefined) ? undefined : host !== undefined ? `${host.id}:${thereIn(host.cwd, asked)}` : hasRoot ? hereIn(root, asked) : asked !== undefined && path.isAbsolute(asked) ? asked : undefined
  const fullAccess = [mode, requestedMode].includes(GRANT.fullAccess.mode) || (typeof reason === 'string' && reason.startsWith(ASSESS.fullAccessReason))
  // Without a known mode and place nothing can be called harmless.
  const place = ASSESS.modes.includes(mode) && (requestedMode === undefined || ASSESS.modes.includes(requestedMode)) && hasRoot && host === undefined && workdir !== undefined
    && (value[workdirArgument] === undefined || asked !== undefined) && isInside({ root, workdir }, workdir) ? { root, workdir } : undefined
  const command = isShell ? { ...splitCommand(given(GRANT.commandArgument[toolName]) ?? ''), posix: toolName !== ASSESS.powershell, oneShot: oneShot && toolName === ASSESS.oneShot.name } : undefined
  const judged = complete ? judgeCall(toolName, value, { takes, place, command }) : undefined
  const files = judged?.headers?.map(({ file }) => file) ?? (judged !== undefined && !isShell && toolName !== ASSESS.program ? [given(judged.field) ?? ''] : [])
  const { fields, credential, hidden } = shownFields(value, { takes, judged, command, files, omit: oneShot && !askedHidden ? [...ASSESS.notShown, workdirArgument] : ASSESS.notShown })

  const found = new Set((judged?.found ?? []).map(([label]) => label))
  if (fullAccess) found.add(LABEL.fullAccess)
  if (credential) found.add(LABEL.credential)
  const certain = found.size > 0
  if (judged?.understood !== true || hidden || askedHidden) found.add(LABEL.unknown)
  const blocked = !complete ? BLOCKED.incomplete : hidden || askedHidden ? BLOCKED.hidden : undefined
  return Object.freeze({
    risk: certain ? RISK.high : found.size > 0 ? RISK.unknown : RISK.low,
    labels: Object.values(LABEL).filter((label) => found.has(label)),
    ...(typeof mode === 'string' ? { mode } : {}), ...(widens ? { requestedMode } : {}),
    ...(workdir === undefined ? {} : { workdir }),
    fields, ...(blocked === undefined ? {} : { blocked }),
  })
}
