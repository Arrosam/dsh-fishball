/**
 * DSH agent presets for the managing agent (SESSION-PRESETS): what `presets_list` lists and the
 * check of `session_start`'s `preset`. Both read DSH's own registry (dsh-agent-preset-registry
 * `agentPresets`, an optional host service: a profile without dsh-web-app's preset roster has
 * none) at call time and keep nothing, so a listed usable id is one session_start accepts.
 *
 * A preset composes a session's plugins (persona, tools, prompt sections, skills, policies). It
 * names no model or reasoning effort: the session's model is DSH's default, or session_start's
 * explicit model and reasoningEffort, which the port applies after creation as before. That is
 * why an explicit model "overrides" any preset: no preset ever sets one.
 *
 * The registry APIs used (list, defaultId, compositionInventory) exist unchanged in DSH
 * 0.2.1-rc.5, 0.2.2-rc.1 and 0.2.2-rc.3.
 */
import { REFUSAL } from '../../mcp-schema/index.js'
import { OPTIONAL_SERVICE } from '../constants.js'
import { ArgumentRefusal, RefusalError } from '../errors.js'
import { argumentsMessage, expectedLine } from '../schema-value/arguments.js'
import { defined } from './support.js'

export const PRESET = Object.freeze({
  /** session_start's argument naming the preset. */
  field: 'preset',
  /**
   * What the refusal says `preset` must be: the usable ids as JSON, the list the user asked for
   * ("listing valid ids"); the schema check's own enum wording would add a type the caller knows.
   */
  expected: (ids) => `one of ${JSON.stringify(ids)}`,
  /** A row's `enabled` when the Loader leaves it off; a `'conditional'` row may run, so it is listed. */
  disabledRow: false,
  /**
   * DSH's own refusals of a preset at create (dsh-agent-preset-registry `resolve`/`retain`, passed
   * on by sessionController.create): the id went away or broke after the connector's check.
   */
  dshCodes: Object.freeze(['agent-preset/not-found', 'agent-preset/invalid']),
})

const registryOf = (ctx) => ctx.get(OPTIONAL_SERVICE.agentPresets)

/** Reads DSH's registry, any failure being `feature-off` (as models_list's unreadable catalog). */
async function readRegistry(read) {
  try { return await read() } catch { throw new RefusalError(REFUSAL.featureOff) }
}

/**
 * The module of every row that is not disabled, in row order, each once. The module specifier is
 * passed on as declared: a user-written preset may name a local path there.
 */
const pluginsOf = (rows = []) => [...new Set(rows.filter((row) => row.enabled !== PRESET.disabledRow).map((row) => row.moduleName))]

/**
 * Every declared preset, as presets_list answers it. A broken preset is listed unusable and its
 * diagnostic (Loader text) is never passed on.
 * @param ctx - the row's context
 * @returns {Promise<Array<{id, name?, description?, default, usable, plugins}>>} [] without a registry
 * @throws RefusalError `feature-off` when DSH cannot read its roster now
 */
export async function presetRoster(ctx) {
  const registry = registryOf(ctx)
  if (registry === undefined) return []
  const [presets, compositions] = await readRegistry(() => Promise.all([registry.list(), registry.compositionInventory()]))
  const rowsOf = new Map(compositions.map((composition) => [composition.id, composition.rows]))
  return presets.map((preset) => defined({
    id: preset.id, name: preset.name, description: preset.description,
    default: preset.id === registry.defaultId, usable: preset.broken === undefined, plugins: pluginsOf(rowsOf.get(preset.id)),
  }))
}

/** The usable ids, from the roster alone: the check needs no composition rows. */
async function usableIds(ctx) {
  const registry = registryOf(ctx)
  if (registry === undefined) return []
  return (await readRegistry(() => registry.list())).filter((preset) => preset.broken === undefined).map((preset) => preset.id)
}

/** `invalid-arguments` naming the field and the usable ids, read now. */
export async function presetRefusal(ctx) {
  return new ArgumentRefusal(REFUSAL.invalidArguments, argumentsMessage([expectedLine(PRESET.field, PRESET.expected(await usableIds(ctx)))]))
}

/** Whether DSH refused the session's preset at create (PRESET.dshCodes). */
export const isPresetRejection = (error) => PRESET.dshCodes.includes(error?.code)

/**
 * session_start's `preset`, checked against the live roster before anything is created.
 * @param ctx - the row's context
 * @param {string | undefined} preset - the caller's preset id; undefined keeps DSH's default
 * @returns {Promise<string | undefined>} the id DSH creates the session with
 * @throws ArgumentRefusal `invalid-arguments` naming the field and the usable ids (an unknown or
 *   broken id, or any id when DSH composes no roster); RefusalError `feature-off` for a roster
 *   DSH cannot read now
 */
export async function checkedPreset(ctx, preset) {
  if (preset === undefined) return undefined
  if ((await usableIds(ctx)).includes(preset)) return preset
  throw await presetRefusal(ctx)
}
