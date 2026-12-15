import { CORE_WORLD } from '../../support/core-world-names.mjs'

// The host's root context has no producer identity. Submit through this loader entry's
// traced instance, leaving the caller-supplied pluginId for core to validate.
export function apply(ctx) {
  ctx.provide(ctx.fiber.entry.options.name, (notice) => ctx.get(CORE_WORLD.services.instance).manager.notify(notice))
}
