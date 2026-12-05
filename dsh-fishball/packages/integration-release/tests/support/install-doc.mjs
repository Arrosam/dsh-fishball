/**
 * INSTALL.md read as a user reads it: its fenced blocks and the documented add command, parsed word
 * by word (the two forms scripts/release/document-tools.mjs writes), with every operand classified.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { INSTALL_DOC, RELEASE, RELEASED, VERSION, tarballName } from '../constants.mjs'
import { show } from './report.mjs'

export function fencedBlocks(lines) {
  const blocks = []
  let open = null
  lines.forEach((line, i) => {
    if (!INSTALL_DOC.fence.test(line)) return
    if (open === null) { open = i; return }
    blocks.push({ open, close: i, lines: lines.slice(open + 1, i) })
    open = null
  })
  return blocks
}
/**
 * The documented `dsh plugin --profile web add …` command of `line`, every word after `add`
 * classified: { specs: [{name, version|null, raw}], tarballs: [basename], options:
 * [name] }; null when the line holds no add command. Unsupported syntax (another option, an
 * unbalanced quote, a shell operator, an unreadable operand) throws rather than being skipped, so no
 * operand can escape the release checks.
 */
export function addCommand(line) {
  const at = INSTALL_DOC.addCommand.exec(line)
  if (at === null) return null
  const rest = line.slice(at.index + at[0].length)
  const refuse = (why) => { throw new Error(`unsupported add command (${why}): ${line}`) }
  if (rest.split(INSTALL_DOC.quote).length % 2 === 0) refuse('unbalanced quote')
  if (INSTALL_DOC.operator.test(rest.replace(INSTALL_DOC.quoted, ''))) refuse('shell operator')
  const command = { specs: [], tarballs: [], options: [] }
  for (const raw of (rest.match(INSTALL_DOC.word) ?? []).map((w) => w.replaceAll(INSTALL_DOC.quote, ''))) {
    if (raw.startsWith(INSTALL_DOC.optionStart)) {
      const name = raw.split(INSTALL_DOC.optionValue)[0]
      if (!INSTALL_DOC.options.includes(name)) refuse('option ' + name)
      command.options.push(name)
    } else if (raw.endsWith(RELEASE.tarballSuffix)) {
      // The documented offline form adds tarballs of the release folder itself, never from elsewhere.
      if (path.posix.dirname(raw) !== INSTALL_DOC.releaseFolder) refuse('tarball outside the release folder ' + raw)
      command.tarballs.push(path.posix.basename(raw))
    }
    else {
      const spec = INSTALL_DOC.spec.exec(raw) ?? refuse('operand ' + raw)
      command.specs.push({ name: spec[1], version: spec[2] ?? null, raw })
    }
  }
  return command
}
/** True when `command` adds exactly `names`' tarballs (offline form) or `names` at VERSION (online form), in order, and nothing else. */
const addsExactly = (command, names, offline) => command !== null && (offline
  ? command.specs.length === 0 && show(command.tarballs) === show(names.map(tarballName))
  : command.tarballs.length === 0 && show(command.specs.map((s) => [s.name, s.version])) === show(names.map((n) => [n, VERSION])))
/** The one fenced block with an add line of exactly `names`' tarballs, in order. */
export function offlineBlock(lines, names) {
  const found = fencedBlocks(lines).filter((b) => b.lines.some((l) => addsExactly(addCommand(l), names, true)))
  assert.equal(found.length, 1, `${RELEASE.install} has ${found.length} fenced blocks adding exactly ${show(names.map(tarballName))} (one expected)`)
  return found[0]
}
/** The first add line naming exactly `names` as `<name>@VERSION`, in order, with no tarball; -1 when none. */
export const onlineLineIndex = (lines, names) => lines.findIndex((l) => addsExactly(addCommand(l), names, false))
/**
 * The add commands of a fenced block's lines. A line that calls `dsh … add` in any other form throws:
 * the block is run as written, so an add the parser cannot read would install unchecked.
 */
export function blockAddCommands(lines) {
  return lines.flatMap((line) => {
    const command = addCommand(line)
    if (command === null && INSTALL_DOC.anyDshAdd.test(line)) throw new Error('unsupported add command (not the documented form): ' + line)
    return command === null ? [] : [command]
  })
}
/** Every operand of a fenced add line that is not a released package at VERSION (a spec as written, a tarball by its basename). */
export function unreleasedAddOperands(lines) {
  const released = new Set(RELEASED.map(tarballName))
  return fencedBlocks(lines).flatMap((b) => blockAddCommands(b.lines)).flatMap((c) => [
    ...c.specs.filter((s) => !RELEASED.includes(s.name) || s.version !== VERSION).map((s) => s.raw),
    ...c.tarballs.filter((t) => !released.has(t)),
  ])
}
