/** The tool root of a watch's check: only what tool-registry.js CHECK_ALLOWED names, whichever layer registers more. */
import { applyCheck } from './tool-registry.js'
export { inject } from './tool-registry.js'
export const name = 'fishball-check-tool-registry'
export const apply = (ctx) => applyCheck(ctx)
