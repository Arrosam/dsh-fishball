/**
 * dsh-test-support's DSH primitives (./primitives there) bound to the current DSH (./dsh): the form
 * logic comes from that version's primitives client.
 */
import { clientLogic, FRONTEND, frontendAssetsIn, primitivesFor as primitivesWith, realFormLogic as formLogicIn } from 'dsh-test-support/primitives'
import { DSH_VERSION, dshPackageDir } from './dsh.mjs'

export { DESIGN, STAND_IN } from 'dsh-test-support/primitives'

/** The frontend assets folder of one DSH version. */
export const frontendAssets = (version = DSH_VERSION) => frontendAssetsIn(dshPackageDir(FRONTEND.package, version))
/** `{SettingsFormModel, settingsTextField}` of one DSH version (default the current one). */
export const realFormLogic = (version = DSH_VERSION) => formLogicIn(frontendAssets(version))
export const iconProps = (name) => clientLogic(frontendAssets()).icon(name)
export const settledParser = () => clientLogic(frontendAssets()).parse
/** The primitives module of one DSH version (`options.version`, default the current one); see dsh-test-support/primitives. */
export const primitivesFor = (React, { version = DSH_VERSION, ...options } = {}) => primitivesWith(React, { ...options, assets: frontendAssets(version) })
