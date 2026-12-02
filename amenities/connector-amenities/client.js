/** Loads the standalone bundle's package-local Adapter and Watchdog settings editor. */
window.__ModuleLoader__.load({
  id: 'dsh-connector-amenities',
  factory(require) {
    const AMENITIES = Object.freeze({
      id: 'dsh-connector-amenities',
      chunk: './client.settings.js',
      effect: 'dsh-connector-amenities: settings part',
      unavailable: 'dsh-connector-amenities: settings page unavailable',
    })

    function apply(ctx) {
      ctx.effect(() => {
        let live = true
        require.async(AMENITIES.chunk)
          .then(({ amenitiesPart }) => { if (live) ctx.plugin(amenitiesPart(AMENITIES.id)) })
          .catch((error) => { ctx.logger?.warn?.(AMENITIES.unavailable, error) })
        return () => { live = false }
      }, AMENITIES.effect)
    }

    return { name: AMENITIES.id, apply }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 6df281d73b0ae225 */
