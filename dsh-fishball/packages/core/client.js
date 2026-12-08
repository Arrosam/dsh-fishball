/**
 * fishball-core's `dsh.client` entry (design §5a.1): the browser half of core's own plugin
 * settings page, the one browser code core keeps (R-FB-14: what DSH requires of a plugin's settings
 * page; every other UI change inside Fishball is fishball-ui's since F-UI). DSH serves it once for
 * the package, because core's patch mounts exactly one path row (`fishball-core-guards`,
 * src/guards/row.js); every other core row is a package subpath (`fishball-core/...`), so DSH's
 * client modules never see core mounted twice (I-PLACE probe Q-13, both SDKs).
 *
 * It starts the settings page, the package-local chunk client.settings.js, with the settings kit
 * (client.settings-kit.js) as a sub-plugin of this row (F-SETTINGS), the same in a hosted child and in a
 * standalone DSH.
 *
 * A chunk that fails to load loses only the settings page, logged once; a chunk that arrives after
 * this row stopped is not started (the same rule as dsh-connector-ui's parts).
 */
window.__ModuleLoader__.load({
  id: 'fishball-core',
  factory(require) {
    const CORE = Object.freeze({
      name: 'fishball-core',
      settings: './client.settings.js',
      // The settings kit (client.settings-kit.js): the page's look, save rule, motion and copy (docs/design/settings-redesign).
      kit: './client.settings-kit.js',
      section: './client.fishball-settings.js',
      sectionOptions: Object.freeze({
        namespace: 'fishball-core',
        bundles: Object.freeze(['fishball-core']),
        // One page with tabs; the add-ons draw their cards inside it (its add-on slot), and the connector has its own section.
        editors: Object.freeze(['fishball-core']),
      }),
      effect: 'fishball-core: settings page',
      unavailable: 'fishball core: settings page unavailable',
    })

    // The same load-then-start shape as dsh-connector-ui's parts (its client.js `start`). It is
    // copied, not shared: two browser packages could share it only through a library chunk both
    // load, and no such client library exists in the set.

    function apply(ctx) {
      ctx.effect(() => {
        let live = true
        require.async(CORE.section)
          .then(({ sectionPlugin }) => { if (live) ctx.plugin(sectionPlugin(CORE.sectionOptions)) })
          .catch((error) => { ctx.logger?.warn?.(CORE.unavailable, error) })
        Promise.all([require.async(CORE.settings), require.async(CORE.kit)]).then(([{ settingsPlugin }, kit]) => { if (live) ctx.plugin(settingsPlugin(kit)) })
          .catch((error) => { ctx.logger?.warn?.(CORE.unavailable, error) })
        return () => { live = false }
      }, CORE.effect)
    }

    // No inject of its own: the settings page declares the client services it needs and starts with them.
    return { name: CORE.name, apply }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 072f6c17efc0bd32 */
