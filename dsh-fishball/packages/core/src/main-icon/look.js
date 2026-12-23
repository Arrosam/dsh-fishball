/**
 * Main's look as a connected DSH draws it (docs/design/connected-look): the arguments of embed-UI's
 * `identity.set` for one link. The setting itself is never sent, only what the Fishball page shows for it, resolved
 * by the page's own rules (appearance.js), so the two cannot disagree and a chosen drawing that is
 * missing reads as the fish there while the choice stays here for the drawing's return.
 */
import { MAIN_APPEARANCE, appearanceChoiceOf, appearanceLookOf, appearanceUsesDrawing, drawnIconOf } from './appearance.js'
import { MAIN_ICON } from './constants.js'

/** Whether a connector's listed `identity.set` takes the look: its own schema says so, whatever its version. */
const takesLook = (tool) => Object.hasOwn(tool.inputSchema?.properties ?? {}, MAIN_ICON.argument.look)

/**
 * @param {object} tool the connector's listed `identity.set`
 * @param {object} mainIcon main's drawing (index.js `createMainIcon`)
 * @param {object} settings core's `{appearance, brandStyle}` as saved now
 * @returns {{icon: object | null, appearance?: {icon: string, color: string}} | undefined} for a connector that takes no look,
 *   exactly the icon as before it. Else the shown icon and its colour, a preset by its key (its surface and ink are
 *   its own) and a custom one as `#rrggbb`; the geometry only while the drawing is the icon shown, without its own
 *   colour, and the board's versioned clear always, so a replay of the cleared drawing stays refused. Undefined while
 *   the look uses the drawing and there is no board to tell (index.js `heard`): sending the fish then would replace the
 *   drawing a connected DSH still shows. The board's word, or its absence, is a change that offers it again.
 */
export function identityArguments(tool, mainIcon, settings) {
  const icon = mainIcon.offered()
  if (!takesLook(tool)) return { [MAIN_ICON.argument.icon]: icon }
  if (!mainIcon.heard() && appearanceUsesDrawing(settings)) return undefined
  const drawn = drawnIconOf(mainIcon.value())
  const choice = appearanceChoiceOf(settings, drawn)
  const look = appearanceLookOf(choice, drawn)
  const shown = look.icon === MAIN_APPEARANCE.drawing || icon?.drawnIcon === null
  return {
    [MAIN_ICON.argument.icon]: shown ? { ...icon, iconColor: null } : null,
    [MAIN_ICON.argument.look]: { icon: look.icon, color: Object.hasOwn(MAIN_APPEARANCE.colors, choice.color) ? choice.color : look.accent },
  }
}
