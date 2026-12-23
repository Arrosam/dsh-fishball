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
  /** The one-shot bash tool, and its arguments. DSH's persistent shell has the same name but no description: its state is unknown. */
  oneShot: Object.freeze({ name: 'bash', arguments: Object.freeze(['command', 'description', 'justification', 'timeoutMs', 'workdir', 'run_in_background', 'sandbox_permissions']) }),
  /** DSH's file tools: the path argument, and either the arguments of one that only reads or what one that writes does. */
  fileTool: Object.freeze({
    read: Object.freeze({ path: 'file_path', reads: Object.freeze(['file_path', 'offset', 'limit']) }),
    read_image: Object.freeze({ path: 'file_path', reads: Object.freeze(['file_path']) }),
    glob: Object.freeze({ path: 'path', reads: Object.freeze(['path', 'pattern']) }),
    write: Object.freeze({ path: 'file_path', label: LABEL.overwrite }),
    edit: Object.freeze({ path: 'file_path', label: LABEL.overwrite }),
  }),
  patch: Object.freeze({ tool: 'apply_patch', argument: 'input', header: /^\*\*\* (Add|Delete|Update) File: .*$/gm, label: Object.freeze({ Delete: LABEL.delete, Update: LABEL.overwrite }) }),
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
  /** Credentials the shared rules do not see, as the group secret. */
  secrets: Object.freeze([/\b[a-z][a-z\d+.-]*:\/\/(?<secret>[^\s/@"'?#]+)@/dgi, /\bcookie:[ \t]*(?<secret>[^"'\r\n]+)/dgi]),
  /** Options whose value is a credential although their name does not say so. apart: the value may be the next word. */
  secretOptions: Object.freeze({
    curl: Object.freeze({ names: Object.freeze(['-u', '--user', '-b', '--cookie']), apart: true }),
    sshpass: Object.freeze({ names: Object.freeze(['-p']), apart: true }),
    mysql: Object.freeze({ names: Object.freeze(['-p']), apart: false }),
    mysqldump: Object.freeze({ names: Object.freeze(['-p']), apart: false }),
  }),
  /** A long run of punctuation (a separator line) is no credential, whatever its length. */
  alphanumeric: /[A-Za-z\d]/,
  /** Not the credential itself, so it stays visible: an Authorization scheme, and a variable the value is only named by. */
  authScheme: /^(?:bearer|basic|digest|token|negotiate|apikey|aws4-hmac-sha256)[ \t]+(?=\S)/i,
  variable: /^\$(?:\w+|\{\w+\})$/,
  quotes: '"\'',
  /** An argument name that may be a credential or simply a key to press or look up. */
  unclearName: /^keys?$/i,
  /** A value the shell runs: masking it would hide a command. */
  substitution: /`|\$\(/,
})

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
/** git's arguments without its global options that take a value, so the first one left is the subcommand. */
const gitArgs = (args) => (['-C', '-c'].includes(args[0]) ? gitArgs(args.slice(2)) : args)
const gitDoes = (name, args, ...subcommands) => name === 'git' && subcommands.includes(gitArgs(args)[0])
const CURL_VALUES = 'XHoAuebmwKEQrzCDPtxUhcy'
function curlMethod(args) {
  const at = args.findIndex((arg) => /^(?:-X|--request)/.test(arg))
  if (at < 0) return undefined
  return args[at].replace(/^(?:-X|--request=?)/, '') || args[at + 1]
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
const HEREDOC = /^<<-?$/
// Bash splits words at these alone; any other white space is part of a word.
const BLANK = /[ \t]/
const WORD_END = /[ \t\n;&|<>()]/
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
        if (char === '"' && command[end] === '\\') end++
        else if (char === '"' && /[$`]/.test(command[end])) plain = false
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
      if (!JOINS.includes(operator)) simple = false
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
  return { programs: programs.filter(({ words, redirects }) => words.length + redirects.length > 0), simple }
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
  return { found: labelled.map(({ kind, ...at }) => [ASSESS.patch.label[kind], at]), understood: labelled.length > 0 && labelled.length === headers.length }
}

/** What the call does, by argument name: {field, found, understood}, or undefined for a tool this module does not know. */
function judgeCall(toolName, args, place) {
  const own = (name) => (typeof args[name] === 'string' ? args[name] : '')
  const command = Object.hasOwn(GRANT.commandArgument, toolName) ? GRANT.commandArgument[toolName] : undefined
  if (command !== undefined) {
    const { name, arguments: known } = ASSESS.oneShot
    const oneShot = toolName === name && typeof args[ASSESS.argument.description] === 'string' && Object.keys(args).every((key) => known.includes(key))
    return { field: command, ...judgeCommand(own(command), oneShot ? place : undefined) }
  }
  if (toolName === ASSESS.patch.tool) return { field: ASSESS.patch.argument, ...judgePatch(own(ASSESS.patch.argument)) }
  const file = Object.hasOwn(ASSESS.fileTool, toolName) ? ASSESS.fileTool[toolName] : undefined
  if (file === undefined) return undefined
  const all = { start: 0, end: own(file.path).length }
  const found = [...(file.label === undefined ? [] : [[file.label, all]]), ...(ASSESS.sensitivePath.test(own(file.path)) ? [[LABEL.credential, all]] : [])]
  const reads = file.reads !== undefined && place !== undefined && Object.entries(args).every(([key, value]) => (file.reads.includes(key) || ASSESS.notShown.includes(key))
    && (typeof value === 'number' || ASSESS.notShown.includes(key) || isInside(place, value)))
  return { field: file.path, found, understood: file.label !== undefined || reads }
}

// ---------------------------------------------------------------- masking

/** The credentials given as options of a command: --token X, and secretOptions' own. */
function optionSecrets(command) {
  return splitCommand(command).programs.flatMap(({ words }) => words.flatMap((word, index) => {
    const program = words.slice(0, index).map(({ text }) => ASSESS.secretOptions[path.basename(text)]).find((options) => options !== undefined)
    const next = words[index + 1]
    const apart = next === undefined ? [] : [{ start: next.start, end: next.end }]
    if (word.text.startsWith('--') && !word.text.includes('=') && isCredentialName(word.text)) return apart
    const name = program?.names.find((option) => word.text === option || word.text.startsWith(option.startsWith('--') ? option + '=' : option))
    if (name === undefined) return []
    if (word.text !== name) return [{ start: word.start + name.length + (name.startsWith('--') ? 1 : 0), end: word.end }]
    return program.apart ? apart : []
  }))
}

/**
 * A credential's span as the call shows it. The shared rules mask a header or an unclosed value to the end of its line,
 * which in a call could cover the host it goes to or a whole second command. So a span ends at the quote its name was
 * opened with, and one that still covers more than a single value is `opaque`: masked, and the call cannot be shown.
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
  if (ASSESS.variable.test(value)) return []
  const enclosed = ASSESS.quotes.includes(text[start - 1]) && text[end] === text[start - 1]
  const single = words === undefined ? enclosed || !/\s/.test(value) : words.some((word) => word.start <= start && end <= word.end) && !ASSESS.substitution.test(text.slice(start - 1, end))
  return [{ start, end, opaque: !single }]
}

/** Every credential of text, merged. A run inside the session's own directory is no secret: that directory is shown anyway. */
function secretsOf(text, { isCommand, root }) {
  const known = []
  for (let at = root ? text.indexOf(root) : -1; at >= 0; at = text.indexOf(root, at + root.length)) known.push({ start: at, end: at + root.length })
  const runs = privateSpans(text)
  const opaque = runs.filter((span) => span.opaque && ASSESS.alphanumeric.test(text.slice(span.start, span.end))
    && !known.some(({ start, end }) => start <= span.start && span.end <= end))
  const more = ASSESS.secrets.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => {
    const [start, end] = match.indices.groups.secret
    return { start, end, name: match.index }
  }))
  const words = isCommand ? splitCommand(text).programs.flatMap((program) => [...program.words, ...program.redirects.map(({ target }) => target)]) : undefined
  const named = [...runs.filter((span) => !span.opaque), ...more, ...(isCommand ? optionSecrets(text) : [])]
  return mergeSpans([...opaque, ...named.flatMap((span) => fitted(text, span, words))])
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
  const fields = Object.entries(args).filter(([name]) => !isKnown || !ASSESS.notShown.includes(name)).map(([name, value]) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
    const judgedField = name === judged?.field
    const masks = isCredentialName(name) && text !== '' ? [{ start: 0, end: text.length, opaque: ASSESS.unclearName.test(name) }] : secretsOf(text, { isCommand: isCommand && judgedField, root })
    credential ||= masks.some(({ opaque }) => !opaque)
    // What a file tool writes may hold any long run; only what the call acts on must stay readable.
    hidden ||= (!isKnown || judgedField) && masks.some(({ opaque, start }) => opaque && (name !== ASSESS.patch.argument || judged.found.some(([, at]) => at.start <= start && start < at.end)))
    return { name, parts: partsOf(text, masks, judgedField ? judged.found.map(([, at]) => at) : []) }
  })
  return { fields, credential, hidden }
}

/**
 * @param {object} call
 * @param {string} call.toolName
 * @param {{status: string, value: unknown}} call.args call-log.js argumentsOf
 * @param {string} [call.mode] the sandbox mode the asking session runs in
 * @param {string} [call.root] the asking session's directory
 * @param {string} [call.reason] the reason DSH states for the request
 * @returns the ASSESSMENT object of the request (mcp-schema shapes.js assessment)
 */
export function assessCall({ toolName, args, mode, root, reason }) {
  const complete = args?.status === ARGUMENTS_STATUS.complete && isObject(args.value)
  const value = complete ? args.value : {}
  const requestedMode = typeof value[ASSESS.argument.mode] === 'string' ? value[ASSESS.argument.mode] : undefined
  const isKnown = Object.hasOwn(GRANT.commandArgument, toolName) || Object.hasOwn(ASSESS.fileTool, toolName) || toolName === ASSESS.patch.tool
  const asked = isKnown && typeof value[ASSESS.argument.workdir] === 'string' ? value[ASSESS.argument.workdir] : undefined
  const hasRoot = typeof root === 'string' && path.isAbsolute(root)
  const workdir = hasRoot ? path.resolve(root, asked ?? '') : asked !== undefined && path.isAbsolute(asked) ? asked : undefined
  const fullAccess = [mode, requestedMode].includes(GRANT.fullAccess.mode) || (typeof reason === 'string' && reason.startsWith(ASSESS.fullAccessReason))
  // Without a known place nothing can be called harmless.
  const place = !fullAccess && typeof mode === 'string' && hasRoot && isInside({ root, workdir }, workdir) ? { root, workdir } : undefined
  const judged = complete ? judgeCall(toolName, value, place) : undefined
  const { fields, credential, hidden } = shownFields(value, { isKnown, judged, isCommand: Object.hasOwn(GRANT.commandArgument, toolName), root: hasRoot ? root : undefined })
  const workdirMasked = asked !== undefined && secretsOf(workdir ?? asked, { isCommand: false, root }).length > 0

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
