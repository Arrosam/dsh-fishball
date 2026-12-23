/**
 * The connector's own judgement of a permission request and its safe description (APPROVAL-CARD; mcp-schema ASSESSMENT):
 * what the call does, how risky it is, and its arguments with credentials masked. Made from the call DSH holds, never from
 * what a session says about it, and the one place risk is told: grants, the settlement's record and the managing agent's
 * card all read this. Pure; it never throws.
 *
 * It is no shell interpreter. It recognises what it can split with certainty, and only a call understood in full is low:
 * anything else is unknown, which counts as high. A missed danger therefore costs a highlight, never an approval. A known
 * limit: a name is judged as written, so a symlink, or a program an earlier command replaced, is not seen through.
 */
import path from 'node:path'
import { isCredentialName, mergeSpans, privateSpans, redact } from 'dsh-connector-shared/redact'
import { ARGUMENTS_STATUS, ASSESSMENT } from '../../mcp-schema/index.js'
import { GRANT } from './constants.js'

const { risk: RISK, label: LABEL, mark: MARK, blocked: BLOCKED } = ASSESSMENT

export const ASSESS = Object.freeze({
  /** The reason DSH itself gives an escalation to full access (dsh-sandbox approveEscalation); the session's words follow it. */
  fullAccessReason: 'escalate sandbox to danger-full-access',
  argument: Object.freeze({ mode: 'sandbox_permissions', workdir: 'workdir', description: 'description' }),
  /** Arguments of DSH's own tools that are not shown as facts: the model's prose, and what mode and workdir already say. */
  notShown: Object.freeze(['description', 'justification', 'sandbox_permissions', 'workdir']),
  /** The modes a call can be told to be low in. */
  modes: Object.freeze(['read-only', 'workspace-write', 'danger-full-access']),
  /** The one-shot bash tool, and the arguments it can be told to be low with. DSH's persistent shell has the same name but no description: its state is unknown. */
  oneShot: Object.freeze({ name: 'bash', arguments: Object.freeze(['command', 'description', 'justification', 'timeoutMs', 'workdir', 'sandbox_permissions']) }),
  /** DSH's file tools: the path argument, and either the arguments of one that only reads or what one that writes does. */
  fileTool: Object.freeze({
    read: Object.freeze({ path: 'file_path', reads: Object.freeze(['file_path', 'offset', 'limit']) }),
    read_image: Object.freeze({ path: 'file_path', reads: Object.freeze(['file_path']) }),
    glob: Object.freeze({ path: 'path', optional: true, reads: Object.freeze(['path', 'pattern']) }),
    write: Object.freeze({ path: 'file_path', label: LABEL.overwrite }),
    edit: Object.freeze({ path: 'file_path', label: LABEL.overwrite }),
  }),
  patch: Object.freeze({ tool: 'apply_patch', argument: 'input', header: /^\*\*\* (?:(Add|Delete|Update) File|Move to): .*$/gm, label: Object.freeze({ Delete: LABEL.delete, Update: LABEL.overwrite }) }),
  /** Programs that only print, and the short options that make one of them read more than its words name. */
  readOnly: Object.freeze({ cat: '', ls: '', head: '', tail: '', wc: '', stat: '', du: '', pwd: '', echo: '', grep: 'rRfd' }),
  /** Its words are printed, not opened. */
  prints: 'echo',
  /** Words before the program that matters; the first group changes who runs it. */
  elevates: Object.freeze(['sudo', 'doas', 'su']),
  wrappers: Object.freeze(['env', 'nohup', 'time', 'nice', 'command', 'exec', 'xargs', 'then', 'do', 'else', '{', '!']),
  assignment: /^[A-Za-z_]\w*\+?=/,
  nullDevice: '/dev/null',
  descriptor: /^(?:\d+|-)$/,
  /** Credential stores and files by name, wherever they are. */
  sensitivePath: /(?:^|[\\/=@:])(?:\.(?:ssh|aws|gnupg|kube|docker|dsh|netrc|npmrc|pypirc|git-credentials|env(?:\.[\w.-]+)?)|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.\w+)?|Keychains|[\w.-]+\.(?:pem|key|p12|pfx|keychain(?:-db)?))(?=$|[\\/])/i,
  /** Credentials the shared rules do not see, as the group secret: a URL's user (for ssh only with a password) and a Cookie header. */
  secrets: Object.freeze([/\b(?!(?:ssh|sftp|git\+ssh):)[a-z][a-z\d+.-]*:\/\/(?<secret>[^\s/"'?#]+)@/dgi, /\b(?:ssh|sftp|git\+ssh):\/\/(?<secret>[^\s/"'?#:]*:[^\s/"'?#]+)@/dgi,
    /\bcookie:[ \t]*(?<secret>[^"'\r\n]+)/dgi]),
  /** An option or variable that holds a credential although the shared rules do not split its name. */
  secretName: /(?:password|passwd|passphrase|passwort|_pwd|secret|token|api_?key)$/i,
  /** A name that is certainly the credential's own. Any other the shared rules take for one (key, secret-id, delete-secret-keys) may name what the call acts on. */
  clearName: /(?:tokens?|secrets?|passwords?|passwd|passphrase|_pwd|credentials?|authorization|cookie|(?:api|access|private|secret|auth)[ _-]?key|access[ _-]?key[ _-]?id)$/i,
  /** Words after which NAME=value sets a variable, as it does before the program. */
  assigns: Object.freeze(['export', 'env', 'declare', 'typeset', 'local', 'readonly', 'sudo']),
  /** Headers whose value is one credential, spaces and all. */
  header: /(?:authorization|cookie)$/i,
  /** Options whose value is a credential although their name does not say so. apart: the value may be the next word; flags: short options clustered before it; only: with this word. */
  secretOptions: Object.freeze({
    curl: Object.freeze({ names: Object.freeze(['-u', '--user', '-U', '--proxy-user', '-b', '--cookie']), apart: true, flags: /^-[sSfLkvigjnN]+(?=[uUb])/ }),
    'redis-cli': Object.freeze({ names: Object.freeze(['-a']), apart: true }),
    docker: Object.freeze({ names: Object.freeze(['-p']), apart: true, only: 'login' }),
    sshpass: Object.freeze({ names: Object.freeze(['-p']), apart: true }),
    mysql: Object.freeze({ names: Object.freeze(['-p']), apart: false }),
    mysqldump: Object.freeze({ names: Object.freeze(['-p']), apart: false }),
  }),
  /** A long run that is no credential: a separator line, or words joined by - or _ without a digit (a file name). */
  plainRun: /^(?:[^A-Za-z\d]+|(?=.*[-_])[^\d]+)$/,
  /** A masked value at least this long is masked wherever else the call holds it. */
  repeatChars: 8,
  /** Not the credential itself, so it stays visible: an Authorization scheme, and a variable the value is only named by. */
  authScheme: /^(?:bearer|basic|digest|token|negotiate|apikey|aws4-hmac-sha256)[ \t]+(?=\S)/i,
  variable: /^\$(?:\w+|\{\w+\})$/,
  quotes: '"\'',
  /** A value the shell runs: masking it would hide a command. */
  substitution: /`|\$\(/,
})

const isJson = (value) => { try { return JSON.stringify(value) !== undefined } catch { return false } }
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// ---------------------------------------------------------------- what a program does

/** Whether args hold one of the long options or short letters; a letter in takesValue ends its cluster (the rest is its value). */
const has = (args, letters, long = [], takesValue = '') => args.some((arg) => {
  if (arg.startsWith('--')) return long.some((name) => arg === name || arg.startsWith(name + '='))
  if (!arg.startsWith('-')) return false
  for (const letter of arg.slice(1)) {
    if (letters.includes(letter)) return true
    if (takesValue.includes(letter)) return false
  }
  return false
})
const operands = (args) => args.filter((arg) => !arg.startsWith('-'))
const oneOf = (...names) => (value) => names.includes(value)
/** git's arguments without its global options, so the first one left is the subcommand. */
const gitArgs = (args) => (args[0]?.startsWith('-') ? gitArgs(args.slice(['-C', '-c'].includes(args[0]) ? 2 : 1)) : args)
const gitDoes = (name, args, ...subcommands) => name === 'git' && subcommands.includes(gitArgs(args)[0])
const CURL_VALUES = 'XHoAuebmwKEQrzCDPtxUhcy'
function curlMethod(args) {
  const option = /^(?:-[sSfLkvigjnN]*X|--request=?)/
  const at = args.findIndex((arg) => option.test(arg))
  return at < 0 ? undefined : args[at].replace(option, '') || args[at + 1]
}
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
  [LABEL.upload, (name, args) => (name === 'curl' && (has(args, 'TFd', ['--upload-file', '--form', '--form-string', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--data-ascii', '--json'], CURL_VALUES)
      || !oneOf(undefined, 'GET', 'HEAD')(curlMethod(args)?.toUpperCase())))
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

/** Whether name, read in directory, is a path inside root as written. */
function isInside({ root, workdir }, name) {
  if (typeof name !== 'string' || name.startsWith('~')) return false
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

/** One program's findings: [label, span] each, and whether it was understood in full. */
function judgeProgram({ words, redirects }, place) {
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
    understood &&= labels.length > 0 ? own.every(({ plain }) => plain) : place !== undefined && own === words && onlyReads(place, own)
  }
  return { found, understood }
}

/** The findings of a command: judgeProgram's, over all of its programs. */
function judgeCommand(command, place) {
  const { programs, simple } = splitCommand(command)
  const judged = programs.map((program) => judgeProgram(program, place))
  return { found: judged.flatMap(({ found }) => found), understood: simple && programs.length > 0 && judged.every(({ understood }) => understood) }
}

function judgePatch(patch) {
  const headers = [...patch.matchAll(ASSESS.patch.header)].map((match) => ({ kind: match[1], start: match.index, end: match.index + match[0].length }))
  const labelled = headers.filter(({ kind }) => Object.hasOwn(ASSESS.patch.label, kind))
  return { headers, found: labelled.map(({ kind, ...at }) => [ASSESS.patch.label[kind], at]), understood: labelled.length > 0 && labelled.length === headers.length }
}

/** What the call does, by argument name: {field, found, understood}, or undefined for a tool this module does not know. */
function judgeCall(toolName, args, place) {
  const own = (name) => (typeof args[name] === 'string' ? args[name] : '')
  const command = Object.hasOwn(GRANT.commandArgument, toolName) ? GRANT.commandArgument[toolName] : undefined
  if (command !== undefined) {
    const { name, arguments: known } = ASSESS.oneShot
    const oneShot = toolName === name && typeof args[ASSESS.argument.description] === 'string' && ['undefined', 'string'].includes(typeof args[ASSESS.argument.workdir])
      && Object.keys(args).every((key) => known.includes(key))
    return { field: command, ...judgeCommand(own(command), oneShot ? place : undefined) }
  }
  if (toolName === ASSESS.patch.tool) return { field: ASSESS.patch.argument, ...judgePatch(own(ASSESS.patch.argument)) }
  const file = Object.hasOwn(ASSESS.fileTool, toolName) ? ASSESS.fileTool[toolName] : undefined
  if (file === undefined) return undefined
  const all = { start: 0, end: own(file.path).length }
  const found = [...(file.label === undefined ? [] : [[file.label, all]]), ...(ASSESS.sensitivePath.test(own(file.path)) ? [[LABEL.credential, all]] : [])]
  const reads = file.reads !== undefined && place !== undefined && (file.optional === true || own(file.path) !== '') && Object.entries(args).every(([key, value]) => (file.reads.includes(key) || ASSESS.notShown.includes(key))
    && (typeof value === 'number' || ASSESS.notShown.includes(key) || isInside(place, value)))
  return { field: file.path, found, understood: file.label !== undefined || reads }
}

// ---------------------------------------------------------------- masking

/** The credentials given as options or variables of a command: --token X, PGPASSWORD=X, and secretOptions' own. */
function optionSecrets(command) {
  return splitCommand(command).programs.flatMap(({ words }) => words.flatMap((word, index) => {
    const program = words.slice(0, index).map(({ text }) => ASSESS.secretOptions[path.basename(text)]).find((options) => options !== undefined)
    const next = words[index + 1]
    const apart = next === undefined ? [] : [{ start: next.start, end: next.end, name: word.start }]
    const [named, value] = [word.text.split('=', 1)[0], word.text.indexOf('=')]
    // Elsewhere name=value is data of the program (a form field): the shared rules mask its value alone.
    const sets = ASSESS.assignment.test(word.text) && words.slice(0, index).every(({ text }) => ASSESS.assignment.test(text) || ASSESS.assigns.includes(text) || text.startsWith('-'))
    if (word.text.startsWith('--') || sets) {
      if (value < 0 && (isCredentialName(named) || ASSESS.secretName.test(named))) return apart
      if (value >= 0 && ASSESS.secretName.test(named)) return [{ start: word.start + value + 1, end: word.end, name: word.start }]
    }
    if (program === undefined || (program.only !== undefined && !words.some(({ text }) => text === program.only))) return []
    const flags = program.flags?.exec(word.text)?.[0].length ?? 0
    const option = flags === 0 ? word.text : '-' + word.text.slice(flags)
    const name = program.names.find((candidate) => option === candidate || option.startsWith(candidate.startsWith('--') ? candidate + '=' : candidate))
    if (name === undefined) return []
    // From the word's start: its text has no quotes, so counting back from its end would show part of a quoted value.
    if (option !== name) return [{ start: word.start + flags + name.length - (flags === 0 ? 0 : 1) + (name.startsWith('--') ? 1 : 0), end: word.end }]
    return program.apart ? apart.map(({ start, end }) => ({ start, end })) : []
  }))
}

/**
 * A credential's span as the call shows it, or none. The shared rules mask a header or an unclosed value to the end of its
 * line, which in a call could cover the host it goes to or a whole second command. So a span ends at the quote its name was
 * opened with. `wide`: it still covers more than one value. `opaque`: it is that, or its name may as well say what the call
 * acts on. Either is masked all the same, but then the call cannot be shown.
 */
function fitted(text, span, words) {
  let { start, end } = span
  const quote = text[span.name - 1]
  if (ASSESS.quotes.includes(quote)) {
    const close = text.indexOf(quote, start)
    if (close >= 0) end = Math.min(end, close)
  }
  start += ASSESS.authScheme.exec(text.slice(start, end))?.[0].length ?? 0
  const value = text.slice(start, end)
  if (value === '' || ASSESS.variable.test(value)) return []
  const name = span.name === undefined ? undefined : text.slice(span.name, span.start).replace(/[\s:=>"'\\]+$/, '')
  const word = words?.find((candidate) => candidate.start <= start && end <= candidate.end)
  const bare = value.replace(/^["']|["']$/g, '')
  const spaced = /\s/.test(bare)
  const single = words === undefined ? !spaced
    : word !== undefined && !ASSESS.substitution.test(text.slice(start - 1, end + 1)) && !bare.startsWith('!') && (!spaced || ASSESS.header.test(name ?? ''))
  // A name the command holds twice may be a variable it uses further on, for anything, however it refers to it.
  const used = words !== undefined && name !== undefined && ASSESS.assignment.test(name + '=') && text.split(new RegExp('\\b' + name.replace(/\W/g, '') + '\\b')).length > 2
  return [{ start, end, wide: !single, opaque: !single || used || (name !== undefined && !ASSESS.clearName.test(name)) }]
}

/**
 * Every credential of text: `masks`, merged, whether one stands where a credential does, and whether one is `wide`. A run inside the session's own directory is
 * no secret: that directory is shown anyway.
 */
function secretsOf(text, { isCommand, root }) {
  const known = []
  for (let at = root ? text.indexOf(root) : -1; at >= 0; at = text.indexOf(root, at + root.length)) known.push({ start: at, end: at + root.length })
  const runs = privateSpans(text)
  const shapes = runs.filter((span) => span.opaque && !ASSESS.plainRun.test(text.slice(span.start, span.end))
    && !known.some(({ start, end }) => start <= span.start && span.end <= end))
  const more = ASSESS.secrets.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => {
    const [start, end] = match.indices.groups.secret
    return { start, end, ...(ASSESS.header.test(text.slice(match.index, start).replace(/[\s:]+$/, '')) ? { name: match.index } : {}) }
  }))
  const words = isCommand ? splitCommand(text).programs.flatMap((program) => [...program.words, ...program.redirects.map(({ target }) => target)]) : undefined
  const named = [...runs.filter((span) => !span.opaque), ...more, ...(isCommand ? optionSecrets(text) : [])].flatMap((span) => fitted(text, span, words))
  return { masks: mergeSpans([...shapes, ...named]), certain: named.length > 0, wide: named.some(({ wide }) => wide) }
}

/** text cut at every span's edge: a mask is one part without text, and a dangerous stretch between masks is marked. */
function partsOf(text, masks, dangers) {
  const parts = []
  const edges = [...new Set([0, text.length, ...[...masks, ...dangers].flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b)
  for (let index = 0; index + 1 < edges.length; index++) {
    const [from, to] = [edges[index], edges[index + 1]]
    const within = ({ start, end }) => start <= from && to <= end
    const mask = masks.find(within)
    if (mask !== undefined) {
      if (mask.start === from) parts.push({ mark: MARK.masked })
      continue
    }
    const mark = dangers.some(within) ? MARK.danger : undefined
    const last = parts.at(-1)
    if (last?.text !== undefined && last.mark === mark) last.text += text.slice(from, to)
    else parts.push({ text: text.slice(from, to), ...(mark === undefined ? {} : { mark }) })
  }
  return parts
}

/** The arguments as shown, with whether a credential, or something only looking like one, was masked in them. */
function shownFields(args, { isKnown, judged, isCommand, root }) {
  let credential = false
  let hidden = false
  const values = new Set()
  const read = Object.entries(args).filter(([name]) => !isKnown || !ASSESS.notShown.includes(name)).map(([name, value]) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
    const judgedField = name === judged?.field
    // Named as a credential, the argument is one; unless its name is unclear, or it holds more than one plain value.
    const plain = !isObject(value) && !Array.isArray(value) && !/\s|^!/.test(text) && !ASSESS.substitution.test(text)
    const { masks, certain, wide } = isCredentialName(name) && text !== '' ? { masks: [{ start: 0, end: text.length, opaque: !plain || !ASSESS.clearName.test(name) }], certain: true, wide: false }
      : secretsOf(text, { isCommand: isCommand && judgedField, root })
    const dangers = judgedField ? judged.found.map(([, at]) => at) : []
    credential ||= certain
    // What a file tool writes may hold any name and any long run; what the call acts on must stay readable, and no mask may cover more than a value.
    const names = judged?.headers ?? [{ start: 0, end: text.length }]
    hidden ||= wide || (isKnown && !isCommand ? judgedField && masks.some((mask) => names.some((at) => mask.start < at.end && at.start < mask.end))
      : (!isKnown || judgedField) && masks.some(({ opaque }) => opaque))
    for (const mask of masks) if (mask.end - mask.start >= ASSESS.repeatChars) values.add(text.slice(mask.start, mask.end))
    return { name, text, masks, dangers }
  })
  const fields = read.map(({ name, text, masks, dangers }) => {
    // The same value elsewhere is masked too, but there it may be what the call acts on.
    const repeats = [...values].flatMap((value) => {
      const found = []
      for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) if (!masks.some(({ start, end }) => start <= at && at + value.length <= end)) found.push({ start: at, end: at + value.length })
      return found
    })
    hidden ||= repeats.length > 0
    return { name, parts: partsOf(text, mergeSpans([...masks, ...repeats]), dangers) }
  })
  return { fields, credential, hidden }
}

/**
 * @param {object} call
 * @param {string} call.toolName
 * @param {{status: string, value: unknown}} call.args call-log.js argumentsOf
 * @param {string} [call.mode] the sandbox mode the asking session runs in
 * @param {string} [call.root] the asking session's directory, when its calls run on this machine
 * @param {{id: string, cwd: string}} [call.host] the other machine they run on, and the directory there; nothing on it can be told to be low
 * @param {string} [call.reason] the reason DSH states for the request
 * @returns the ASSESSMENT object of the request (mcp-schema shapes.js assessment)
 */
export function assessCall(call) {
  const { toolName, args, mode, root, host, reason } = call ?? {}
  const complete = args?.status === ARGUMENTS_STATUS.complete && isObject(args.value) && isJson(args.value)
  const value = complete ? args.value : {}
  const requestedMode = typeof value[ASSESS.argument.mode] === 'string' ? value[ASSESS.argument.mode] : undefined
  const isKnown = Object.hasOwn(GRANT.commandArgument, toolName) || Object.hasOwn(ASSESS.fileTool, toolName) || toolName === ASSESS.patch.tool
  const asked = isKnown && typeof value[ASSESS.argument.workdir] === 'string' ? value[ASSESS.argument.workdir] : undefined
  const hasRoot = typeof root === 'string' && path.isAbsolute(root)
  const workdir = host !== undefined ? `${host.id}:${path.posix.resolve(host.cwd, asked ?? '')}` : hasRoot ? path.resolve(root, asked ?? '') : asked !== undefined && path.isAbsolute(asked) ? asked : undefined
  const fullAccess = [mode, requestedMode].includes(GRANT.fullAccess.mode) || (typeof reason === 'string' && reason.startsWith(ASSESS.fullAccessReason))
  // Without a known mode and place nothing can be called harmless.
  const place = ASSESS.modes.includes(mode) && (requestedMode === undefined || ASSESS.modes.includes(requestedMode)) && hasRoot && isInside({ root, workdir }, workdir) ? { root, workdir } : undefined
  const judged = complete ? judgeCall(toolName, value, place) : undefined
  const { fields, credential, hidden } = shownFields(value, { isKnown, judged, isCommand: Object.hasOwn(GRANT.commandArgument, toolName), root: hasRoot ? root : undefined })
  const workdirMasked = asked !== undefined && secretsOf(workdir ?? asked, { isCommand: false, root }).masks.length > 0

  const found = new Set((judged?.found ?? []).map(([label]) => label))
  if (fullAccess) found.add(LABEL.fullAccess)
  if (credential) found.add(LABEL.credential)
  const certain = found.size > 0
  if (judged?.understood !== true || hidden || workdirMasked) found.add(LABEL.unknown)
  const blocked = !complete ? BLOCKED.incomplete : hidden || workdirMasked ? BLOCKED.hidden : undefined
  return Object.freeze({
    risk: certain ? RISK.high : found.size > 0 ? RISK.unknown : RISK.low,
    labels: Object.values(LABEL).filter((label) => found.has(label)),
    ...(typeof mode === 'string' ? { mode } : {}), ...(requestedMode === undefined ? {} : { requestedMode }),
    ...(workdir === undefined ? {} : { workdir: workdirMasked ? redact(workdir) : workdir }),
    fields, ...(blocked === undefined ? {} : { blocked }),
  })
}
