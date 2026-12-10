/**
 * Test-only worker extension for the DSH-WORKSPACE-CREATE system rows. It points DSH's own
 * workspaceController at a throwaway <Documents> (its config.documentsDirectory, the requirement's
 * source of the DSH workspace folder) and reads DSH's workspace registry as the oracle. No product
 * module is imported; nothing of the connector is touched.
 */
import { WSCREATE } from './workspace-create-constants.mjs'

export function ops({ ctx }) {
  return {
    /** Sets workspaceController.config.documentsDirectory; answers whether DSH offers the service and the value read back. */
    wsCreateDocuments({ dir }) {
      const controller = ctx.get(WSCREATE.controller)
      if (!controller) return { present: false }
      controller.config.documentsDirectory = dir
      return { present: true, documentsDirectory: controller.config.documentsDirectory ?? null }
    },
    /** DSH's workspace registry rows, in registry order. */
    async wsCreateRegistry() { return (await ctx.workspaceRegistry.list()).map(({ id, title, path }) => ({ id, title, path })) },
  }
}
