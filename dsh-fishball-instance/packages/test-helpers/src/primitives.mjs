/**
 * `@deepseek-ai/dsh-client-ui-primitives` for a scripted settings page: dsh-test-support's DSH
 * primitives (DSH's own form logic cut from one SDK's web bundle, faithful design stand-ins) bound to
 * an installed SDK version, and the generic fakes. See dsh-test-support/primitives for the contract.
 */
import { primitivesFor as primitivesWith, realFormLogic as formLogicIn } from 'dsh-test-support/primitives'
import { frontendAssetsOf } from './sdk.mjs'

export { DESIGN, STAND_IN } from 'dsh-test-support/primitives'
export { snapshotStore } from 'dsh-test-support/react-shim'
/** Primitives with no DSH logic at all: Button is a host <button data-primitive="Button">, every other export a generic element; all props kept. */
export { markedPrimitives as fakePrimitives } from 'dsh-test-support/react-shim'

/** `{SettingsFormModel, settingsTextField}` of one SDK, DSH's own code. */
export const realFormLogic = (sdk) => formLogicIn(frontendAssetsOf(sdk))
/** The primitives module for one SDK, rendering through `React` (the hook shim); `options.modal` adds the faithful Modal. */
export const primitivesFor = (sdk, React, options = {}) => primitivesWith(React, { ...options, assets: frontendAssetsOf(sdk) })
