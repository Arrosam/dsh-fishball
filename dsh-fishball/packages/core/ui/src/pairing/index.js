/**
 * A target's pairing view model (MULTI-3, drawn in that target's sidebar details; first R-FIX-FUI's
 * pairing card; F-PAIR; R-ID-07, R-ID-10, R-NAME-03, R-NAME-08; AUTH-ST-03, NAME-DT-03). Pure: it
 * turns one target's pairing view (`TargetView.pairing`, K3a `UiPairingView`) into the lines, the confirmation and the choices fishball-ui
 * draws in the target's sidebar details (client.strip.js; src/status/index.js passes each target's
 * `pairing`). It reads core's words from `fishball-shared/ui-seam`, never from core.
 *
 * - warn-match: the warning naming the bound pair and when it was last seen, the box "No other
 *   Fishball or agent uses this id with this token", and Continue / Use a new token and a new id;
 * - warn-mismatch: the warning, and Use a new token;
 * - need-token, need-id, id-mismatch: one line saying what core needs; the user acts in core's
 *   settings (a new token or id), so there is no choice;
 * - a name refusal (`nameIssue`, any state): one more line, with the name in use.
 * unpaired and paired without a name refusal, or no core: nothing to draw (no lines).
 * A nameless principal reads as core labels it, `ID: <id>` (`inUse.prefix`, R-NAME-08); the card's
 * lines are plain text, so its bold prefix is not drawn there.
 */
import { SEAM_PAIRING } from 'fishball-shared/ui-seam'
import { viewLine } from '../view-line.js'
import { PAIRING_DEFAULT_LANG, PAIRING_TEXT } from './text.js'

export { PAIRING_DEFAULT_LANG, PAIRING_TEXT } from './text.js'

const { state: STATE, choice: CHOICE, nameRefusal: NAME_REFUSAL } = SEAM_PAIRING

/**
 * How a time is written in a warning: the date in DSH's medium style and the time in its short style,
 * in the copy's locale and the reader's time zone.
 */
const TIME_STYLE = Object.freeze({ dateStyle: 'medium', timeStyle: 'short' })
/** Between a name refusal and the name in use. */
const SENTENCE_GAP = ' '
/** Line copy by state. Warnings also take the principal and last-seen time, and allow choices. */
const STATE_LINE = Object.freeze({
  [STATE.warnMatch]: { text: 'warnMatch', warning: true, confirm: 'confirm', confirms: CHOICE.continue },
  [STATE.warnMismatch]: { text: 'warnMismatch', warning: true, confirms: null },
  [STATE.needToken]: { text: 'needToken' },
  [STATE.needId]: { text: 'needId' },
  [STATE.idMismatch]: { text: 'idMismatch' },
})
/** Each choice's label key, in the copy. */
const CHOICE_LABEL = Object.freeze({ [CHOICE.continue]: 'continue', [CHOICE.newTokenAndId]: 'newTokenAndId', [CHOICE.newToken]: 'newToken' })
const NAME_TEXT = Object.freeze({ [NAME_REFUSAL.nameTaken]: 'nameTaken', [NAME_REFUSAL.nameInvalid]: 'nameInvalid' })

const isName = (label) => typeof label?.name === 'string'
/** A principal as core labels it (`principalLabel`, R-NAME-08): its name, or its prefix and id. */
const labelText = (label) => (isName(label) ? label.name : `${label?.prefix ?? ''}${label?.id ?? ''}`)

/** `epochMs` in `locale` and `timeZone`; an unknown zone reads as the process's own. */
function formatTime(epochMs, locale, timeZone) {
  try {
    return new Intl.DateTimeFormat(locale, { ...TIME_STYLE, timeZone }).format(epochMs)
  } catch {
    return new Intl.DateTimeFormat(locale, TIME_STYLE).format(epochMs)
  }
}

function warningText(view, format, text, timeZone) {
  const warning = view.warning ?? {}
  const name = labelText(warning.inUse)
  const lastSeen = Number.isFinite(warning.lastSeenAt) ? formatTime(warning.lastSeenAt, text.locale, timeZone) : text.neverSeen
  return format(name, lastSeen)
}

function nameLine(issue, text) {
  const key = NAME_TEXT[issue?.code]
  if (key === undefined) return null
  const inUse = isName(issue.inUse) ? text.nameInUse(issue.inUse.name) : text.nameless(issue.inUse?.id)
  return viewLine(issue.code, text[key] + SENTENCE_GAP + inUse)
}

/**
 * @param {object | undefined} view core's `pairing.state()`, or undefined without core
 * @param {string} [lang] `en` or `zh`; any other value draws `en`
 * @param {string} [timeZone] the reader's IANA time zone for the last-seen time
 * @returns {{state: string | null, key: string, title: string, lines: ReadonlyArray<{kind: string, text: string}>,
 *   confirm: string | null, choices: ReadonlyArray<{choice: string, label: string, needsConfirm: boolean}>, failed: string}}
 *   `key` names this warning: it changes whenever core's view does (another state, bound pair,
 *   name refusal), so a drawn box ticked for one warning is never carried into the next.
 */
export function pairingView(view, lang = PAIRING_DEFAULT_LANG, timeZone = undefined) {
  const text = PAIRING_TEXT[lang] ?? PAIRING_TEXT[PAIRING_DEFAULT_LANG]
  const state = typeof view?.state === 'string' ? view.state : null
  const rule = Object.hasOwn(STATE_LINE, state) ? STATE_LINE[state] : undefined
  const lines = []
  if (rule) {
    const copy = text[rule.text]
    lines.push(viewLine(state, rule.warning ? warningText(view, copy, text, timeZone) : copy))
  }
  const name = nameLine(view?.nameIssue, text)
  if (name !== null) lines.push(name)
  // Only the choices core offers now, and only those this card can name.
  const choices = !rule?.warning ? [] : (view.choices ?? []).filter((choice) => Object.hasOwn(CHOICE_LABEL, choice))
    .map((choice) => Object.freeze({ choice, label: text[CHOICE_LABEL[choice]], needsConfirm: choice === rule.confirms }))
  return Object.freeze({
    state,
    key: JSON.stringify([state, view?.warning ?? null, view?.nameIssue ?? null]),
    title: text.title,
    lines: Object.freeze(lines),
    confirm: rule?.confirm === undefined ? null : text[rule.confirm],
    choices: Object.freeze(choices),
    failed: text.chooseFailed,
  })
}
