/**
 * Credential masking for a task session's own permission request (own-permissions.js): what its manager reads and its card
 * shows. A copy of the masking part of the connector's domain/assess.js (core imports no connector code), so the same call
 * hides the same values on both kinds of approval card. Left out: telling a masked value that is certainly data from one
 * that hides what the call does. Here every masked part counts as hiding, so nobody can allow the call.
 */
import path from 'node:path'

const ASSESS = Object.freeze({
  descriptor: /^(?:\d+|-)$/,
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
  /** Words alone, in a file or a program: a label, a type or a placeholder. Shown, so nothing hides behind them. */
  words: /^[\p{L}\s.,!?:'"-]*$/u,
  /** A masked value at least this long is masked wherever else the call holds it. */
  repeatChars: 8,
})

// ---------------------------------------------------------------- splitting a command

const OPERATOR = /&>>?|<<-?(?!<)|<<<|>>|>\||>&|<&|<>|&&|\|\||\|&|[;&|<>()\n]/y
const REDIRECT = Object.freeze({ all: /^(?:&>|[<>])/ })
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

/** What each tool argument that is not data holds, by tool and argument name. */
const KIND = Object.freeze({ bash: Object.freeze({ command: TEXT.command }), pwsh: Object.freeze({ command: TEXT.program }), run_code: Object.freeze({ code: TEXT.program }) })

/** The credentials of one argument's text, each a span; `name`: the argument's, which may itself name a credential. */
function spansOf(name, text, kind) {
  if (isCredential(name)) return text === '' ? [] : [{ start: 0, end: text.length }]
  const at = (pattern, start) => { pattern.lastIndex = start; return pattern.test(text) }
  const command = kind === TEXT.data ? undefined : splitCommand(text)
  return [...credentialsOf(text, kind, command?.programs.flatMap(({ words }) => words)), ...(command === undefined ? [] : optionCredentials(command))].filter(({ start, end }) => {
    const value = text.slice(start, end)
    return end > start && !ASSESS.plain.test(value) && !(kind !== TEXT.command && ASSESS.words.test(value)) && !at(ASSESS.names, start) && !at(ASSESS.computes, start)
  })
}

/** `text` in order as `{text}` and `{masked: true}` parts. */
function partsOf(text, masks) {
  const parts = []
  let at = 0
  for (const { start, end } of masks) {
    if (start > at) parts.push({ text: text.slice(at, start) })
    parts.push({ masked: true })
    at = end
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}

/**
 * Texts that belong together (a call's arguments and the reason given for it), each `{name, text}`, as `{name, parts}`:
 * a value found to be a credential in one is masked wherever else it stands.
 */
export function maskedTexts(toolName, texts) {
  const read = texts.map(({ name, text }) => ({ name, text, spans: spansOf(name, text, KIND[toolName]?.[name] ?? TEXT.data) }))
  const values = new Set(read.flatMap(({ text, spans }) => spans.map(({ start, end }) => text.slice(start, end)).filter((value) => value.length >= ASSESS.repeatChars)))
  return read.map(({ name, text, spans }) => {
    const masks = [...spans]
    for (const value of values) for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) masks.push({ start: at, end: at + value.length })
    return { name, parts: partsOf(text, merged(masks)) }
  })
}
