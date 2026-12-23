/**
 * embed-UI's `embed-ui.identity.set` as a target DSH lists it, and the check a target DSH makes of a call. Restated from the wire
 * contract (docs/project-icon.md "Main identity to core and the connector"; the main-session look's optional `appearance`), never
 * read from a connector source. A fake target refuses a call its own listed schema does not allow, so a wrong shape cannot pass.
 */
import { ICON, LOOK, TOOL } from './constants.mjs'

const closed = (properties, required) => Object.freeze({ type: 'object', required: Object.freeze(required), properties: Object.freeze(properties), additionalProperties: false })
const tool = (properties) => Object.freeze({ name: TOOL.identity, description: 'Set the calling principal\'s icon.', inputSchema: closed(properties, [TOOL.identityArgument]) })
const icon = Object.freeze({ oneOf: Object.freeze([Object.freeze({ type: 'object' }), Object.freeze({ type: 'null' })]), description: 'The drawing, a versioned clear or null.' })

/** A connector from before the main-session look: `{icon}` only. */
export const legacyTool = tool({ icon })
/** A connector that shows the main-session look: `{icon, appearance?}`. */
export const lookTool = tool({ icon, [LOOK.argument]: Object.freeze({ type: 'object', description: 'The chosen icon and theme colour.' }) })
/** Still a legacy connector: `appearance` is named only inside `icon` and in texts, not as an argument. */
export const nestedTool = tool({ icon: Object.freeze({ ...icon, description: LOOK.argument, properties: Object.freeze({ [LOOK.argument]: Object.freeze({ type: 'object' }) }) }) })

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const hasKeys = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
const isClear = (value) => value.drawnIcon === null

function iconProblem(value) {
  if (value === null) return null
  if (!hasKeys(value, ['drawnIcon', 'iconColor', 'revision'])) return 'icon keys'
  if (!Number.isSafeInteger(value.revision) || value.revision < 1) return 'icon revision'
  if (isClear(value)) return value.iconColor === null ? null : 'a clear with a colour'
  if (!hasKeys(value.drawnIcon, Object.keys(ICON.a.drawnIcon))) return 'drawnIcon keys'
  return value.iconColor === null || LOOK.palette.includes(value.iconColor) ? null : 'iconColor'
}
function appearanceProblem(value, drawing) {
  if (!hasKeys(value, ['icon', 'color'])) return 'appearance keys'
  if (value.icon !== LOOK.drawing && !LOOK.icons.includes(value.icon)) return 'appearance icon'
  // The contract sends a custom colour as lowercase #rrggbb (a connector also takes capitals; core must not send them).
  if (typeof value.color !== 'string' || !(Object.hasOwn(LOOK.colors, value.color) || LOOK.hex.test(value.color))) return 'appearance colour'
  const drawn = drawing !== null && !isClear(drawing)
  if (drawn !== (value.icon === LOOK.drawing)) return 'appearance and icon do not match'
  return drawn && drawing.iconColor !== null ? 'a drawing with its own colour beside an appearance' : null
}
/** Why a target DSH listing `listed` (a tool of this module, or undefined) refuses `args`; null when it accepts them. */
export function wireProblem(listed, args) {
  if (listed === undefined) return 'the tool is not listed'
  if (!isRecord(args) || !Object.hasOwn(args, TOOL.identityArgument)) return 'no icon argument'
  const unknown = Object.keys(args).filter((key) => !Object.hasOwn(listed.inputSchema.properties, key))
  if (unknown.length > 0) return 'arguments outside the schema: ' + unknown.join(', ')
  return iconProblem(args.icon) ?? (Object.hasOwn(args, LOOK.argument) ? appearanceProblem(args[LOOK.argument], args.icon) : null)
}
