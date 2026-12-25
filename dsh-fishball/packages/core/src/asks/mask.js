/**
 * Secret masking for a task session's own permission request (own-permissions.js): what its manager reads and its card shows.
 * A copy of dsh-connector-shared's redact.js, as dsh-instance keeps its own: core imports no connector code. It differs in
 * one rule: an opaque run counts only when one unbroken part of it looks random (`opaquePart`), since here a masked part
 * makes the request one nobody can allow, and a long file name is no secret.
 */

/**
 * Secret shapes masked before a line reaches disk or a contributed-tool reply. The child never
 * prints its bearer or the control secret on purpose; these are defence in depth for a library or
 * crash that prints one (R-FIX-REDACT):
 * - a value assigned (`:` or `=`, or `=>` after a quoted name) to a credential name, whether the name is bare, quoted or an
 *   escaped JSON key, in any case style (`apiKey`, `client_secret`, `X-Api-Key`). The whole value
 *   is masked whatever its length: a complete quoted string (escapes honoured), a whole JSON
 *   container, an Authorization value's scheme and credential through the end of the line, or one
 *   bare run (with its credential when the run is a Bearer / Basic scheme);
 * - a standalone `Bearer <credential>`;
 * - any long opaque run (the bearer and the control secret are 64 hex characters, API keys are
 *   long word runs). The run excludes '/' and '.' so file paths in stack traces stay readable.
 * A one-component name such as `APIKEY` is not split, so only the opaque-run rule covers its value.
 */
const REDACTION = Object.freeze({
  // A name, then its separator. An escaped JSON key (\"apiKey\") is tried before a plain quoted one.
  // A bare name may only start where no name character precedes it, and the atomic (?=(…))\k<bare>
  // stops it backtracking, so a long dotted run is scanned once rather than once per suffix.
  // `=>` is util.inspect's Map entry separator (Map(1) { 'password' => 'hunter2' }), which always
  // quotes a string key; after a bare name it is an arrow function (`keys.forEach(token => {` in a
  // crash's source line), whose body must not be read as a credential container.
  assignment: /(?:(?<name>\\"[\w .-]+\\"|"[\w .-]+"|'[\w .-]+')[ \t]*(?:=>|[:=])|(?<![\w.-])(?=(?<bare>[\w.-]+))\k<bare>[ \t]*(?::|=(?!>)))[ \t]*/g,
  // Name components: split acronyms and camelCase (DSHAgentToken → DSH_Agent_Token), then delimiters.
  nameAcronymBoundary: /([A-Z])([A-Z][a-z])/g,
  nameCamelBoundary: /([a-z0-9])([A-Z])/g,
  nameBoundary: '$1_$2',
  nameSeparators: /[^a-z0-9]+/,
  // Complete components only: `monkey`, `tokenizer` and `passwordless` are not credentials.
  sensitiveComponent: /^(?:token|key|secret|password|credential|authorization)s?$/,
  // An Authorization value is a scheme, known or not, and its credential: both are masked to the
  // line's end, since Basic / Digest credentials hold separators no bare run would reach past.
  authorizationComponent: /^authorization$/,
  bareValue: /^[^\s"',;&]+/,
  schemeValue: /^(?:bearer|basic)[ \t]+[^\s"',;&]+/i,
  // Spaces and tabs only, as schemeValue: a bare `bearer` at a line's end must not mask the next line.
  bearer: /\bbearer[ \t]+(?<credential>[^\s"',;]+)/dgi,
  opaqueRun: /[A-Za-z0-9_+=-]{32,}/g,
  opaquePart: /[A-Za-z0-9]{20,}/g, digit: /\d/, letter: /[A-Za-z]/,
  // util.inspect prints a string holding both ' and " in backticks.
  quotes: '"\'`',
  escape: '\\',
  escapedQuoteLength: 2,
  containerOpen: '[{',
  containerClose: ']}',
  // Inside an escaped JSON string the text's own raw '"' ends that string, so it ends the container.
  enclosingQuote: '"',
  lineEnd: /[\r\n]/,
  lineEndOrText: /[\r\n]|$/,
})

/** The lower-case components of a credential name, whatever its quoting and case style. */
const nameComponents = (name) => name.replace(REDACTION.nameAcronymBoundary, REDACTION.nameBoundary)
  .replace(REDACTION.nameCamelBoundary, REDACTION.nameBoundary).toLowerCase()
  .split(REDACTION.nameSeparators).filter(Boolean)

/** The index where the physical line holding `from` ends (its \r / \n, or the text's end). */
const lineEnd = (text, from) => from + text.slice(from).search(REDACTION.lineEndOrText)

/**
 * The end of a quoted value's contents (the index of its closing delimiter), or of its line when
 * unterminated, so a cut-off credential is still masked whole. `escaped` reads the contents of an
 * escaped JSON string (\"…\"): every raw `\X` pair is the character X, so \" closes it and \\\"
 * is an escaped quote inside it.
 */
function quotedEnd(text, from, quote, escaped) {
  const read = (at) => (escaped && text[at] === REDACTION.escape ? [text[at + 1], at + 2] : [text[at], at + 1])
  const endsLine = (char) => char === undefined || REDACTION.lineEnd.test(char)
  let at = from
  while (at < text.length) {
    const [char, next] = read(at)
    if (char === quote) return at
    if (endsLine(char)) break
    // An escape takes the next character with it, unless that ends the line: the value ends there.
    const [escapedChar, afterEscaped] = char === REDACTION.escape ? read(next) : []
    if (char === REDACTION.escape && endsLine(escapedChar)) { at = next; break }
    at = afterEscaped ?? next
  }
  return lineEnd(text, Math.min(at, text.length))
}

/** True when an escaped quote (\" or \') starts at `at`. */
const escapedQuoteAt = (text, at) => text[at] === REDACTION.escape && REDACTION.quotes.includes(text[at + 1])

/**
 * The end (exclusive) of the balanced [ / { container at `from`; an unbalanced one runs to the
 * text's end. Any quote that closes on its line
 * opens a string, so a bracket inside one (util.inspect prints '…' strings) cannot close the
 * container early. A quote that does not close on its line (`don't`, `can't`) is an ordinary
 * character: skipping its line could hide the bracket that closes the container and mask every later
 * line. A quote still open at the text's end (a cut-off line) stays a string, so a bracket inside a
 * cut-off secret cannot end the mask early.
 * `escaped` reads a container inside an escaped JSON string, whose strings are \"…\" and which ends
 * at that enclosing string's raw '"'. `unclosedUntil` is the text's memo of quotes found unclosed.
 */
function containerScan(text, from, escaped, unclosedUntil) {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    const char = text[at]
    if (escaped && escapedQuoteAt(text, at)) {
      at = quotedEnd(text, at + REDACTION.escapedQuoteLength, text[at + 1], true)
      // Stopped on a raw '"' (the enclosing string ends), a closing \" pair (step onto its quote) or
      // a line end (left for the loop to step past).
      if (text[at] === REDACTION.enclosingQuote) return at
      if (text[at] === REDACTION.escape) at++
    } else if (escaped && char === REDACTION.enclosingQuote) return at
    // Outside a string an escape takes the next character with it: an escaped quote opens none.
    else if (!escaped && char === REDACTION.escape) at++
    else if (!escaped && REDACTION.quotes.includes(char) && !(unclosedUntil[char] > at)) {
      const close = quotedEnd(text, at + 1, char, false)
      if (text[close] === char || close === text.length) at = close
      else unclosedUntil[char] = close
    } else if (REDACTION.containerOpen.includes(char)) depth++
    else if (REDACTION.containerClose.includes(char) && --depth === 0) return at + 1
  }
  return text.length
}

/**
 * The private span of the value that starts at `from` after a credential name, or null when it is
 * empty. `escaped`: the name was an escaped JSON key, so the value is inside an escaped JSON string.
 * `unclosedUntil`: the text's unclosed-quote memo (privateSpans).
 */
function valueSpan(text, from, components, escaped, unclosedUntil) {
  const span = (start, end) => (end > start ? { start, end } : null)
  const first = text[from]
  const escapedQuote = escapedQuoteAt(text, from)
  if (escapedQuote || REDACTION.quotes.includes(first)) {
    const start = from + (escapedQuote ? REDACTION.escapedQuoteLength : 1)
    return span(start, quotedEnd(text, start, text[start - 1], escapedQuote))
  }
  if (REDACTION.containerOpen.includes(first)) return span(from, containerScan(text, from, escaped, unclosedUntil))
  if (components.some((c) => REDACTION.authorizationComponent.test(c))) return span(from, lineEnd(text, from))
  const rest = text.slice(from)
  const run = rest.match(REDACTION.schemeValue) ?? rest.match(REDACTION.bareValue)
  return run ? span(from, from + run[0].length) : null
}

/** Every private span of `text`, all found on the original text, so no mask can hide or create syntax. */
function privateSpans(text) {
  const assignments = []
  // Resume after each masked value: a name inside it is masked already, and rescanning every
  // nested `password=[` of an unbalanced value to the text's end would be quadratic.
  const assignment = new RegExp(REDACTION.assignment)
  // Each quote character's last line end found unclosed, shared by every container of the text:
  // whether a quote closes on its line depends on the text alone, and a later same quote before
  // that line end cannot close either. One memo per text keeps every container scan together linear.
  const unclosedUntil = {}
  for (let match = assignment.exec(text); match; match = assignment.exec(text)) {
    const name = match.groups.name ?? match.groups.bare
    const components = nameComponents(name)
    if (!components.some((c) => REDACTION.sensitiveComponent.test(c))) continue
    const span = valueSpan(text, match.index + match[0].length, components, name.startsWith(REDACTION.escape), unclosedUntil)
    if (span) {
      assignments.push(span)
      assignment.lastIndex = span.end
    }
  }
  const bearers = [...text.matchAll(REDACTION.bearer)].map((match) => {
    const [start, end] = match.indices.groups.credential
    return { start, end }
  })
  const opaque = (run) => (run.match(REDACTION.opaquePart) ?? []).some((part) => REDACTION.digit.test(part) && REDACTION.letter.test(part))
  const runs = [...text.matchAll(REDACTION.opaqueRun)].filter(([run]) => opaque(run)).map((match) => ({ start: match.index, end: match.index + match[0].length }))
  return [...assignments, ...bearers, ...runs].sort((a, b) => a.start - b.start || b.end - a.end)
}

/** `text` in order as `{text}` and `{masked: true}` parts; overlapping or touching private spans are one masked part. */
export function maskedParts(text) {
  const parts = []
  let cursor = 0
  for (const { start, end } of privateSpans(text)) {
    if (start > cursor) parts.push({ text: text.slice(cursor, start) })
    if (end > cursor && parts.at(-1)?.masked !== true) parts.push({ masked: true })
    cursor = Math.max(cursor, end)
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) })
  return parts
}
